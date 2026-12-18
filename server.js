const http = require('http');
const fs = require('fs');
const path = require('path');
const { ReportManager, REPORT_INTERVAL_MS } = require('./lib/reportManager');
const { FlightHistoryService } = require('./lib/flightHistory');

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = path.join(__dirname, 'data');
const LAST_KNOWN_FILE = path.join(DATA_DIR, 'last-known.json');
const CACHE_TTL_MS = 10_000;

// Complete PLL LOT Boeing 787 Dreamliner fleet (15 aircraft)
const LOT_B787_FLEET = [
  { reg: 'SP-LRA', hex: '48ae00', variant: 'Boeing 787-8', icaoType: 'B788', msn: '35938' },
  { reg: 'SP-LRB', hex: '48ae01', variant: 'Boeing 787-8', icaoType: 'B788', msn: '37894' },
  { reg: 'SP-LRC', hex: '48ae02', variant: 'Boeing 787-8', icaoType: 'B788', msn: '35940' },
  { reg: 'SP-LRD', hex: '48ae03', variant: 'Boeing 787-8', icaoType: 'B788', msn: '35941' },
  { reg: 'SP-LRE', hex: '48ae04', variant: 'Boeing 787-8', icaoType: 'B788', msn: '35939' },
  { reg: 'SP-LRF', hex: '48ae05', variant: 'Boeing 787-8', icaoType: 'B788', msn: '35942' },
  { reg: 'SP-LRG', hex: '48ae06', variant: 'Boeing 787-8', icaoType: 'B788', msn: '35944' },
  { reg: 'SP-LRH', hex: '48ae07', variant: 'Boeing 787-8', icaoType: 'B788', msn: '35943' },
  { reg: 'SP-LSA', hex: '48ae20', variant: 'Boeing 787-9', icaoType: 'B789', msn: '38083' },
  { reg: 'SP-LSB', hex: '48ae21', variant: 'Boeing 787-9', icaoType: 'B789', msn: '38084' },
  { reg: 'SP-LSC', hex: '48ae22', variant: 'Boeing 787-9', icaoType: 'B789', msn: '39293' },
  { reg: 'SP-LSD', hex: '48ae23', variant: 'Boeing 787-9', icaoType: 'B789', msn: '38087' },
  { reg: 'SP-LSE', hex: '48ae24', variant: 'Boeing 787-9', icaoType: 'B789', msn: '62173' },
  { reg: 'SP-LSF', hex: '48ae25', variant: 'Boeing 787-9', icaoType: 'B789', msn: '62172' },
  { reg: 'SP-LSG', hex: '48ae26', variant: 'Boeing 787-9', icaoType: 'B789', msn: '62144' },
];

const HEX_SET = new Set(LOT_B787_FLEET.map((a) => a.hex.toLowerCase()));
const HEX_QUERY = LOT_B787_FLEET.map((a) => a.hex).join(',');

