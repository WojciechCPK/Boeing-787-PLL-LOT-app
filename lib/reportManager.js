const fs = require('fs');
const path = require('path');
const tls = require('tls');

const DEFAULT_RECIPIENT = process.env.REPORT_TO || '';
const REPORT_INTERVAL_MS = (Number(process.env.REPORT_INTERVAL_HOURS) || 24) * 60 * 60 * 1000;

function ensureDir(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function readJsonSafe(filePath, fallback) {
  try {
    if (fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, 'utf8'));
    }
  } catch {
    // Ignore corrupt file
  }
  return fallback;
}

function writeJsonSafe(filePath, data) {
  try {
    ensureDir(path.dirname(filePath));
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
  } catch {
    // Ignore write error
  }
}

/**
 * Minimal zero-dependency SMTPS (TLS port 465) client for Gmail / standard SMTP servers.
 */
function sendSmtpEmail({ host, port, user, pass, from, to, subject, text, html }) {
  return new Promise((resolve, reject) => {
    const socket = tls.connect({ host, port, servername: host }, () => {});
    socket.setTimeout(15000);

    let buffer = '';
    let step = 0;
    const boundary = `----=_Part_${Date.now()}_${Math.random().toString(16).slice(2)}`;

    const encodeB64 = (str) => Buffer.from(str, 'utf8').toString('base64');
    const encodedSubject = `=?UTF-8?B?${encodeB64(subject)}?=`;

    const mimeMessage = [
      `From: ${from}`,
      `To: ${to}`,
      `Subject: ${encodedSubject}`,
      'MIME-Version: 1.0',
      `Content-Type: multipart/alternative; boundary="${boundary}"`,
      '',
      `--${boundary}`,
      'Content-Type: text/plain; charset="UTF-8"',
      'Content-Transfer-Encoding: base64',
      '',
      encodeB64(text),
      `--${boundary}`,
      'Content-Type: text/html; charset="UTF-8"',
      'Content-Transfer-Encoding: base64',
      '',
      encodeB64(html),
      `--${boundary}--`,
      '.',
    ].join('\r\n');

    const sendLine = (line) => socket.write(`${line}\r\n`);

    socket.on('timeout', () => {
      socket.destroy();
      reject(new Error('Przekroczono limit czasu połączenia SMTP'));
    });

    socket.on('error', (err) => reject(err));

    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      const lines = buffer.split('\r\n');
      buffer = lines.pop();

      for (const line of lines) {
        if (!line || /^\d{3}-/.test(line)) continue;
        const code = Number(line.slice(0, 3));

        if (code >= 400) {
          socket.destroy();
          reject(new Error(`SMTP ${code}: ${line}`));
          return;
        }

        if (step === 0 && code === 220) {
          step = 1;
          sendLine(`EHLO localhost`);
        } else if (step === 1 && code === 250) {
          step = 2;
          sendLine('AUTH LOGIN');
        } else if (step === 2 && code === 334) {
          step = 3;
          sendLine(encodeB64(user));
        } else if (step === 3 && code === 334) {
          step = 4;
          sendLine(encodeB64(pass));
        } else if (step === 4 && code === 235) {
          step = 5;
          sendLine(`MAIL FROM:<${user}>`);
        } else if (step === 5 && code === 250) {
          step = 6;
          sendLine(`RCPT TO:<${to}>`);
        } else if (step === 6 && (code === 250 || code === 251)) {
          step = 7;
          sendLine('DATA');
        } else if (step === 7 && code === 354) {
          step = 8;
          sendLine(mimeMessage);
        } else if (step === 8 && code === 250) {
          step = 9;
          sendLine('QUIT');
          socket.end();
          resolve({ provider: 'smtp', host, to });
        }
      }
    });
  });
}

