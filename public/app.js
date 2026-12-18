(() => {
  const REFRESH_INTERVAL_MS = 15000;

  const state = {
    aircraft: [],
    selectedHex: null,
    selectedRoute: null,
    selectedRouteLayer: null,
    filter: 'all',
    search: '',
    autoRefresh: true,
    demoMode: false,
    timerId: null,
    markers: new Map(),
    trails: new Map(),
    trailLayers: new Map(),
    initialFitDone: false,
  };

  // Demo coordinates spread across typical PLL LOT long-haul corridors
  const DEMO_TEMPLATE = [
    { callsign: 'LOT26', lat: 40.82, lon: -68.45, alt: 39000, gs: 512, mach: 0.84, track: 62, vr: 0 },
    { callsign: 'LOT4', lat: 44.15, lon: -78.92, alt: 37000, gs: 498, mach: 0.83, track: 74, vr: 120 },
    { callsign: 'LOT29', lat: 26.25, lon: -80.02, alt: 12625, gs: 281, mach: 0.48, track: 209, vr: -544 },
    { callsign: 'LOT6567', lat: 24.69, lon: 85.02, alt: 41000, gs: 557, mach: 0.84, track: 124, vr: -128 },
    { callsign: 'LOT80', lat: 36.12, lon: 138.4, alt: 38000, gs: 486, mach: 0.84, track: 295, vr: 0 },
    { callsign: 'LOT6545', lat: 19.86, lon: 86.21, alt: 41000, gs: 509, mach: 0.84, track: 135, vr: 96 },
    { callsign: 'LOT98', lat: 37.46, lon: 126.44, alt: 0, gs: 12, mach: null, track: 150, vr: 0, ground: true },
    { callsign: 'LOT12', lat: 52.16, lon: 20.97, alt: 0, gs: 0, mach: null, track: 110, vr: 0, ground: true },
    { callsign: 'LOT45', lat: 51.34, lon: -19.22, alt: 38000, gs: 472, mach: 0.84, track: 285, vr: 0 },
    { callsign: 'LOT2', lat: 42.12, lon: -86.3, alt: 36000, gs: 525, mach: 0.85, track: 68, vr: 0 },
    { callsign: 'LOT72', lat: 28.56, lon: 77.1, alt: 35000, gs: 495, mach: 0.84, track: 310, vr: 0 },
    { callsign: 'LOT6291', lat: 14.07, lon: 100.75, alt: 38975, gs: 495, mach: 0.85, track: 122, vr: -96 },
    { callsign: 'LOT6', lat: 34.15, lon: -116.8, alt: 37000, gs: 518, mach: 0.84, track: 54, vr: 0 },
    { callsign: 'LOT78', lat: 43.25, lon: 76.95, alt: 39000, gs: 488, mach: 0.84, track: 292, vr: 0 },
    { callsign: 'LOT65', lat: 52.17, lon: 20.96, alt: 0, gs: 5, mach: null, track: 290, vr: 0, ground: true },
  ];

  const dom = {
    fleetList: document.getElementById('fleet-list'),
    searchInput: document.getElementById('search-input'),
    filterChips: Array.from(document.querySelectorAll('.chip')),
    kpiTotal: document.getElementById('kpi-total'),
    kpiAirborne: document.getElementById('kpi-airborne'),
    kpiGround: document.getElementById('kpi-ground'),
    kpiOffline: document.getElementById('kpi-offline'),
    statusPill: document.getElementById('api-status-pill'),
    statusText: document.getElementById('api-status-text'),
    errorBanner: document.getElementById('error-banner'),
    lastUpdated: document.getElementById('last-updated'),
    refreshBtn: document.getElementById('refresh-btn'),
    fitBoundsBtn: document.getElementById('fit-bounds-btn'),
    autoRefreshToggle: document.getElementById('auto-refresh-toggle'),
    demoModeToggle: document.getElementById('demo-mode-toggle'),
    detailsCard: document.getElementById('details-card'),
    detVariant: document.getElementById('det-variant'),
    detTitle: document.getElementById('det-title'),
    detSubtitle: document.getElementById('det-subtitle'),
    detGrid: document.getElementById('det-grid'),
    closeDetailsBtn: document.getElementById('close-details-btn'),
    reportBtn: document.getElementById('report-btn'),
    reportModal: document.getElementById('report-modal'),
    closeReportBtn: document.getElementById('close-report-btn'),
    reportMeta: document.getElementById('report-meta'),
    reportEmailInput: document.getElementById('report-email-input'),
    saveReportEmailBtn: document.getElementById('save-report-email-btn'),
    reportStatusBox: document.getElementById('report-status-box'),
    reportBody: document.getElementById('report-body'),
    sendReportBtn: document.getElementById('send-report-btn'),
  };

  // Initialize Leaflet World Map
  const map = L.map('map', {
    center: [32, 15],
    zoom: 2,
    minZoom: 2,
    maxZoom: 16,
    worldCopyJump: true,
  });

  const darkTiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '&copy; OpenStreetMap contributors',
    maxZoom: 19,
  });

  const lightTiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '&copy; OpenStreetMap contributors',
    maxZoom: 19,
  });

  darkTiles.addTo(map);
  document.getElementById('map').classList.add('dark-radar-map');

  map.on('baselayerchange', (e) => {
    const mapEl = document.getElementById('map');
    if (e.name === 'Ciemny radar') {
      mapEl.classList.add('dark-radar-map');
    } else {
      mapEl.classList.remove('dark-radar-map');
    }
  });

  L.control.layers({ 'Ciemny radar': darkTiles, 'Mapa jasna': lightTiles }, null, { position: 'topright' }).addTo(map);

  // Dynamically resize aircraft icons when map zoom changes
  map.on('zoomend', () => {
    if (state.aircraft.length > 0) {
      updateMapMarkers(state.aircraft);
    }
  });

  function getIconSizeForZoom(zoom) {
    if (zoom <= 2) return 20;
    if (zoom === 3) return 23;
    if (zoom <= 5) return 27;
    if (zoom <= 7) return 32;
    return 36;
  }

  function createPlaneIcon(ac) {
    const isSelected = state.selectedHex === ac.hex;
    const isGrounded = ac.status === 'ground' || ac.status === 'offline';
    const isB789 = ac.icaoType === 'B789';
    const zoom = map.getZoom();
    const size = getIconSizeForZoom(zoom) + (isSelected ? 4 : 0);

    const fill = isSelected
      ? '#ef4444'
      : ac.status === 'ground'
        ? '#34d399'
        : ac.status === 'offline'
          ? '#94a3b8'
          : isB789
            ? '#fbbf24'
            : '#38bdf8';

    const deg = typeof ac.trackDeg === 'number' ? ac.trackDeg : 0;
    const label = ac.callsign && ac.callsign !== ac.reg ? `${ac.callsign} · ${ac.reg}` : ac.reg;
    const labelClass = isSelected ? 'plane-label is-selected' : 'plane-label';

    // Sleek parked Dreamliner on apron ring vs. airborne Dreamliner silhouette
    const svgHtml = isGrounded
      ? `
        <svg class="plane-svg plane-svg-ground" width="${size}" height="${size}" viewBox="0 0 32 32">
          <circle cx="16" cy="16" r="14" fill="rgba(7, 15, 30, 0.86)" stroke="${fill}" stroke-width="1.6" stroke-dasharray="3 2.2" />
          <path fill="${fill}" opacity="0.95" transform="translate(4 4) scale(1)"
            d="M21 16v-2l-8-5V3.5c0-.83-.67-1.5-1.5-1.5S10 2.67 10 3.5V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5l8 2.5z" />
        </svg>
      `
      : `
        <svg class="plane-svg" width="${size}" height="${size}" viewBox="0 0 24 24" style="transform: rotate(${deg}deg)">
          <path fill="${fill}" stroke="#050b16" stroke-width="0.9"
            d="M21 16v-2l-8-5V3.5c0-.83-.67-1.5-1.5-1.5S10 2.67 10 3.5V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5l8 2.5z" />
        </svg>
      `;

    const wrapWidth = 120;
    const html = `
      <div class="plane-marker-wrap" style="width:${wrapWidth}px;">
        ${svgHtml}
        <span class="${labelClass}">${label}</span>
      </div>
    `;

    return L.divIcon({
      className: '',
      html,
      iconSize: [wrapWidth, size + 22],
      // Exact center of the SVG icon horizontally (wrapWidth / 2) and vertically (size / 2)
      iconAnchor: [wrapWidth / 2, Math.round(size / 2)],
    });
  }

  function formatAltitude(ft) {
    if (ft === null || ft === undefined) return '—';
    if (ft === 0) return '0 ft (ziemia)';
    const meters = Math.round(ft * 0.3048);
    return `${ft.toLocaleString('pl-PL')} ft (${meters.toLocaleString('pl-PL')} m)`;
  }

  function formatSpeed(kt) {
    if (kt === null || kt === undefined) return '—';
    const kmh = Math.round(kt * 1.852);
    return `${kt} kt (${kmh} km/h)`;
  }

  function statusLabel(status) {
    if (status === 'airborne') return 'W powietrzu';
    if (status === 'ground') return 'Na ziemi';
    return 'Brak sygnału';
  }

  function applyDemoPositions(aircraftList) {
    const tick = Math.floor(Date.now() / 15000) % 60;
    return aircraftList.map((ac, idx) => {
      const tpl = DEMO_TEMPLATE[idx % DEMO_TEMPLATE.length];
      const drift = tpl.ground ? 0 : tick * 0.04;
      const rad = (tpl.track * Math.PI) / 180;
      const lat = Number((tpl.lat + Math.cos(rad) * drift).toFixed(4));
      const lon = Number((tpl.lon + Math.sin(rad) * drift).toFixed(4));

      return {
        ...ac,
        status: tpl.ground ? 'ground' : 'airborne',
        onGround: Boolean(tpl.ground),
        callsign: tpl.callsign,
        lat,
        lon,
        altBaroFt: tpl.alt,
        altGeomFt: tpl.alt ? tpl.alt + 1400 : 0,
        groundSpeedKt: tpl.gs,
        mach: tpl.mach,
        trackDeg: tpl.track,
        verticalRateFpm: tpl.vr,
        squawk: '1000',
        seenSec: 0.4,
        oatC: tpl.ground ? 6 : -54,
        windDirDeg: 260,
        windSpeedKt: 48,
      };
    });
  }

  function updateMapMarkers(aircraftList) {
    const activeHexes = new Set();

    for (const ac of aircraftList) {
      if (typeof ac.lat !== 'number' || typeof ac.lon !== 'number') continue;
      activeHexes.add(ac.hex);

      const pos = [ac.lat, ac.lon];
      const icon = createPlaneIcon(ac);

      if (state.markers.has(ac.hex)) {
        const marker = state.markers.get(ac.hex);
        marker.setLatLng(pos);
        marker.setIcon(icon);
        marker.setZIndexOffset(state.selectedHex === ac.hex ? 1000 : ac.status === 'airborne' ? 200 : 50);
      } else {
        const marker = L.marker(pos, {
          icon,
          zIndexOffset: state.selectedHex === ac.hex ? 1000 : ac.status === 'airborne' ? 200 : 50,
        }).addTo(map);
        marker.on('click', () => selectAircraft(ac.hex, false));
        state.markers.set(ac.hex, marker);
      }

      // Append trail point only for airborne aircraft
      if (ac.status === 'airborne') {
        const trail = state.trails.get(ac.hex) || [];
        const lastPt = trail[trail.length - 1];
        if (!lastPt || lastPt[0] !== pos[0] || lastPt[1] !== pos[1]) {
          trail.push(pos);
          if (trail.length > 60) trail.shift();
          state.trails.set(ac.hex, trail);
        }

        if (trail.length >= 2) {
          const color = ac.icaoType === 'B789' ? '#f5b841' : '#38bdf8';
          if (state.trailLayers.has(ac.hex)) {
            state.trailLayers.get(ac.hex).setLatLngs(trail);
          } else {
            const line = L.polyline(trail, {
              color,
              weight: 2,
              opacity: 0.55,
              dashArray: '4 4',
            }).addTo(map);
            state.trailLayers.set(ac.hex, line);
          }
        }
      }
    }

    // Remove markers no longer reporting position
    for (const [hex, marker] of state.markers.entries()) {
      if (!activeHexes.has(hex)) {
        map.removeLayer(marker);
        state.markers.delete(hex);
      }
    }

    if (!state.initialFitDone && activeHexes.size > 0) {
      fitMapToActive(aircraftList);
      state.initialFitDone = true;
    }
  }

  function fitMapToActive(aircraftList = state.aircraft) {
    const coords = aircraftList
      .filter((a) => typeof a.lat === 'number' && typeof a.lon === 'number')
      .map((a) => [a.lat, a.lon]);

    if (coords.length === 0) {
      map.setView([32, 15], 2);
      return;
    }

    if (coords.length === 1) {
      map.setView(coords[0], 6);
      return;
    }

    map.fitBounds(L.latLngBounds(coords), { padding: [50, 50], maxZoom: 6 });
  }

  function getFilteredAircraft() {
    const q = state.search.trim().toLowerCase();
    return state.aircraft.filter((ac) => {
      if (state.filter === 'airborne' && ac.status !== 'airborne') return false;
      if (state.filter === 'B788' && ac.icaoType !== 'B788') return false;
      if (state.filter === 'B789' && ac.icaoType !== 'B789') return false;

      if (!q) return true;
      const haystack = `${ac.reg} ${ac.callsign || ''} ${ac.variant} ${ac.hex}`.toLowerCase();
      return haystack.includes(q);
    });
  }

  function renderFleetList() {
    const items = getFilteredAircraft();

    if (items.length === 0) {
      dom.fleetList.innerHTML =
        '<p style="color: var(--text-muted); font-size: 13px; text-align: center; padding: 24px 0;">Brak samolotów spełniających kryteria.</p>';
      return;
    }

    // Sort: airborne first, then ground, then offline
    const order = { airborne: 0, ground: 1, offline: 2 };
    items.sort((a, b) => order[a.status] - order[b.status] || a.reg.localeCompare(b.reg));

    dom.fleetList.innerHTML = items
      .map((ac) => {
        const selectedClass = state.selectedHex === ac.hex ? 'selected' : '';
        const offlineClass = ac.status === 'offline' ? 'is-offline' : '';
        const b789Class = ac.icaoType === 'B789' ? 'b789' : '';
        const routeBadge =
          ac.origIata && ac.destIata
            ? `${ac.origIata} → ${ac.destIata}`
            : ac.callsign && ac.callsign !== ac.reg
              ? `Rejs: ${ac.callsign}`
              : `MSN ${ac.msn}`;
        const altSpeed =
          ac.status === 'airborne'
            ? `${ac.altBaroFt ? Math.round(ac.altBaroFt / 100) * 100 + ' ft' : '—'} · ${ac.groundSpeedKt ?? '—'} kt`
            : ac.status === 'ground'
              ? 'Na płycie / kołowanie'
              : `ICAO24: ${ac.hex.toUpperCase()}`;

        return `
          <article class="aircraft-card ${selectedClass} ${offlineClass}" data-hex="${ac.hex}">
            <div class="ac-top">
              <div class="ac-reg">
                <span>${ac.reg}</span>
                <span class="ac-type-tag ${b789Class}">${ac.icaoType === 'B789' ? '787-9' : '787-8'}</span>
              </div>
              <span class="ac-status ${ac.status}">${statusLabel(ac.status)}</span>
            </div>
            <div class="ac-meta">
              <span>${routeBadge}</span>
              <span>${altSpeed}</span>
            </div>
          </article>
        `;
      })
      .join('');

    for (const card of dom.fleetList.querySelectorAll('.aircraft-card')) {
      card.addEventListener('click', () => selectAircraft(card.dataset.hex, true));
    }
  }

  function renderDetailsCard() {
    if (!state.selectedHex) {
      dom.detailsCard.classList.add('hidden');
      return;
    }

    const ac = state.aircraft.find((a) => a.hex === state.selectedHex);
    if (!ac) {
      dom.detailsCard.classList.add('hidden');
      return;
    }

    dom.detVariant.textContent = `${ac.variant} · MSN ${ac.msn}`;
    dom.detTitle.textContent = ac.reg;
    dom.detSubtitle.textContent =
      ac.callsign && ac.callsign !== ac.reg
        ? `Znak wywoławczy: ${ac.callsign} · ${statusLabel(ac.status)}`
        : `Status: ${statusLabel(ac.status)}`;

    const coords =
      typeof ac.lat === 'number' && typeof ac.lon === 'number'
        ? `${ac.lat.toFixed(3)}°, ${ac.lon.toFixed(3)}°`
        : '—';

    const routeText =
      state.selectedRoute && (state.selectedRoute.origin || state.selectedRoute.destination)
        ? `${state.selectedRoute.origin?.iata || '?'} → ${state.selectedRoute.destination?.iata || '?'}`
        : ac.status === 'offline'
          ? ac.parkedLabel || 'Postój na ziemi'
          : 'Ślad ADS-B (brak trasy rozkładowej)';

    const rows = [
      ['Trasa lotu', routeText],
      ['Wysokość (baro)', formatAltitude(ac.altBaroFt)],
      ['Prędkość (GS)', formatSpeed(ac.groundSpeedKt)],
      ['Kurs (Track)', ac.trackDeg !== null ? `${Math.round(ac.trackDeg)}°` : '—'],
      ['Wznoszenie / opad.', ac.verticalRateFpm !== null ? `${ac.verticalRateFpm} ft/min` : '—'],
      ['Liczba Macha', ac.mach !== null ? `M ${ac.mach}` : '—'],
      ['Squawk / ICAO24', `${ac.squawk || '—'} / ${ac.hex.toUpperCase()}`],
      ['Pozycja (Lat/Lon)', coords],
      ['Temp. zewn. / Wiatr', ac.oatC !== null ? `${ac.oatC}°C / ${ac.windSpeedKt ?? '—'} kt` : '—'],
    ];

    dom.detGrid.innerHTML = rows
      .map(
        ([label, val]) => `
        <div class="det-item">
          <span class="det-label">${label}</span>
          <span class="det-val">${val}</span>
        </div>
      `
      )
      .join('');

    dom.detailsCard.classList.remove('hidden');
  }

  function interpolateGreatCircle(lat1, lon1, lat2, lon2, steps = 32) {
    const toRad = (d) => (d * Math.PI) / 180;
    const toDeg = (r) => (r * 180) / Math.PI;
    const p1 = toRad(lat1);
    const l1 = toRad(lon1);
    const p2 = toRad(lat2);
    const l2 = toRad(lon2);

    const d =
      2 *
      Math.asin(
        Math.sqrt(
          Math.sin((p2 - p1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin((l2 - l1) / 2) ** 2
        )
      );

    if (d === 0 || Number.isNaN(d)) return [[lat1, lon1], [lat2, lon2]];

    const pts = [];
    for (let i = 0; i <= steps; i++) {
      const f = i / steps;
      const A = Math.sin((1 - f) * d) / Math.sin(d);
      const B = Math.sin(f * d) / Math.sin(d);
      const x = A * Math.cos(p1) * Math.cos(l1) + B * Math.cos(p2) * Math.cos(l2);
      const y = A * Math.cos(p1) * Math.sin(l1) + B * Math.cos(p2) * Math.sin(l2);
      const z = A * Math.sin(p1) + B * Math.sin(p2);
      pts.push([toDeg(Math.atan2(z, Math.sqrt(x * x + y * y))), toDeg(Math.atan2(y, x))]);
    }
    return pts;
  }

  function clearSelectedRoute() {
    if (state.selectedRouteLayer) {
      map.removeLayer(state.selectedRouteLayer);
      state.selectedRouteLayer = null;
    }
    state.selectedRoute = null;
  }

  function drawSelectedRoute(ac, route) {
    clearSelectedRoute();
    if (typeof ac.lat !== 'number' || typeof ac.lon !== 'number') return;

    state.selectedRoute = route;
    const group = L.layerGroup().addTo(map);
    const trail = state.trails.get(ac.hex) || [];

    // 1. Przebyta trasa (solid red line)
    if (route?.origin) {
      const flownPts = interpolateGreatCircle(route.origin.lat, route.origin.lon, ac.lat, ac.lon, 28);
      if (trail.length > 1) {
        flownPts.push(...trail);
      }
      L.polyline(flownPts, {
        color: '#ef4444',
        weight: 3,
        opacity: 0.9,
      }).addTo(group);

      const originIcon = L.divIcon({
        className: '',
        html: `<span class="airport-pin origin">Start: ${route.origin.iata || route.origin.icao}</span>`,
        iconSize: [80, 22],
        iconAnchor: [40, 11],
      });
      L.marker([route.origin.lat, route.origin.lon], { icon: originIcon })
        .bindTooltip(`${route.origin.name || ''} (${route.origin.municipality || ''})`)
        .addTo(group);
    } else if (trail.length >= 2) {
      L.polyline(trail, {
        color: '#ef4444',
        weight: 3,
        opacity: 0.9,
      }).addTo(group);
    }

    // 2. Planowana trasa (dashed gold line)
    if (route?.destination) {
      const plannedPts = interpolateGreatCircle(ac.lat, ac.lon, route.destination.lat, route.destination.lon, 28);
      L.polyline(plannedPts, {
        color: '#f5b841',
        weight: 2.5,
        dashArray: '8 7',
        opacity: 0.9,
      }).addTo(group);

      const destIcon = L.divIcon({
        className: '',
        html: `<span class="airport-pin destination">Cel: ${route.destination.iata || route.destination.icao}</span>`,
        iconSize: [80, 22],
        iconAnchor: [40, 11],
      });
      L.marker([route.destination.lat, route.destination.lon], { icon: destIcon })
        .bindTooltip(`${route.destination.name || ''} (${route.destination.municipality || ''})`)
        .addTo(group);
    }

    state.selectedRouteLayer = group;
    renderDetailsCard();
  }

  async function loadRouteForSelected(ac) {
    if (!ac || (!ac.callsign && !ac.origIata && !ac.destIata) || ac.status === 'offline') {
      clearSelectedRoute();
      renderDetailsCard();
      return;
    }

    try {
      const params = new URLSearchParams();
      if (ac.origIata) params.set('orig', ac.origIata);
      if (ac.destIata) params.set('dest', ac.destIata);
      if (ac.callsign) params.set('callsign', ac.callsign);

      const res = await fetch(`/api/route?${params.toString()}`);
      const route = await res.json();
      if (state.selectedHex === ac.hex) {
        drawSelectedRoute(ac, route);
      }
    } catch {
      if (state.selectedHex === ac.hex) {
        drawSelectedRoute(ac, null);
      }
    }
  }

  function selectAircraft(hex, panMap) {
    state.selectedHex = hex;
    const ac = state.aircraft.find((a) => a.hex === hex);
    updateMapMarkers(state.aircraft);
    if (panMap && ac && typeof ac.lat === 'number' && typeof ac.lon === 'number') {
      map.flyTo([ac.lat, ac.lon], Math.max(map.getZoom(), 6), { duration: 0.8 });
    }
    renderFleetList();
    renderDetailsCard();
    if (ac) {
      loadRouteForSelected(ac);
    }
  }

  function updateKpis(aircraftList) {
    dom.kpiTotal.textContent = aircraftList.length;
    dom.kpiAirborne.textContent = aircraftList.filter((a) => a.status === 'airborne').length;
    dom.kpiGround.textContent = aircraftList.filter((a) => a.status === 'ground').length;
    dom.kpiOffline.textContent = aircraftList.filter((a) => a.status === 'offline').length;
  }

  async function fetchFleet(force = false) {
    dom.refreshBtn.disabled = true;
    dom.refreshBtn.textContent = 'Ładowanie...';

    try {
      const res = await fetch(`/api/fleet${force ? '?refresh=1' : ''}`);
      const data = await res.json();

      let aircraftList = Array.isArray(data.aircraft) ? data.aircraft : [];
      if (state.demoMode) {
        aircraftList = applyDemoPositions(aircraftList);
      }

      state.aircraft = aircraftList;
      updateKpis(aircraftList);
      updateMapMarkers(aircraftList);
      renderFleetList();
      renderDetailsCard();

      if (state.demoMode) {
        dom.statusPill.className = 'status-pill demo';
        dom.statusText.textContent = 'Tryb demo (symulacja)';
        dom.errorBanner.classList.add('hidden');
      } else if (data.error) {
        dom.statusPill.className = 'status-pill error';
        dom.statusText.textContent = `Źródło: ${data.source}`;
        dom.errorBanner.textContent = data.error;
        dom.errorBanner.classList.remove('hidden');
      } else {
        dom.statusPill.className = 'status-pill live';
        dom.statusText.textContent = `Na żywo: ${data.source}`;
        dom.errorBanner.classList.add('hidden');
      }

      const timeStr = new Date(data.fetchedAt || Date.now()).toLocaleTimeString('pl-PL');
      dom.lastUpdated.textContent = `Ostatnia aktualizacja: ${timeStr}`;
    } catch (err) {
      dom.statusPill.className = 'status-pill error';
      dom.statusText.textContent = 'Błąd połączenia';
      dom.errorBanner.textContent = `Nie można połączyć z serwerem aplikacji: ${err.message}`;
      dom.errorBanner.classList.remove('hidden');
    } finally {
      dom.refreshBtn.disabled = false;
      dom.refreshBtn.textContent = 'Odśwież';
    }
  }

  function resetAutoRefresh() {
    if (state.timerId) {
      clearInterval(state.timerId);
      state.timerId = null;
    }
    if (state.autoRefresh) {
      state.timerId = setInterval(() => fetchFleet(false), REFRESH_INTERVAL_MS);
    }
  }

  // Event listeners
  dom.searchInput.addEventListener('input', (e) => {
    state.search = e.target.value;
    renderFleetList();
  });

  for (const chip of dom.filterChips) {
    chip.addEventListener('click', () => {
      for (const c of dom.filterChips) c.classList.remove('active');
      chip.classList.add('active');
      state.filter = chip.dataset.filter;
      renderFleetList();
    });
  }

  dom.refreshBtn.addEventListener('click', () => fetchFleet(true));
  dom.fitBoundsBtn.addEventListener('click', () => fitMapToActive());
  dom.closeDetailsBtn.addEventListener('click', () => {
    state.selectedHex = null;
    clearSelectedRoute();
    updateMapMarkers(state.aircraft);
    renderFleetList();
    renderDetailsCard();
  });

  dom.autoRefreshToggle.addEventListener('change', (e) => {
    state.autoRefresh = e.target.checked;
    resetAutoRefresh();
  });

  dom.demoModeToggle.addEventListener('change', (e) => {
    state.demoMode = e.target.checked;
    state.trails.clear();
    for (const line of state.trailLayers.values()) map.removeLayer(line);
    state.trailLayers.clear();
    state.initialFitDone = false;
    async function openReportModal() {
    dom.reportModal.classList.remove('hidden');
    dom.reportBody.innerHTML = '<p style="color:var(--text-muted);font-size:13px;">Ładowanie raportu 24h...</p>';
    try {
      const res = await fetch('/api/report');
      const { report, emailStatus } = await res.json();
      renderReportModal(report, emailStatus);
    } catch (err) {
      dom.reportStatusBox.textContent = `Błąd pobierania raportu: ${err.message}`;
    }
  }

  function renderReportModal(report, emailStatus, overrideMsg = null) {
    const recipientLabel = emailStatus.recipient || 'nie ustawiono';
    dom.reportMeta.textContent = `Odbiorca: ${recipientLabel} · Harmonogram: co ${emailStatus.intervalHours}h · Aktywne: ${report.activeAircraftCount}/${report.totalFleet}`;
    if (document.activeElement !== dom.reportEmailInput) {
      dom.reportEmailInput.value = emailStatus.recipient || '';
    }

    if (overrideMsg) {
      dom.reportStatusBox.textContent = overrideMsg;
    } else if (!emailStatus.recipient) {
      dom.reportStatusBox.textContent =
        'Wpisz powyżej adres e-mail, na który aplikacja ma wysyłać raport dobowy co 24h.';
    } else if (!emailStatus.mailerConfigured) {
      dom.reportStatusBox.innerHTML =
        'Wysyłka e-mail wymaga ustawienia zmiennych środowiskowych <code>SMTP_USER</code> i <code>SMTP_PASS</code> (hasło aplikacji Gmail) lub <code>RESEND_API_KEY</code>. Raport 24h jest nadal zbierany i zapisywany lokalnie.';
    } else {
      const lastSent = emailStatus.lastSentAt
        ? new Date(emailStatus.lastSentAt).toLocaleString('pl-PL')
        : 'jeszcze nie wysłano';
      dom.reportStatusBox.textContent = `Poczta skonfigurowana (${emailStatus.mode}). Ostatnia wysyłka: ${lastSent}${emailStatus.lastError ? ` · Błąd: ${emailStatus.lastError}` : ''}`;
    }

    const rowsHtml = report.rows
      .map((r) => {
        const flightsHtml =
          r.flights.length > 0
            ? r.flights.map((f) => `<div><strong>${f.callsign}</strong> (${f.route})</div>`).join('')
            : '<span style="color:var(--text-muted);">Brak aktywności w ostatnich 24h</span>';
        const lastSeen = r.lastSeenAt
          ? new Date(r.lastSeenAt).toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' })
          : '—';
        return `
          <tr>
            <td><strong>${r.reg}</strong></td>
            <td>${r.variant}</td>
            <td>${flightsHtml}</td>
            <td>${r.maxAltFt ? r.maxAltFt.toLocaleString('pl-PL') + ' ft' : '—'}</td>
            <td>${r.maxSpeedKt ? r.maxSpeedKt + ' kt' : '—'}</td>
            <td>${lastSeen}</td>
          </tr>
        `;
      })
      .join('');

    dom.reportBody.innerHTML = `
      <table class="report-table">
        <thead>
          <tr>
            <th>Rejestracja</th>
            <th>Wariant</th>
            <th>Zaobserwowane rejsy (24h)</th>
            <th>Maks. wys.</th>
            <th>Maks. prędk.</th>
            <th>Ostatni sygnał</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    `;
  }

  dom.reportBtn.addEventListener('click', openReportModal);
  dom.closeReportBtn.addEventListener('click', () => dom.reportModal.classList.add('hidden'));
  dom.reportModal.addEventListener('click', (e) => {
    if (e.target === dom.reportModal) dom.reportModal.classList.add('hidden');
  });
  dom.saveReportEmailBtn.addEventListener('click', async () => {
    const recipient = dom.reportEmailInput.value.trim();
    dom.saveReportEmailBtn.disabled = true;
    try {
      const res = await fetch('/api/report/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ recipient }),
      });
      const data = await res.json();
      if (!res.ok) {
        dom.reportStatusBox.textContent = data.message || 'Nieprawidłowy adres e-mail.';
      } else {
        const repRes = await fetch('/api/report');
        const repData = await repRes.json();
        renderReportModal(
          repData.report,
          data.emailStatus,
          recipient ? `Zapisano adres odbiorcy: ${recipient}` : 'Usunięto adres odbiorcy.'
        );
      }
    } catch (err) {
      dom.reportStatusBox.textContent = `Błąd zapisu adresu: ${err.message}`;
    } finally {
      dom.saveReportEmailBtn.disabled = false;
    }
  });

  dom.sendReportBtn.addEventListener('click', async () => {
    dom.sendReportBtn.disabled = true;
    dom.sendReportBtn.textContent = 'Wysyłanie...';
    try {
      const recipient = dom.reportEmailInput.value.trim();
      const res = await fetch('/api/report/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ recipient }),
      });
      const data = await res.json();
      if (data.report && data.emailStatus) {
        renderReportModal(data.report, data.emailStatus, data.message);
      } else {
        dom.reportStatusBox.textContent = data.message || 'Błąd wysyłki.';
      }
    } catch (err) {
      dom.reportStatusBox.textContent = `Błąd wysyłki: ${err.message}`;
    } finally {
      dom.sendReportBtn.disabled = false;
      dom.sendReportBtn.textContent = 'Wyślij raport e-mail teraz';
    }
  });

  fetchFleet(false);
  });

  async function openReportModal() {
    dom.reportModal.classList.remove('hidden');
    dom.reportBody.innerHTML = '<p style="color:var(--text-muted);font-size:13px;">Ładowanie raportu 24h...</p>';
    try {
      const res = await fetch('/api/report');
      const { report, emailStatus } = await res.json();
      renderReportModal(report, emailStatus);
    } catch (err) {
      dom.reportStatusBox.textContent = `Błąd pobierania raportu: ${err.message}`;
    }
  }

  function renderReportModal(report, emailStatus, overrideMsg = null) {
    const recipientLabel = emailStatus.recipient || 'nie ustawiono';
    dom.reportMeta.textContent = `Odbiorca: ${recipientLabel} · Harmonogram: co ${emailStatus.intervalHours}h · Aktywne: ${report.activeAircraftCount}/${report.totalFleet}`;
    if (document.activeElement !== dom.reportEmailInput) {
      dom.reportEmailInput.value = emailStatus.recipient || '';
    }

    if (overrideMsg) {
      dom.reportStatusBox.textContent = overrideMsg;
    } else if (!emailStatus.recipient) {
      dom.reportStatusBox.textContent =
        'Wpisz powyżej adres e-mail, na który aplikacja ma wysyłać raport dobowy co 24h.';
    } else if (!emailStatus.mailerConfigured) {
      dom.reportStatusBox.innerHTML =
        'Wysyłka e-mail wymaga ustawienia zmiennych środowiskowych <code>SMTP_USER</code> i <code>SMTP_PASS</code> (hasło aplikacji Gmail) lub <code>RESEND_API_KEY</code>. Raport 24h jest nadal zbierany i zapisywany lokalnie.';
    } else {
      const lastSent = emailStatus.lastSentAt
        ? new Date(emailStatus.lastSentAt).toLocaleString('pl-PL')
        : 'jeszcze nie wysłano';
      dom.reportStatusBox.textContent = `Poczta skonfigurowana (${emailStatus.mode}). Ostatnia wysyłka: ${lastSent}${emailStatus.lastError ? ` · Błąd: ${emailStatus.lastError}` : ''}`;
    }

    const rowsHtml = report.rows
      .map((r) => {
        const flightsHtml =
          r.flights.length > 0
            ? r.flights.map((f) => `<div><strong>${f.callsign}</strong> (${f.route})</div>`).join('')
            : '<span style="color:var(--text-muted);">Brak aktywności w ostatnich 24h</span>';
        const lastSeen = r.lastSeenAt
          ? new Date(r.lastSeenAt).toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' })
          : '—';
        return `
          <tr>
            <td><strong>${r.reg}</strong></td>
            <td>${r.variant}</td>
            <td>${flightsHtml}</td>
            <td>${r.maxAltFt ? r.maxAltFt.toLocaleString('pl-PL') + ' ft' : '—'}</td>
            <td>${r.maxSpeedKt ? r.maxSpeedKt + ' kt' : '—'}</td>
            <td>${lastSeen}</td>
          </tr>
        `;
      })
      .join('');

    dom.reportBody.innerHTML = `
      <table class="report-table">
        <thead>
          <tr>
            <th>Rejestracja</th>
            <th>Wariant</th>
            <th>Zaobserwowane rejsy (24h)</th>
            <th>Maks. wys.</th>
            <th>Maks. prędk.</th>
            <th>Ostatni sygnał</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    `;
  }

  dom.reportBtn.addEventListener('click', openReportModal);
  dom.closeReportBtn.addEventListener('click', () => dom.reportModal.classList.add('hidden'));
  dom.reportModal.addEventListener('click', (e) => {
    if (e.target === dom.reportModal) dom.reportModal.classList.add('hidden');
  });
  dom.saveReportEmailBtn.addEventListener('click', async () => {
    const recipient = dom.reportEmailInput.value.trim();
    dom.saveReportEmailBtn.disabled = true;
    try {
      const res = await fetch('/api/report/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ recipient }),
      });
      const data = await res.json();
      if (!res.ok) {
        dom.reportStatusBox.textContent = data.message || 'Nieprawidłowy adres e-mail.';
      } else {
        const repRes = await fetch('/api/report');
        const repData = await repRes.json();
        renderReportModal(
          repData.report,
          data.emailStatus,
          recipient ? `Zapisano adres odbiorcy: ${recipient}` : 'Usunięto adres odbiorcy.'
        );
      }
    } catch (err) {
      dom.reportStatusBox.textContent = `Błąd zapisu adresu: ${err.message}`;
    } finally {
      dom.saveReportEmailBtn.disabled = false;
    }
  });

  dom.sendReportBtn.addEventListener('click', async () => {
    dom.sendReportBtn.disabled = true;
    dom.sendReportBtn.textContent = 'Wysyłanie...';
    try {
      const recipient = dom.reportEmailInput.value.trim();
      const res = await fetch('/api/report/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ recipient }),
      });
      const data = await res.json();
      if (data.report && data.emailStatus) {
        renderReportModal(data.report, data.emailStatus, data.message);
      } else {
        dom.reportStatusBox.textContent = data.message || 'Błąd wysyłki.';
      }
    } catch (err) {
      dom.reportStatusBox.textContent = `Błąd wysyłki: ${err.message}`;
    } finally {
      dom.sendReportBtn.disabled = false;
      dom.sendReportBtn.textContent = 'Wyślij raport e-mail teraz';
    }
  });

  fetchFleet(false);
  resetAutoRefresh();
})();