// Airport coordinates for PLL LOT Boeing 787 network & charters
const AIRPORTS = {
  WAW: { iata: 'WAW', icao: 'EPWA', name: 'Lotnisko Chopina w Warszawie', municipality: 'Warszawa', lat: 52.1657, lon: 20.9671 },
  KRK: { iata: 'KRK', icao: 'EPKK', name: 'Kraków-Balice', municipality: 'Kraków', lat: 50.0777, lon: 19.7848 },
  KTW: { iata: 'KTW', icao: 'EPKT', name: 'Katowice-Pyrzowice', municipality: 'Katowice', lat: 50.4743, lon: 19.08 },
  WRO: { iata: 'WRO', icao: 'EPWR', name: 'Wrocław-Strachowice', municipality: 'Wrocław', lat: 51.1027, lon: 16.8858 },
  GDN: { iata: 'GDN', icao: 'EPGD', name: 'Gdańsk-Rębiechowo', municipality: 'Gdańsk', lat: 54.3776, lon: 18.4662 },
  POZ: { iata: 'POZ', icao: 'EPPO', name: 'Poznań-Ławica', municipality: 'Poznań', lat: 52.421, lon: 16.8263 },
  RZE: { iata: 'RZE', icao: 'EPRZ', name: 'Rzeszów-Jasionka', municipality: 'Rzeszów', lat: 50.11, lon: 22.019 },
  OTP: { iata: 'OTP', icao: 'LROP', name: 'Henri Coandă International Airport', municipality: 'Bukareszt', lat: 44.5711, lon: 26.085 },
  BUD: { iata: 'BUD', icao: 'LHBP', name: 'Budapest Ferenc Liszt', municipality: 'Budapeszt', lat: 47.4369, lon: 19.2556 },
  PRG: { iata: 'PRG', icao: 'LKPR', name: 'Václav Havel Airport Prague', municipality: 'Praga', lat: 50.1008, lon: 14.26 },
  JFK: { iata: 'JFK', icao: 'KJFK', name: 'John F. Kennedy International', municipality: 'Nowy Jork', lat: 40.6413, lon: -73.7781 },
  EWR: { iata: 'EWR', icao: 'KEWR', name: 'Newark Liberty International', municipality: 'Newark', lat: 40.6895, lon: -74.1745 },
  ORD: { iata: 'ORD', icao: 'KORD', name: "O'Hare International Airport", municipality: 'Chicago', lat: 41.9742, lon: -87.9073 },
  MIA: { iata: 'MIA', icao: 'KMIA', name: 'Miami International Airport', municipality: 'Miami', lat: 25.7959, lon: -80.287 },
  LAX: { iata: 'LAX', icao: 'KLAX', name: 'Los Angeles International', municipality: 'Los Angeles', lat: 33.9416, lon: -118.4085 },
  YYZ: { iata: 'YYZ', icao: 'CYYZ', name: 'Toronto Pearson International', municipality: 'Toronto', lat: 43.6777, lon: -79.6248 },
  NRT: { iata: 'NRT', icao: 'RJAA', name: 'Narita International Airport', municipality: 'Tokio', lat: 35.772, lon: 140.3929 },
  ICN: { iata: 'ICN', icao: 'RKSI', name: 'Incheon International Airport', municipality: 'Seul', lat: 37.4602, lon: 126.4407 },
  PEK: { iata: 'PEK', icao: 'ZBAA', name: 'Beijing Capital International', municipality: 'Pekin', lat: 40.0799, lon: 116.6031 },
  DEL: { iata: 'DEL', icao: 'VIDP', name: 'Indira Gandhi International', municipality: 'Delhi', lat: 28.5562, lon: 77.1 },
  BOM: { iata: 'BOM', icao: 'VABB', name: 'Chhatrapati Shivaji Maharaj', municipality: 'Mumbaj', lat: 19.0896, lon: 72.8656 },
  TAS: { iata: 'TAS', icao: 'UTTT', name: 'Tashkent International Airport', municipality: 'Taszkent', lat: 41.2579, lon: 69.2812 },
  HKT: { iata: 'HKT', icao: 'VTSP', name: 'Phuket International Airport', municipality: 'Phuket', lat: 8.1132, lon: 98.3169 },
  SGN: { iata: 'SGN', icao: 'VVTS', name: 'Tan Son Nhat International', municipality: 'Ho Chi Minh', lat: 10.8188, lon: 106.6519 },
  PQC: { iata: 'PQC', icao: 'VVPQ', name: 'Phu Quoc International Airport', municipality: 'Phu Quoc', lat: 10.1698, lon: 103.9931 },
  BKK: { iata: 'BKK', icao: 'VTBS', name: 'Suvarnabhumi Airport', municipality: 'Bangkok', lat: 13.69, lon: 100.7501 },
  DXB: { iata: 'DXB', icao: 'OMDB', name: 'Dubai International Airport', municipality: 'Dubaj', lat: 25.2532, lon: 55.3657 },
  DOH: { iata: 'DOH', icao: 'OTHH', name: 'Hamad International Airport', municipality: 'Doha', lat: 25.2731, lon: 51.6081 },
  SIN: { iata: 'SIN', icao: 'WSSS', name: 'Singapore Changi Airport', municipality: 'Singapur', lat: 1.3644, lon: 103.9915 },
  CUN: { iata: 'CUN', icao: 'MMUN', name: 'Cancún International Airport', municipality: 'Cancún', lat: 21.0365, lon: -86.8771 },
  VRA: { iata: 'VRA', icao: 'MUVR', name: 'Juan Gualberto Gómez Airport', municipality: 'Varadero', lat: 23.0344, lon: -81.4353 },
  POP: { iata: 'POP', icao: 'MDPP', name: 'Gregorio Luperón International', municipality: 'Puerto Plata', lat: 19.7579, lon: -70.57 },
  PUJ: { iata: 'PUJ', icao: 'MDPC', name: 'Punta Cana International', municipality: 'Punta Cana', lat: 18.5674, lon: -68.3634 },
  ZNZ: { iata: 'ZNZ', icao: 'HTZA', name: 'Abeid Amani Karume International', municipality: 'Zanzibar', lat: -6.222, lon: 39.2249 },
  MBA: { iata: 'MBA', icao: 'HKMO', name: 'Moi International Airport', municipality: 'Mombasa', lat: -4.0348, lon: 39.5942 },
  CMB: { iata: 'CMB', icao: 'VCBI', name: 'Bandaranaike International', municipality: 'Kolombo', lat: 7.1808, lon: 79.8841 },
  MLE: { iata: 'MLE', icao: 'VRMM', name: 'Velana International Airport', municipality: 'Malé', lat: 4.1918, lon: 73.5291 },
  TLV: { iata: 'TLV', icao: 'LLBG', name: 'Ben Gurion Airport', municipality: 'Tel Awiw', lat: 32.0055, lon: 34.8854 },
  CAI: { iata: 'CAI', icao: 'HECA', name: 'Cairo International Airport', municipality: 'Kair', lat: 30.1219, lon: 31.4056 },
  LHR: { iata: 'LHR', icao: 'EGLL', name: 'London Heathrow Airport', municipality: 'Londyn', lat: 51.47, lon: -0.4543 },
  CDG: { iata: 'CDG', icao: 'LFPG', name: 'Paris Charles de Gaulle', municipality: 'Paryż', lat: 49.0097, lon: 2.5479 },
  FRA: { iata: 'FRA', icao: 'EDDF', name: 'Frankfurt Airport', municipality: 'Frankfurt', lat: 50.0379, lon: 8.5622 },
  AMS: { iata: 'AMS', icao: 'EHAM', name: 'Amsterdam Airport Schiphol', municipality: 'Amsterdam', lat: 52.3105, lon: 4.7683 },
};

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