async function sendViaResend({ apiKey, from, to, subject, text, html }) {
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ from, to: [to], subject, text, html }),
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Resend HTTP ${res.status}: ${body}`);
  }
  return { provider: 'resend', to };
}

class ReportManager {
  constructor(dataDir, fleet) {
    this.dataDir = dataDir;
    this.fleet = fleet;
    this.logFile = path.join(dataDir, 'activity-log.json');
    this.reportsDir = path.join(dataDir, 'reports');
    this.stateFile = path.join(dataDir, 'report-state.json');

    this.sessions = readJsonSafe(this.logFile, []);
    this.meta = readJsonSafe(this.stateFile, {
      recipient: DEFAULT_RECIPIENT,
      lastSentAt: null,
      lastStatus: null,
      lastError: null,
    });
  }

  getRecipient() {
    return (this.meta.recipient || process.env.REPORT_TO || '').trim();
  }

  setRecipient(email) {
    const trimmed = String(email || '').trim();
    if (trimmed && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      throw new Error('Nieprawidłowy format adresu e-mail.');
    }
    this.meta.recipient = trimmed;
    writeJsonSafe(this.stateFile, this.meta);
    return trimmed;
  }

  recordSnapshot(aircraftList) {
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const cutoffMs = nowMs - 48 * 60 * 60 * 1000;

    // Prune sessions older than 48h
    this.sessions = this.sessions.filter((s) => new Date(s.lastSeenAt).getTime() >= cutoffMs);

    for (const ac of aircraftList) {
      if (ac.status === 'offline' || ac.isEstimatedPark) continue;

      const callsign = ac.callsign || ac.reg;
      const route =
        ac.origIata && ac.destIata
          ? `${ac.origIata} → ${ac.destIata}`
          : ac.destIata
            ? `? → ${ac.destIata}`
            : null;

      // Match active session for same aircraft & callsign within last 90 minutes
      const existing = this.sessions.find(
        (s) =>
          s.hex === ac.hex &&
          s.callsign === callsign &&
          nowMs - new Date(s.lastSeenAt).getTime() < 90 * 60 * 1000
      );

      if (existing) {
        existing.lastSeenAt = nowIso;
        existing.status = ac.status;
        if (route) existing.route = route;
        if (typeof ac.altBaroFt === 'number' && ac.altBaroFt > (existing.maxAltFt || 0)) {
          existing.maxAltFt = ac.altBaroFt;
        }
        if (typeof ac.groundSpeedKt === 'number' && ac.groundSpeedKt > (existing.maxSpeedKt || 0)) {
          existing.maxSpeedKt = ac.groundSpeedKt;
        }
        existing.samples = (existing.samples || 1) + 1;
      } else {
        this.sessions.push({
          hex: ac.hex,
          reg: ac.reg,
          variant: ac.variant,
          callsign,
          route,
          status: ac.status,
          firstSeenAt: nowIso,
          lastSeenAt: nowIso,
          maxAltFt: typeof ac.altBaroFt === 'number' ? ac.altBaroFt : 0,
          maxSpeedKt: typeof ac.groundSpeedKt === 'number' ? ac.groundSpeedKt : 0,
          samples: 1,
        });
      }
    }

    writeJsonSafe(this.logFile, this.sessions);
  }

  buildReport(historyByReg = new Map()) {
    const nowMs = Date.now();
    const sinceMs = nowMs - 24 * 60 * 60 * 1000;
    const recent = this.sessions.filter((s) => new Date(s.lastSeenAt).getTime() >= sinceMs);

    const byReg = new Map();
    for (const item of this.fleet) {
      byReg.set(item.reg, {
        reg: item.reg,
        variant: item.variant,
        hex: item.hex.toUpperCase(),
        flights: [],
        maxAltFt: 0,
        maxSpeedKt: 0,
        lastSeenAt: null,
      });
    }

    for (const s of recent) {
      const entry = byReg.get(s.reg);
      if (!entry) continue;
      entry.flights.push({
        callsign: s.callsign,
        route: s.route || 'Brak trasy',
        firstSeenAt: s.firstSeenAt,
        lastSeenAt: s.lastSeenAt,
        maxAltFt: s.maxAltFt || 0,
        maxSpeedKt: s.maxSpeedKt || 0,
      });
      if ((s.maxAltFt || 0) > entry.maxAltFt) entry.maxAltFt = s.maxAltFt || 0;
      if ((s.maxSpeedKt || 0) > entry.maxSpeedKt) entry.maxSpeedKt = s.maxSpeedKt || 0;
      if (!entry.lastSeenAt || s.lastSeenAt > entry.lastSeenAt) {
        entry.lastSeenAt = s.lastSeenAt;
      }
    }

    // Backfill flights from FlightAware 24h activityLog (e.g. flights that landed before server start)
    for (const [reg, hist] of historyByReg.entries()) {
      const entry = byReg.get(reg);
      if (!entry || !Array.isArray(hist?.recent24h)) continue;

      for (const hf of hist.recent24h) {
        const duplicate = entry.flights.some(
          (f) =>
            f.route === hf.route &&
            (f.callsign === hf.callsign ||
              Math.abs(new Date(f.lastSeenAt).getTime() - new Date(hf.lastSeenAt).getTime()) < 4 * 60 * 60 * 1000)
        );
        if (!duplicate) {
          entry.flights.push({
            callsign: hf.callsign,
            route: hf.route,
            firstSeenAt: hf.firstSeenAt,
            lastSeenAt: hf.lastSeenAt,
            maxAltFt: 0,
            maxSpeedKt: 0,
          });
          if (!entry.lastSeenAt || hf.lastSeenAt > entry.lastSeenAt) {
            entry.lastSeenAt = hf.lastSeenAt;
          }
        }
      }
    }

    const rows = Array.from(byReg.values());
    const activeAircraftCount = rows.filter((r) => r.flights.length > 0).length;
    const totalFlightsObserved = rows.reduce((sum, r) => sum + r.flights.length, 0);
    const generatedAt = new Date(nowMs).toISOString();

    const dateLabel = new Date(nowMs).toLocaleString('pl-PL', {
      dateStyle: 'medium',
      timeStyle: 'short',
    });

    const subject = `Raport 24h Boeing 787 PLL LOT — ${activeAircraftCount}/15 aktywnych (${dateLabel})`;

    const textLines = [
      `RAPORT DOBOWY FLOTY BOEING 787 PLL LOT`,
      `Wygenerowano: ${dateLabel}`,
      `Zakres: ostatnie 24 godziny`,
      `Aktywne samoloty: ${activeAircraftCount} z ${this.fleet.length}`,
      `Zaobserwowane rejsy/sesje: ${totalFlightsObserved}`,
      '',
      ...rows.map((r) => {
        if (r.flights.length === 0) {
          return `- ${r.reg} (${r.variant}): brak aktywności ADS-B w ostatnich 24h`;
        }
        const routes = r.flights.map((f) => `${f.callsign} [${f.route}]`).join(', ');
        return `- ${r.reg} (${r.variant}): ${routes} | maks. wys.: ${r.maxAltFt} ft, maks. prędkość: ${r.maxSpeedKt} kt`;
      }),
    ];

    const tableRowsHtml = rows
      .map((r) => {
        const routesHtml =
          r.flights.length > 0
            ? r.flights
                .map((f) => `<div><strong>${f.callsign}</strong> (${f.route})</div>`)
                .join('')
            : '<span style="color:#64748b;">Brak aktywności w ostatnich 24h</span>';
        const lastSeen = r.lastSeenAt
          ? new Date(r.lastSeenAt).toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' })
          : '—';

        return `
          <tr>
            <td style="padding:8px 10px;border-bottom:1px solid #e2e8f0;font-weight:700;">${r.reg}</td>
            <td style="padding:8px 10px;border-bottom:1px solid #e2e8f0;">${r.variant}</td>
            <td style="padding:8px 10px;border-bottom:1px solid #e2e8f0;">${routesHtml}</td>
            <td style="padding:8px 10px;border-bottom:1px solid #e2e8f0;">${r.maxAltFt ? r.maxAltFt.toLocaleString('pl-PL') + ' ft' : '—'}</td>
            <td style="padding:8px 10px;border-bottom:1px solid #e2e8f0;">${r.maxSpeedKt ? r.maxSpeedKt + ' kt' : '—'}</td>
            <td style="padding:8px 10px;border-bottom:1px solid #e2e8f0;">${lastSeen}</td>
          </tr>
        `;
      })
      .join('');

    const html = `
      <div style="font-family:Segoe UI,Arial,sans-serif;max-width:760px;margin:0 auto;color:#0f172a;">
        <div style="background:#0b1933;color:#ffffff;padding:18px 22px;border-radius:10px 10px 0 0;">
          <h2 style="margin:0;font-size:20px;">Raport dobowy pracy Boeingów 787 PLL LOT</h2>
          <p style="margin:6px 0 0;font-size:13px;color:#cbd5e1;">Okres: ostatnie 24h · Wygenerowano: ${dateLabel}</p>
        </div>
        <div style="padding:18px 22px;border:1px solid #e2e8f0;border-top:none;border-radius:0 0 10px 10px;">
          <p style="margin-top:0;font-size:14px;">
            Aktywne samoloty: <strong>${activeAircraftCount} / ${this.fleet.length}</strong> &nbsp;|&nbsp;
            Zaobserwowane rejsy: <strong>${totalFlightsObserved}</strong>
          </p>
          <table style="width:100%;border-collapse:collapse;font-size:13px;">
            <thead>
              <tr style="background:#f1f5f9;text-align:left;">
                <th style="padding:8px 10px;">Rejestracja</th>
                <th style="padding:8px 10px;">Wariant</th>
                <th style="padding:8px 10px;">Rejsy i trasy (24h)</th>
                <th style="padding:8px 10px;">Maks. wys.</th>
                <th style="padding:8px 10px;">Maks. prędk.</th>
                <th style="padding:8px 10px;">Ostatni sygnał</th>
              </tr>
            </thead>
            <tbody>${tableRowsHtml}</tbody>
          </table>
        </div>
      </div>
    `;

    return {
      generatedAt,
      recipient: this.getRecipient(),
      intervalHours: REPORT_INTERVAL_MS / (60 * 60 * 1000),
      activeAircraftCount,
      totalFleet: this.fleet.length,
      totalFlightsObserved,
      subject,
      text: textLines.join('\n'),
      html,
      rows,
    };
  }

  getEmailConfig() {
    const smtpUser = process.env.SMTP_USER || '';
    const smtpPass = process.env.SMTP_PASS || '';
    const resendKey = process.env.RESEND_API_KEY || '';
    const recipient = this.getRecipient();

    if (resendKey) {
      return {
        configured: Boolean(recipient),
        mailerConfigured: true,
        mode: 'resend',
        recipient,
      };
    }
    if (smtpUser && smtpPass) {
      return {
        configured: Boolean(recipient),
        mailerConfigured: true,
        mode: 'smtp',
        host: process.env.SMTP_HOST || 'smtp.gmail.com',
        port: Number(process.env.SMTP_PORT) || 465,
        user: smtpUser,
        recipient,
      };
    }
    return {
      configured: false,
      mailerConfigured: false,
      mode: 'none',
      recipient,
    };
  }

  async sendReportNow(overrideRecipient = null, historyByReg = new Map()) {
    if (overrideRecipient !== null) {
      this.setRecipient(overrideRecipient);
    }
    const report = this.buildReport(historyByReg);
    ensureDir(this.reportsDir);
    const stamp = report.generatedAt.replace(/[:.]/g, '-');
    fs.writeFileSync(path.join(this.reportsDir, `report-${stamp}.html`), report.html, 'utf8');

    const cfg = this.getEmailConfig();
    if (!report.recipient) {
      const msg = 'Nie podano adresu e-mail odbiorcy. Wpisz swój adres e-mail powyżej, aby wysłać raport.';
      this.meta = { ...this.meta, lastStatus: 'no_recipient', lastError: msg };
      writeJsonSafe(this.stateFile, this.meta);
      return { sent: false, savedLocally: true, message: msg, report };
    }

    if (!cfg.mailerConfigured) {
      const msg =
        'Brak konfiguracji SMTP (SMTP_USER / SMTP_PASS) lub RESEND_API_KEY. Raport zapisano lokalnie w katalogu data/reports/.';
      this.meta = { ...this.meta, lastStatus: 'saved_only', lastError: msg };
      writeJsonSafe(this.stateFile, this.meta);
      return { sent: false, savedLocally: true, message: msg, report };
    }

    try {
      let result;
      if (cfg.mode === 'resend') {
        result = await sendViaResend({
          apiKey: process.env.RESEND_API_KEY,
          from: process.env.REPORT_FROM || 'PLL LOT B787 Tracker <onboarding@resend.dev>',
          to: report.recipient,
          subject: report.subject,
          text: report.text,
          html: report.html,
        });
      } else {
        result = await sendSmtpEmail({
          host: cfg.host,
          port: cfg.port,
          user: cfg.user,
          pass: process.env.SMTP_PASS,
          from: process.env.REPORT_FROM || cfg.user,
          to: report.recipient,
          subject: report.subject,
          text: report.text,
          html: report.html,
        });
      }

      this.meta = {
        ...this.meta,
        lastSentAt: new Date().toISOString(),
        lastStatus: 'sent',
        lastError: null,
        provider: result.provider,
      };
      writeJsonSafe(this.stateFile, this.meta);
      return { sent: true, savedLocally: true, message: `Wysłano raport na ${report.recipient}`, report };
    } catch (err) {
      this.meta = {
        ...this.meta,
        lastStatus: 'error',
        lastError: err.message,
      };
      writeJsonSafe(this.stateFile, this.meta);
      return { sent: false, savedLocally: true, message: `Błąd wysyłki e-mail: ${err.message}`, report };
    }
  }

  getStatus() {
    return {
      ...this.getEmailConfig(),
      ...this.meta,
      intervalHours: REPORT_INTERVAL_MS / (60 * 60 * 1000),
    };
  }
}

module.exports = { ReportManager, REPORT_INTERVAL_MS };
