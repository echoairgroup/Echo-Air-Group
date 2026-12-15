(() => {
  "use strict";

  const API = (window.ECHO_API_URL || "https://echo-air-group-api.onrender.com/api").replace(/\/$/, "");
  const numberFormat = new Intl.NumberFormat("en-GB");
  let knownRoutes = [];
  let routeLoadState = 'loading';
  let operationsMapRenderToken = 0;

  async function getJson(path) {
    const response = await fetch(API + path, {
      cache: "no-store",
      headers: { Accept: "application/json" }
    });
    let payload;
    try {
      payload = await response.json();
    } catch {
      throw new Error("The server returned an invalid response.");
    }
    if (!response.ok) throw new Error(payload.error || "The data service is unavailable.");
    return payload;
  }

  function updateStat(name, value) {
    const element = document.querySelector('[data-home-stat="' + name + '"]');
    if (!element) return;
    element.textContent = value === null || value === undefined ? "—" :
      (typeof value === "number" ? numberFormat.format(value) : String(value));
  }

  function makeNode(tag, className, value) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (value !== undefined && value !== null) element.textContent = String(value);
    return element;
  }

  function renderRoutes(payload) {
    const target = document.getElementById("eagHomeRouteCards");
    if (!target) return;

    const routes = Array.isArray(payload.routes) ? payload.routes : [];
    knownRoutes = routes;
    routeLoadState = 'ready';
    window.EAGHomeRoutes = routes;
    updateStat("routes", Number(payload.count ?? routes.length));

    const activeRoutes = routes
      .filter(route => route && !route.archived)
      .sort((a, b) => Number(b.totalFlights || 0) - Number(a.totalFlights || 0) ||
        String(a.departure || "").localeCompare(String(b.departure || "")));

    target.replaceChildren();
    if (!activeRoutes.length) {
      target.appendChild(makeNode("div", "home-data-state",
        "No completed active routes have been imported yet. When a linked pilot completes a flight, its route can appear here."));
      return;
    }

    activeRoutes.slice(0, 6).forEach(route => {
      const card = makeNode("article", "home-route-card");
      const routeLine = makeNode("div", "home-route-pair");
      routeLine.append(
        makeNode("span", "home-route-airport", route.departure || "----"),
        makeNode("span", "home-route-arrow", "→"),
        makeNode("span", "home-route-airport", route.arrival || "----")
      );
      const meta = makeNode("div", "home-route-meta",
        numberFormat.format(Number(route.totalFlights || 0)) + " completed flight(s)");
      if (Number(route.flights30d || 0) > 0) {
        meta.appendChild(makeNode("span", "home-route-recent",
          numberFormat.format(Number(route.flights30d)) + " in last 30 days"));
      } else {
        meta.appendChild(makeNode("span", "home-route-recent", "No flights in last 30 days"));
      }
      card.append(routeLine, meta);
      target.appendChild(card);
    });

    const updated = document.getElementById("eagHomeNetworkUpdated");
    if (updated) {
      const date = payload.lastSyncedAt ? new Date(payload.lastSyncedAt) : null;
      updated.textContent = date && !Number.isNaN(date.getTime())
        ? "NewSky data synced " + date.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })
        : "NewSky sync time not available";
    }
  }

  function renderRecentFlights(payload) {
    const target = document.getElementById("eagHomeRecentFlights");
    if (!target) return;
    const flights = Array.isArray(payload.flights) ? payload.flights.slice() : [];
    flights.sort((a, b) => new Date(b.date || 0).getTime() - new Date(a.date || 0).getTime());
    target.replaceChildren();

    if (!flights.length) {
      target.appendChild(makeNode("div", "home-data-state",
        "No completed flights were imported during the last 30 days. New activity will appear here after a linked pilot's flight is synchronized from NewSky."));
      return;
    }

    flights.slice(0, 3).forEach(flight => {
      const card = makeNode("article", "home-flight-card");
      const top = makeNode("div", "home-flight-card-top");
      const route = makeNode("div", "home-flight-route",
        (flight.departure || "----") + " → " + (flight.arrival || "----"));
      const time = flight.date ? new Date(flight.date) : null;
      const date = makeNode("time", "home-flight-date",
        time && !Number.isNaN(time.getTime())
          ? time.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })
          : "Date not supplied");
      if (time && !Number.isNaN(time.getTime())) date.dateTime = time.toISOString();
      top.append(route, date);

      const aircraft = makeNode("div", "home-flight-aircraft", flight.aircraft || "Aircraft not supplied");
      const pilot = makeNode("div", "home-flight-pilot", "Pilot · " + (flight.pilot || "Not linked"));
      card.append(top, aircraft, pilot);
      target.appendChild(card);
    });
  }

  function showHomeMapMessage(message, isError = false) {
    const target = document.getElementById("eagHomeRecentRoutesMap");
    if (!target) return;
    target.replaceChildren(makeNode("div", "home-map-message" + (isError ? " home-map-error" : ""), message));
  }

  let operationsMap = null;
  let leafletLoadPromise = null;

  let airportPromise = null;

  function parseAirportCsvRow(line) {
    const fields = [];
    let value = "";
    let quoted = false;
    for (let index = 0; index < line.length; index += 1) {
      const character = line[index];
      if (character === '"' && quoted && line[index + 1] === '"') {
        value += '"';
        index += 1;
      } else if (character === '"') {
        quoted = !quoted;
      } else if (character === "," && !quoted) {
        fields.push(value);
        value = "";
      } else {
        value += character;
      }
    }
    fields.push(value);
    return fields;
  }

  // Match the airport-coordinate source used by the working Routes page.
  // This avoids relying on the separate server-side coordinate lookup.
  function loadAirports() {
    if (airportPromise) return airportPromise;
    airportPromise = fetch(
      "https://raw.githubusercontent.com/jpatokal/openflights/master/data/airports.dat",
      {
        cache: "force-cache",
        headers: { Accept: "text/plain,text/csv;q=0.9,*/*;q=0.8" }
      }
    ).then(response => {
      if (!response.ok) throw new Error("Airport reference data is unavailable.");
      return response.text();
    }).then(csv => {
      const airports = new Map();
      csv.split(/\\r?\\n/).forEach(line => {
        if (!line.trim()) return;
        const fields = parseAirportCsvRow(line);
        const icao = String(fields[5] || "").trim().toUpperCase();
        const latitude = Number(fields[6]);
        const longitude = Number(fields[7]);
        if (!/^[A-Z0-9]{4}$/.test(icao) ||
            !Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
            !Number.isFinite(longitude) || longitude < -180 || longitude > 180) return;
        airports.set(icao, { lat: latitude, lon: longitude });
      });
      if (airports.size < 100) throw new Error("Airport reference data is incomplete.");
      return airports;
    }).catch(error => {
      airportPromise = null;
      throw error;
    });
    return airportPromise;
  }

  function loadLeaflet() {
    if (window.L) return Promise.resolve(window.L);
    if (leafletLoadPromise) return leafletLoadPromise;

    const cssUrl = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css";
    if (!document.querySelector('link[data-eag-leaflet-css="true"]')) {
      const stylesheet = document.createElement("link");
      stylesheet.rel = "stylesheet";
      stylesheet.href = cssUrl;
      stylesheet.dataset.eagLeafletCss = "true";
      document.head.appendChild(stylesheet);
    }

    leafletLoadPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js";
      script.async = true;
      script.dataset.eagLeaflet = "true";
      script.onload = () => window.L
        ? resolve(window.L)
        : reject(new Error("Leaflet loaded but its map engine is unavailable."));
      script.onerror = () => reject(new Error("The interactive map library could not be loaded."));
      document.head.appendChild(script);
    }).catch(error => {
      leafletLoadPromise = null;
      throw error;
    });

    return leafletLoadPromise;
  }

  async function renderOperationsMap(payload) {
    const target = document.getElementById("eagHomeRecentRoutesMap");
    const status = document.getElementById("eagHomeMapStatus");
    if (!target) return;

    const renderToken = ++operationsMapRenderToken;
    if (operationsMap) {
      operationsMap.remove();
      operationsMap = null;
    }
    target.replaceChildren();
    delete target.dataset.mapState;

    const flights = Array.isArray(payload.flights) ? payload.flights : [];
    const dayCount = Number(payload.days || 30);
    const flightCount = flights.reduce((total, flight) =>
      total + Math.max(1, Number(flight.flightCount || 1)), 0);

    const pairs = new Map();
    const codes = new Set();
    flights.forEach(flight => {
      const departure = String(flight.departure || "").trim().toUpperCase();
      const arrival = String(flight.arrival || "").trim().toUpperCase();
      if (!/^[A-Z0-9]{4}$/.test(departure) ||
          !/^[A-Z0-9]{4}$/.test(arrival) ||
          departure === arrival) return;

      const key = departure + "|" + arrival;
      const route = pairs.get(key) || { departure, arrival, count: 0 };
      route.count += Math.max(1, Number(flight.flightCount || 1));
      pairs.set(key, route);
      codes.add(departure);
      codes.add(arrival);
    });

    if (status) {
      status.textContent = "Last " + dayCount + " days · " +
        numberFormat.format(flightCount) + " flights · " +
        numberFormat.format(pairs.size) + " routes";
    }

    if (!pairs.size) {
      showHomeMapMessage("No completed flights with valid ICAO airport codes were imported during this period.");
      target.dataset.mapState = "empty";
      return;
    }

    try {
      // Use exactly the same airport reference data as flown-routes.js.
      const results = await Promise.all([loadAirports(), loadLeaflet()]);
      const airports = results[0];
      const L = results[1];
      if (renderToken !== operationsMapRenderToken || !target.isConnected) return;

      const mappedRoutes = Array.from(pairs.values()).map(route => ({
        ...route,
        from: airports.get(route.departure),
        to: airports.get(route.arrival)
      })).filter(route => {
        if (!route.from || !route.to) return false;
        const values = [
          Number(route.from.lat), Number(route.from.lon),
          Number(route.to.lat), Number(route.to.lon)
        ];
        return values.every(Number.isFinite) &&
          values[0] >= -90 && values[0] <= 90 &&
          values[2] >= -90 && values[2] <= 90 &&
          values[1] >= -180 && values[1] <= 180 &&
          values[3] >= -180 && values[3] <= 180;
      });

      if (!mappedRoutes.length) {
        showHomeMapMessage(
          "Recent flight records are available, but no matching airport coordinates were returned.",
          true
        );
        target.dataset.mapState = "unavailable";
        if (status) status.textContent = "Airport coordinates unavailable";
        return;
      }

      const map = L.map(target, {
        scrollWheelZoom: false,
        worldCopyJump: true,
        preferCanvas: true
      });
      operationsMap = map;

      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        minZoom: 2,
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
      }).addTo(map);

      const bounds = [];
      const airportCounts = new Map();

      mappedRoutes.forEach(route => {
        const from = [Number(route.from.lat), Number(route.from.lon)];
        const to = [Number(route.to.lat), Number(route.to.lon)];
        bounds.push(from, to);

        const line = L.polyline([from, to], {
          color: "#78a928",
          weight: Math.min(5, 1.5 + Math.log2(route.count + 1)),
          opacity: 0.78,
          lineCap: "round",
          lineJoin: "round"
        }).addTo(map);
        line.bindPopup(
          "<strong>" + route.departure + " → " + route.arrival +
          "</strong><br>" + numberFormat.format(route.count) +
          " completed flight(s)"
        );

        airportCounts.set(route.departure,
          (airportCounts.get(route.departure) || 0) + route.count);
        airportCounts.set(route.arrival,
          (airportCounts.get(route.arrival) || 0) + route.count);
      });

      airportCounts.forEach((count, code) => {
        const point = airports.get(code);
        if (!point) return;
        const marker = L.circleMarker(
          [Number(point.lat), Number(point.lon)],
          {
            radius: Math.min(9, 4 + Math.log2(count + 1)),
            color: "#ffffff",
            weight: 2,
            fillColor: "#6e9c1e",
            fillOpacity: 0.98
          }
        ).addTo(map);
        marker.bindPopup(
          "<strong>" + code + "</strong><br>" +
          numberFormat.format(count) + " flight endpoint(s)"
        );
        marker.bindTooltip(code, { direction: "top", offset: [0, -7] });
      });

      if (bounds.length) map.fitBounds(bounds, { padding: [34, 34], maxZoom: 5 });
      else map.setView([30, 5], 2);

      target.dataset.mapState = "ready";
      const missing = Array.from(codes).filter(code => !airports.has(code)).length;
      if (status) {
        status.textContent = "Last " + dayCount + " days · " +
          numberFormat.format(flightCount) + " flights · " +
          numberFormat.format(mappedRoutes.length) + " routes mapped" +
          (missing ? " · " + missing + " airport codes unmatched" : "");
      }

      window.setTimeout(() => {
        if (operationsMap === map && target.isConnected) map.invalidateSize();
      }, 120);
    } catch (error) {
      if (renderToken !== operationsMapRenderToken) return;
      if (operationsMap) {
        operationsMap.remove();
        operationsMap = null;
      }
      showHomeMapMessage(
        "Recent flight data loaded, but the live map could not be displayed. " +
        (error && error.message ? error.message : "Please try again later."),
        true
      );
      target.dataset.mapState = "error";
      if (status) status.textContent = "Map temporarily unavailable";
    }
  }

  function renderNewskyStatus(payload) {
    const status = payload && payload.newsky ? payload.newsky : {};
    const label = status.label || "Unknown";
    updateStat("sync", label);
    const stat = document.querySelector('[data-home-stat="sync"]');
    if (stat) {
      stat.dataset.status = status.status || "unknown";
      stat.title = status.detail || "Status from the Echo Air Group backend";
    }
  }

  async function loadOverview() {
    const jobs = await Promise.allSettled([
      getJson("/platform/fleet"),
      getJson("/platform/route-network"),
      getJson("/platform/routes?days=30"),
      getJson("/platform/status")
    ]);

    const [fleet, network, recentFlights, status] = jobs;
    if (fleet.status === "fulfilled") {
      updateStat("aircraft", Number(fleet.value.totals?.aircraftObserved || 0));
    } else updateStat("aircraft", "Unavailable");

    if (network.status === "fulfilled") renderRoutes(network.value);
    else {
      routeLoadState = "failed";
      updateStat("routes", "Unavailable");
      const target = document.getElementById("eagHomeRouteCards");
      if (target) target.replaceChildren(makeNode("div", "home-data-state home-data-error",
        "Route history is temporarily unavailable. Please open the Routes page and try again later."));
    }

    if (recentFlights.status === "fulfilled") {
      updateStat("flights", Number(recentFlights.value.count || 0));
      renderRecentFlights(recentFlights.value);
      void renderOperationsMap(recentFlights.value);
    } else {
      updateStat("flights", "Unavailable");
      const recentTarget = document.getElementById("eagHomeRecentFlights");
      if (recentTarget) recentTarget.replaceChildren(makeNode("div", "home-data-state home-data-error",
        "Recent flight activity is temporarily unavailable."));
      const fallbackFlights = network.status === "fulfilled"
        ? (Array.isArray(network.value.routes) ? network.value.routes : [])
            .filter(route => Number(route.flights30d || 0) > 0)
            .map(route => ({
              departure: route.departure,
              arrival: route.arrival,
              flightCount: Number(route.flights30d || 0),
              date: route.lastFlownAt || null
            }))
        : [];
      if (fallbackFlights.length) {
        // Keep the map working from aggregated recent routes if the detailed
        // flight-history endpoint is temporarily unavailable.
        void renderOperationsMap({ days: 30, flights: fallbackFlights, aggregate: true });
        const mapStatus = document.getElementById("eagHomeMapStatus");
        if (mapStatus) mapStatus.textContent = "Using recent route totals";
      } else {
        showHomeMapMessage("Recent flight data is temporarily unavailable. Please try again later.", true);
        const mapStatus = document.getElementById("eagHomeMapStatus");
        if (mapStatus) mapStatus.textContent = "Flight history unavailable";
      }
    }

    if (status.status === "fulfilled") renderNewskyStatus(status.value);
    else renderNewskyStatus({ newsky: { status: "unknown", label: "Unavailable" } });
  }
  window.findFlight = function findFlight() {
    const fromInput = document.getElementById("fromAirport");
    const toInput = document.getElementById("toAirport");
    const result = document.getElementById("finderResult");
    if (!fromInput || !toInput || !result) return;

    const departure = fromInput.value.trim().toUpperCase();
    const arrival = toInput.value.trim().toUpperCase();
    fromInput.value = departure;
    toInput.value = arrival;

    result.replaceChildren();
    result.classList.add("show");

    if (!/^[A-Z0-9]{4}$/.test(departure) || !/^[A-Z0-9]{4}$/.test(arrival)) {
      result.textContent = "Enter two valid four-character ICAO airport codes.";
      return;
    }
    if (departure === arrival) {
      result.textContent = "Departure and arrival airports must be different.";
      return;
    }

    if (routeLoadState === "loading") {
      result.textContent = "The flown route list is still loading. Please try again in a moment.";
      return;
    }
    if (routeLoadState === "failed") {
      result.textContent = "The route history is temporarily unavailable. Please open the Routes page later.";
      return;
    }

    const match = knownRoutes.find(route =>
      String(route.departure || "").toUpperCase() === departure &&
      String(route.arrival || "").toUpperCase() === arrival
    );
    if (!match) {
      result.textContent = "This route is not present in the imported Echo Air Group flight history yet. Browse the recorded network for routes our pilots have completed.";
      return;
    }

    const strong = makeNode("strong", "", "Route found in flight history. ");
    const details = makeNode("span", "",
      numberFormat.format(Number(match.totalFlights || 0)) + " completed flight(s)" +
      (match.archived ? " · archived from the active network." : " · " + numberFormat.format(Number(match.flights30d || 0)) + " in the last 30 days."));
    result.append(strong, details);
  };

  let refreshTimer = null;
  function startRefresh() {
    if (refreshTimer) window.clearInterval(refreshTimer);
    refreshTimer = window.setInterval(() => {
      if (document.visibilityState === "visible") loadOverview();
    }, 60000);
  }

  loadOverview();
  startRefresh();
})();