let cache = {
  timestamp: 0,
  payload: null,
};

const routeCache = new Map();
const ROUTE_CACHE_TTL_MS = 30 * 60_000;

function loadLastKnown() {
  try {
    if (fs.existsSync(LAST_KNOWN_FILE)) {
      const raw = JSON.parse(fs.readFileSync(LAST_KNOWN_FILE, 'utf8'));
      return new Map(Object.entries(raw));
    }
  } catch {
    // Ignore corrupt cache file
  }
  return new Map();
}

function saveLastKnown(map) {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(LAST_KNOWN_FILE, JSON.stringify(Object.fromEntries(map), null, 2), 'utf8');
  } catch {
    // Ignore write error
  }
}

const lastKnownPositions = loadLastKnown();
const flightHistory = new FlightHistoryService(DATA_DIR, LOT_B787_FLEET);
const reportManager = new ReportManager(DATA_DIR, LOT_B787_FLEET);

function getEstimatedParkCoords(index, baseLat = AIRPORTS.WAW.lat, baseLon = AIRPORTS.WAW.lon) {
  const col = index % 5;
  const row = Math.floor(index / 5);
  return {
    lat: Number((baseLat + (row - 1) * 0.0018).toFixed(5)),
    lon: Number((baseLon + (col - 2) * 0.0026).toFixed(5)),
  };
}

