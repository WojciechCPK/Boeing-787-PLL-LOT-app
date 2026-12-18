const fs = require('fs');
const path = require('path');

const HISTORY_TTL_MS = 15 * 60 * 1000; // 15 minutes

async function fetchAircraftHistory(reg) {
  const cleanReg = reg.replace(/[^A-Z0-9]/gi, '').toUpperCase();
  const url = `https://www.flightaware.com/live/flight/${cleanReg}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 9000);

  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        Accept: 'text/html',
      },
    });
    clearTimeout(timeout);
    if (!res.ok) return null;

    const html = await res.text();
    const match = html.match(/var trackpollBootstrap = (\{.*?\});<\/script>/);
    if (!match) return null;

    const data = JSON.parse(match[1]);
    const mainFlight = Object.values(data.flights || {})[0];
    if (!mainFlight) return null;

    const log = Array.isArray(mainFlight.activityLog?.flights) ? mainFlight.activityLog.flights : [];
    const nowSec = Math.floor(Date.now() / 1000);
    const cutoffSec = nowSec - 24 * 60 * 60;

    // Find latest arrived flight to determine where a parked aircraft is currently located
    let lastArrived = null;
    if (mainFlight.flightStatus === 'arrived' && mainFlight.destination?.coord) {
      lastArrived = mainFlight;
    } else {
      lastArrived = log.find((f) => f.flightStatus === 'arrived' && f.destination?.coord);
    }

    const lastAirport =
      lastArrived && lastArrived.destination && Array.isArray(lastArrived.destination.coord)
        ? {
            iata: lastArrived.destination.iata || lastArrived.destination.icao || null,
            name: lastArrived.destination.friendlyName || null,
            lat: Number(lastArrived.destination.coord[1]),
            lon: Number(lastArrived.destination.coord[0]),
            callsign: lastArrived.displayIdent || lastArrived.ident || null,
            arrivedAt:
              lastArrived.landingTimes?.actual || lastArrived.gateArrivalTimes?.actual || null,
          }
        : null;

    // Extract flights from the last 24 hours (exclude unflown future scheduled flights)
    const recent24h = [];
    for (const f of log) {
      const status = String(f.flightStatus || '').toLowerCase();
      if (status === 'scheduled') continue;

      const depSec = f.takeoffTimes?.actual || f.gateDepartureTimes?.actual || f.timestamp || 0;
      const arrSec = f.landingTimes?.actual || f.gateArrivalTimes?.actual || 0;
      const refSec = Math.max(depSec || 0, arrSec || 0);

      if (refSec >= cutoffSec) {
        const orig = f.origin?.iata || f.origin?.icao || '?';
        const dest = f.destination?.iata || f.destination?.icao || '?';
        recent24h.push({
          callsign: f.displayIdent || f.ident || cleanReg,
          route: `${orig} → ${dest}`,
          status,
          firstSeenAt: depSec ? new Date(depSec * 1000).toISOString() : new Date(refSec * 1000).toISOString(),
          lastSeenAt: arrSec ? new Date(arrSec * 1000).toISOString() : new Date(refSec * 1000).toISOString(),
          source: 'FlightAware',
        });
      }
    }

    return {
      reg,
      fetchedAt: new Date().toISOString(),
      lastAirport,
      recent24h,
    };
  } catch {
    clearTimeout(timeout);
    return null;
  }
}

class FlightHistoryService {
  constructor(dataDir, fleet) {
    this.cacheFile = path.join(dataDir, 'fa-history-cache.json');
    this.fleet = fleet;
    this.byReg = new Map();
    this.lastFullRefresh = 0;
    this.refreshPromise = null;
    this.loadCache();
  }

  loadCache() {
    try {
      if (fs.existsSync(this.cacheFile)) {
        const raw = JSON.parse(fs.readFileSync(this.cacheFile, 'utf8'));
        this.lastFullRefresh = raw.lastFullRefresh || 0;
        for (const [reg, val] of Object.entries(raw.byReg || {})) {
          this.byReg.set(reg, val);
        }
      }
    } catch {
      // Ignore corrupt cache
    }
  }

  saveCache() {
    try {
      const dir = path.dirname(this.cacheFile);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(
        this.cacheFile,
        JSON.stringify(
          {
            lastFullRefresh: this.lastFullRefresh,
            byReg: Object.fromEntries(this.byReg),
          },
          null,
          2
        ),
        'utf8'
      );
    } catch {
      // Ignore write error
    }
  }

  async ensureFresh(force = false) {
    const now = Date.now();
    if (!force && this.byReg.size > 0 && now - this.lastFullRefresh < HISTORY_TTL_MS) {
      return this.byReg;
    }

    if (this.refreshPromise) {
      return this.refreshPromise;
    }

    this.refreshPromise = (async () => {
      try {
        // Fetch in batches of 5 to be polite to upstream
        for (let i = 0; i < this.fleet.length; i += 5) {
          const batch = this.fleet.slice(i, i + 5);
          const results = await Promise.all(batch.map((a) => fetchAircraftHistory(a.reg)));
          for (const res of results) {
            if (res) {
              this.byReg.set(res.reg, res);
            }
          }
        }
        this.lastFullRefresh = Date.now();
        this.saveCache();
      } finally {
        this.refreshPromise = null;
      }
      return this.byReg;
    })();

    return this.refreshPromise;
  }

  getForReg(reg) {
    return this.byReg.get(reg) || null;
  }
}

module.exports = { FlightHistoryService };