async function fetchFR24Live() {
  const url =
    'https://data-cloud.flightradar24.com/zones/fcgi/feed.js?airline=LOT&faa=1&satellite=1&mlat=1&flarm=1&adsb=1&gnd=1&air=1&estimated=1';
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  const res = await fetch(url, {
    signal: controller.signal,
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      Accept: 'application/json',
    },
  });
  clearTimeout(timeout);
  if (!res.ok) throw new Error(`FR24 HTTP ${res.status}`);
  const data = await res.json();

  const byHex = new Map();
  for (const [key, val] of Object.entries(data)) {
    if (!Array.isArray(val) || val.length < 18) continue;
    const hex = String(val[0] || '').toLowerCase();
    if (!HEX_SET.has(hex)) continue;

    byHex.set(hex, {
      fr24Id: key,
      hex,
      lat: Number(val[1]),
      lon: Number(val[2]),
      track: typeof val[3] === 'number' ? val[3] : 0,
      alt: typeof val[4] === 'number' ? val[4] : 0,
      gs: typeof val[5] === 'number' ? val[5] : 0,
      squawk: val[6] || null,
      radar: val[7] || null,
      type: val[8] || null,
      reg: val[9] || null,
      timestamp: val[10] || null,
      origIata: val[11] || null,
      destIata: val[12] || null,
      flightIata: val[13] || null,
      onGround: Boolean(val[14]),
      vrate: typeof val[15] === 'number' ? val[15] : 0,
      callsign: val[16] || val[13] || null,
    });
  }
  return byHex;
}

async function fetchAdsbLol() {
  const providers = [
    { name: 'adsb.lol', url: `https://api.adsb.lol/v2/hex/${HEX_QUERY}` },
    { name: 'airplanes.live', url: `https://api.airplanes.live/v2/hex/${HEX_QUERY}` },
  ];

  for (const p of providers) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 7000);
      const res = await fetch(p.url, {
        signal: controller.signal,
        headers: { 'User-Agent': 'Boeing-787-PLL-LOT-Tracker/1.0', Accept: 'application/json' },
      });
      clearTimeout(timeout);
      if (!res.ok) continue;
      const data = await res.json();
      const map = new Map();
      for (const item of Array.isArray(data.ac) ? data.ac : []) {
        if (item && item.hex) map.set(String(item.hex).toLowerCase(), item);
      }
      return { source: p.name, map };
    } catch {
      // Try next provider
    }
  }
  return { source: null, map: new Map() };
}

function normalizeAircraft(fleetItem, fr24Item, adsbItem, index) {
  const hasFr24 = fr24Item && typeof fr24Item.lat === 'number' && typeof fr24Item.lon === 'number';
  const hasAdsb = adsbItem && typeof adsbItem.lat === 'number' && typeof adsbItem.lon === 'number';

  if (!hasFr24 && !hasAdsb) {
    const last = lastKnownPositions.get(fleetItem.hex);
    const faLast = flightHistory.getForReg(fleetItem.reg)?.lastAirport;
    const destCode = (last?.destIata || faLast?.iata || '').toUpperCase();

    // Prefer exact destination airport coordinates over mid-flight last positions
    const knownAirport = AIRPORTS[destCode];

    let lat = null;
    let lon = null;
    let isEst = false;
    let label = null;

    if (knownAirport) {
      lat = knownAirport.lat;
      lon = knownAirport.lon;
      label = `Lotnisko postoju: ${knownAirport.iata} (${knownAirport.municipality || knownAirport.name})`;
    } else if (faLast && typeof faLast.lat === 'number' && typeof faLast.lon === 'number') {
      lat = faLast.lat;
      lon = faLast.lon;
      label = `Lotnisko postoju: ${faLast.iata || 'ostatnie lądowanie'}`;
    } else if (last && last.onGround && typeof last.lat === 'number' && typeof last.lon === 'number') {
      lat = last.lat;
      lon = last.lon;
      label = `Ostatnia znana pozycja na ziemi${last.destIata ? ` (${last.destIata})` : ''}`;
    } else {
      const park = getEstimatedParkCoords(index);
      lat = park.lat;
      lon = park.lon;
      isEst = true;
      label = 'Brak sygnału (szac. baza WAW)';
    }

    return {
      ...fleetItem,
      status: 'offline',
      onGround: true,
      isEstimatedPark: isEst,
      parkedLabel: label,
      callsign: last?.callsign || faLast?.callsign || null,
      origIata: last?.origIata || null,
      destIata: destCode || null,
      lat,
      lon,
      altBaroFt: 0,
      altGeomFt: 0,
      groundSpeedKt: 0,
      mach: null,
      trackDeg: 110,
      verticalRateFpm: 0,
      squawk: null,
      seenSec: null,
      oatC: null,
      windDirDeg: null,
      windSpeedKt: null,
    };
  }

  const lat = hasAdsb ? adsbItem.lat : fr24Item.lat;
  const lon = hasAdsb ? adsbItem.lon : fr24Item.lon;
  const isOnGround = hasAdsb
    ? adsbItem.alt_baro === 'ground' || adsbItem.alt_baro === 0
    : Boolean(fr24Item.onGround) || fr24Item.alt === 0;

  const altBaroFt = hasAdsb
    ? typeof adsbItem.alt_baro === 'number'
      ? adsbItem.alt_baro
      : isOnGround
        ? 0
        : null
    : fr24Item.alt;

  const callsign =
    (hasFr24 && fr24Item.callsign) ||
    (hasAdsb && typeof adsbItem.flight === 'string' && adsbItem.flight.trim()) ||
    fleetItem.reg;

  const origIata = hasFr24 ? fr24Item.origIata : null;
  const destIata = hasFr24 ? fr24Item.destIata : null;

  // IMPORTANT: Only record ground coordinates when aircraft is actually on the ground!
  // Never save mid-air cruise coordinates into lastKnownPositions as a ground location!
  const prevLast = lastKnownPositions.get(fleetItem.hex) || {};
  lastKnownPositions.set(fleetItem.hex, {
    lat: isOnGround ? lat : prevLast.lat || null,
    lon: isOnGround ? lon : prevLast.lon || null,
    onGround: isOnGround,
    callsign,
    origIata: origIata || prevLast.origIata || null,
    destIata: destIata || prevLast.destIata || null,
    updatedAt: new Date().toISOString(),
  });

  return {
    ...fleetItem,
    status: isOnGround ? 'ground' : 'airborne',
    onGround: isOnGround,
    isEstimatedPark: false,
    parkedLabel: null,
    callsign,
    origIata,
    destIata,
    lat,
    lon,
    altBaroFt,
    altGeomFt: hasAdsb && typeof adsbItem.alt_geom === 'number' ? adsbItem.alt_geom : null,
    groundSpeedKt: hasAdsb && typeof adsbItem.gs === 'number' ? Math.round(adsbItem.gs) : hasFr24 ? fr24Item.gs : null,
    mach: hasAdsb && typeof adsbItem.mach === 'number' ? Number(adsbItem.mach.toFixed(2)) : null,
    trackDeg:
      hasAdsb && typeof adsbItem.track === 'number'
        ? adsbItem.track
        : hasFr24
          ? fr24Item.track
          : 0,
    verticalRateFpm:
      hasAdsb && typeof adsbItem.baro_rate === 'number'
        ? adsbItem.baro_rate
        : hasFr24
          ? fr24Item.vrate
          : null,
    squawk: (hasAdsb && adsbItem.squawk) || (hasFr24 && fr24Item.squawk) || null,
    seenSec: hasAdsb && typeof adsbItem.seen === 'number' ? Number(adsbItem.seen.toFixed(1)) : 1.0,
    oatC: hasAdsb && typeof adsbItem.oat === 'number' ? adsbItem.oat : null,
    windDirDeg: hasAdsb && typeof adsbItem.wd === 'number' ? adsbItem.wd : null,
    windSpeedKt: hasAdsb && typeof adsbItem.ws === 'number' ? adsbItem.ws : null,
  };
}

async function getFleetPayload(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && cache.payload && now - cache.timestamp < CACHE_TTL_MS) {
    return { ...cache.payload, cached: true };
  }

  try {
    const [fr24Result, adsbResult] = await Promise.allSettled([fetchFR24Live(), fetchAdsbLol()]);

    const fr24Map = fr24Result.status === 'fulfilled' ? fr24Result.value : new Map();
    const adsbMap = adsbResult.status === 'fulfilled' ? adsbResult.value.map : new Map();
    const adsbSource = adsbResult.status === 'fulfilled' ? adsbResult.value.source : null;

    if (fr24Result.status === 'rejected' && !adsbSource) {
      throw new Error(fr24Result.reason?.message || 'Brak odpowiedzi ze źródeł ADS-B');
    }

    await flightHistory.ensureFresh(false);

    const sources = [];
    if (fr24Result.status === 'fulfilled') sources.push('FR24');
    if (adsbSource) sources.push(adsbSource);

    const aircraft = LOT_B787_FLEET.map((fleetItem, index) =>
      normalizeAircraft(
        fleetItem,
        fr24Map.get(fleetItem.hex.toLowerCase()),
        adsbMap.get(fleetItem.hex.toLowerCase()),
        index
      )
    );

    saveLastKnown(lastKnownPositions);
    reportManager.recordSnapshot(aircraft);

    const payload = {
      source: sources.join(' + '),
      cached: false,
      fetchedAt: new Date(now).toISOString(),
      totalFleet: aircraft.length,
      airborneCount: aircraft.filter((a) => a.status === 'airborne').length,
      groundCount: aircraft.filter((a) => a.status === 'ground').length,
      offlineCount: aircraft.filter((a) => a.status === 'offline').length,
      aircraft,
      error: null,
    };

    cache = { timestamp: now, payload };
    return payload;
  } catch (err) {
    if (cache.payload) {
      return {
        ...cache.payload,
        cached: true,
        stale: true,
        error: `Błąd aktualizacji na żywo (${err.message}). Wyświetlono ostatnie zapamiętane dane.`,
      };
    }

    return {
      source: 'unavailable',
      cached: false,
      fetchedAt: new Date(now).toISOString(),
      totalFleet: LOT_B787_FLEET.length,
      airborneCount: 0,
      groundCount: 0,
      offlineCount: LOT_B787_FLEET.length,
      aircraft: LOT_B787_FLEET.map((item, index) => normalizeAircraft(item, null, null, index)),
      error: `Nie udało się pobrać danych ADS-B (${err.message}).`,
    };
  }
}

async function resolveAirport(iata) {
  const code = String(iata || '').trim().toUpperCase();
  if (!code) return null;
  if (AIRPORTS[code]) return AIRPORTS[code];

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(`https://api.adsbdb.com/v0/airport/${encodeURIComponent(code)}`, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    clearTimeout(timeout);
    if (!res.ok) return null;
    const json = await res.json();
    const ap = json?.response?.airport;
    if (ap && typeof ap.latitude === 'number' && typeof ap.longitude === 'number') {
      const resolved = {
        iata: ap.iata_code || code,
        icao: ap.icao_code || null,
        name: ap.name || code,
        municipality: ap.municipality || null,
        lat: ap.latitude,
        lon: ap.longitude,
      };
      AIRPORTS[code] = resolved;
      return resolved;
    }
  } catch {
    // Ignore lookup failure
  }
  return null;
}

async function getFlightRoute(origIata, destIata, callsign) {
  const origCode = String(origIata || '').trim().toUpperCase();
  const destCode = String(destIata || '').trim().toUpperCase();
  const cleanCallsign = String(callsign || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');

  const cacheKey = `${origCode}|${destCode}|${cleanCallsign}`;
  const cached = routeCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < ROUTE_CACHE_TTL_MS) {
    return cached.data;
  }

  // Prefer live FR24 origin & destination IATA codes
  if (origCode || destCode) {
    const [origin, destination] = await Promise.all([
      resolveAirport(origCode),
      resolveAirport(destCode),
    ]);
    const data = { callsign: cleanCallsign || null, origin, destination };
    routeCache.set(cacheKey, { ts: Date.now(), data });
    return data;
  }

  // Fallback to adsbdb callsign lookup only if FR24 had no route
  if (!cleanCallsign) return { callsign: null, origin: null, destination: null };

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(`https://api.adsbdb.com/v0/callsign/${encodeURIComponent(cleanCallsign)}`, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    clearTimeout(timeout);
    if (!res.ok) return { callsign: cleanCallsign, origin: null, destination: null };

    const json = await res.json();
    const fr = json?.response?.flightroute;
    const mapAp = (ap) =>
      ap && typeof ap.latitude === 'number' && typeof ap.longitude === 'number'
        ? {
            iata: ap.iata_code || null,
            icao: ap.icao_code || null,
            name: ap.name || null,
            municipality: ap.municipality || null,
            lat: ap.latitude,
            lon: ap.longitude,
          }
        : null;

    const data = {
      callsign: cleanCallsign,
      origin: mapAp(fr?.origin),
      destination: mapAp(fr?.destination),
    };
    routeCache.set(cacheKey, { ts: Date.now(), data });
    return data;
  } catch {
    return { callsign: cleanCallsign, origin: null, destination: null };
  }
}

function readJsonBody(req) {
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 65_536) req.destroy();
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        resolve({});
      }
    });
    req.on('error', () => resolve({}));
  });
}

function sendJson(res, statusCode, data) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(data));
}

function serveStaticFile(reqPath, res) {
  const safePath = reqPath === '/' ? '/index.html' : reqPath;
  const resolved = path.resolve(PUBLIC_DIR, `.${safePath}`);

  if (!resolved.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.readFile(resolved, (err, content) => {
    if (err) {
      res.writeHead(err.code === 'ENOENT' ? 404 : 500);
      res.end(err.code === 'ENOENT' ? 'Not Found' : 'Internal Server Error');
      return;
    }

    const ext = path.extname(resolved).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    });
    res.end(content);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

  if (url.pathname === '/api/health') {
    sendJson(res, 200, { ok: true, time: new Date().toISOString() });
    return;
  }

  if (url.pathname === '/api/fleet') {
    const force = url.searchParams.get('refresh') === '1';
    const payload = await getFleetPayload(force);
    sendJson(res, 200, payload);
    return;
  }

  if (url.pathname === '/api/route') {
    const orig = url.searchParams.get('orig') || '';
    const dest = url.searchParams.get('dest') || '';
    const callsign = url.searchParams.get('callsign') || '';
    const route = await getFlightRoute(orig, dest, callsign);
    sendJson(res, 200, route);
    return;
  }

  if (url.pathname === '/api/report' && req.method === 'GET') {
    const historyByReg = await flightHistory.ensureFresh(false);
    sendJson(res, 200, {
      report: reportManager.buildReport(historyByReg),
      emailStatus: reportManager.getStatus(),
    });
    return;
  }

  if (url.pathname === '/api/report/config' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const saved = reportManager.setRecipient(body.recipient || '');
      sendJson(res, 200, {
        ok: true,
        recipient: saved,
        emailStatus: reportManager.getStatus(),
      });
    } catch (err) {
      sendJson(res, 400, { ok: false, message: err.message });
    }
    return;
  }

  if (url.pathname === '/api/report/send' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const override = typeof body.recipient === 'string' ? body.recipient : null;
      const historyByReg = await flightHistory.ensureFresh(false);
      const result = await reportManager.sendReportNow(override, historyByReg);
      sendJson(res, 200, {
        ...result,
        emailStatus: reportManager.getStatus(),
      });
    } catch (err) {
      sendJson(res, 400, { sent: false, message: err.message, emailStatus: reportManager.getStatus() });
    }
    return;
  }

  serveStaticFile(url.pathname, res);
});

// Background 5-min sampler so 24h report is collected even without open browser tabs
setInterval(() => {
  getFleetPayload(true).catch(() => {});
}, 5 * 60 * 1000);

// 24-hour automated email report scheduler
setInterval(async () => {
  const historyByReg = await flightHistory.ensureFresh(true).catch(() => new Map());
  reportManager.sendReportNow(null, historyByReg).then((res) => {
    console.log(`[Raport 24h] ${res.message}`);
  });
}, REPORT_INTERVAL_MS);

server.listen(PORT, () => {
  console.log(`PLL LOT Boeing 787 Tracker uruchomiony na http://localhost:${PORT}`);
  // Initial sample on startup
  getFleetPayload(true).catch(() => {});
});
