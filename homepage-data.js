(() => {
  "use strict";

  const API = (window.ECHO_API_URL || "https://echo-air-group-api.onrender.com/api").replace(/\/$/, "");
  const numberFormat = new Intl.NumberFormat("en-GB");
  let knownRoutes = [];
  let routeLoadState = 'loading';
  let airportCoordinatesPromise = null;
  let leafletPromise = null;
  let operationsMap = null;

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

  function parseAirportCsvLine(line) {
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

  function loadAirportCoordinates() {
    if (airportCoordinatesPromise) return airportCoordinatesPromise;
    airportCoordinatesPromise = (async () => {
      const sources = [
        {
          url: "https://raw.githubusercontent.com/jpatokal/openflights/master/data/airports.dat",
          parse(csv) {
            const airports = new Map();
            csv.split(/\r?\n/).forEach(line => {
              if (!line.trim()) return;
              const fields = parseAirportCsvLine(line);
              const icao = String(fields[5] || "").trim().toUpperCase();
              const latitude = Number(fields[6]);
              const longitude = Number(fields[7]);
              if (icao && icao !== "\\N" && /^[A-Z0-9]{4}$/.test(icao) &&
                  Number.isFinite(latitude) && Number.isFinite(longitude)) {
                airports.set(icao, { latitude, longitude });
              }
            });
            return airports;
          }
        },
        {
          url: "https://raw.githubusercontent.com/davidmegginson/ourairports-data/main/airports.csv",
          parse(csv) {
            const lines = csv.split(/\r?\n/);
            if (!lines.length) return new Map();
            const headers = parseAirportCsvLine(lines.shift().replace(/^\\uFEFF/, ""));
            const identIndex = headers.indexOf("ident");
            const latitudeIndex = headers.indexOf("latitude_deg");
            const longitudeIndex = headers.indexOf("longitude_deg");
            const airports = new Map();
            if (identIndex < 0 || latitudeIndex < 0 || longitudeIndex < 0) return airports;
            lines.forEach(line => {
              if (!line.trim()) return;
              const fields = parseAirportCsvLine(line);
              const icao = String(fields[identIndex] || "").trim().toUpperCase();
              const latitude = Number(fields[latitudeIndex]);
              const longitude = Number(fields[longitudeIndex]);
              if (/^[A-Z0-9]{4}$/.test(icao) &&
                  Number.isFinite(latitude) && Number.isFinite(longitude)) {
                airports.set(icao, { latitude, longitude });
              }
            });
            return airports;
          }
        }
      ];

      const failures = [];
      for (const source of sources) {
        try {
          const response = await fetch(source.url, { cache: "force-cache" });
          if (!response.ok) throw new Error("HTTP " + response.status);
          const airports = source.parse(await response.text());
          if (!airports.size) throw new Error("No ICAO airport coordinates found");
          return airports;
        } catch (error) {
          failures.push(error.message);
        }
      }
      throw new Error("Airport coordinates are unavailable from both reference sources (" + failures.join("; ") + ").");
    })().catch(error => {
      airportCoordinatesPromise = null;
      throw error;
    });
    return airportCoordinatesPromise;
  }

  function ensureLeaflet() {
    if (window.L) return Promise.resolve(window.L);
    if (leafletPromise) return leafletPromise;

    leafletPromise = (async () => {
      const sources = [
        "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js",
        "https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js"
      ];
      let lastError = null;
      for (let index = 0; index < sources.length; index += 1) {
        try {
          await new Promise((resolve, reject) => {
            const script = document.createElement("script");
            script.src = sources[index];
            script.async = true;
            script.dataset.eagHomeLeaflet = "true";
            script.onload = () => window.L ? resolve() : reject(new Error("The map library did not initialize."));
            script.onerror = () => {
              script.remove();
              reject(new Error("Map library source " + (index + 1) + " could not be loaded."));
            };
            document.head.appendChild(script);
          });
          if (index > 0 && !document.querySelector("link[data-eag-home-leaflet-fallback]")) {
            const stylesheet = document.createElement("link");
            stylesheet.rel = "stylesheet";
            stylesheet.href = "https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css";
            stylesheet.dataset.eagHomeLeafletFallback = "true";
            document.head.appendChild(stylesheet);
          }
          return window.L;
        } catch (error) {
          lastError = error;
        }
      }
      throw lastError || new Error("The map library could not be loaded.");
    })().catch(error => {
      leafletPromise = null;
      throw error;
    });
    return leafletPromise;
  }

  function showHomeMapMessage(message, isError = false) {
    const target = document.getElementById("eagHomeRecentRoutesMap");
    if (!target) return;
    if (operationsMap) {
      operationsMap.remove();
      operationsMap = null;
    }
    target.replaceChildren(makeNode("div", "home-map-message" + (isError ? " home-map-error" : ""), message));
  }

  async function renderOperationsMap(payload) {
    const target = document.getElementById("eagHomeRecentRoutesMap");
    const status = document.getElementById("eagHomeMapStatus");
    if (!target) return;

    const flights = Array.isArray(payload.flights) ? payload.flights : [];
    const dayCount = Number(payload.days || 30);
    const flightCount = flights.reduce((total, flight) => total + Math.max(1, Number(flight.flightCount || 1)), 0);
    if (status) status.textContent = "Last " + dayCount + " days · " + numberFormat.format(flightCount) +
      " flights" + (payload.aggregate ? " · route history" : "");

    if (!flights.length) {
      showHomeMapMessage("No completed flights were imported during this period, so there are no routes to plot yet.");
      return;
    }

    try {
      const [L, airports] = await Promise.all([ensureLeaflet(), loadAirportCoordinates()]);
      const pairs = new Map();
      const bounds = [];
      const airportPoints = new Map();

      flights.forEach(flight => {
        const departure = String(flight.departure || "").trim().toUpperCase();
        const arrival = String(flight.arrival || "").trim().toUpperCase();
        const from = airports.get(departure);
        const to = airports.get(arrival);
        if (!from || !to || departure === arrival) return;

        const key = departure + "|" + arrival;
        const existing = pairs.get(key) || { departure, arrival, from, to, count: 0 };
        existing.count += Math.max(1, Number(flight.flightCount || 1));
        pairs.set(key, existing);
        airportPoints.set(departure, from);
        airportPoints.set(arrival, to);
        bounds.push([from.latitude, from.longitude], [to.latitude, to.longitude]);
      });

      if (!pairs.size) {
        showHomeMapMessage("Recent flight records are available, but their airport codes could not be matched to map coordinates.");
        return;
      }

      if (operationsMap) {
        operationsMap.remove();
        operationsMap = null;
      }
      target.replaceChildren();
      operationsMap = L.map(target, {
        scrollWheelZoom: false,
        worldCopyJump: true,
        preferCanvas: true
      });

      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 12,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
      }).addTo(operationsMap);

      pairs.forEach(route => {
        const line = L.polyline([
          [route.from.latitude, route.from.longitude],
          [route.to.latitude, route.to.longitude]
        ], {
          color: "#78a923",
          weight: Math.min(6, 2 + Math.log2(route.count + 1)),
          opacity: 0.78,
          lineCap: "round"
        }).addTo(operationsMap);

        const popup = document.createElement("div");
        const title = document.createElement("strong");
        title.textContent = route.departure + " → " + route.arrival;
        const detail = document.createElement("div");
        detail.textContent = numberFormat.format(route.count) + " completed flight(s)";
        popup.append(title, detail);
        line.bindPopup(popup);
      });

      airportPoints.forEach((point, code) => {
        L.circleMarker([point.latitude, point.longitude], {
          radius: 5,
          color: "#ffffff",
          weight: 1.5,
          fillColor: "#6f9f23",
          fillOpacity: 1
        }).addTo(operationsMap).bindTooltip(code, {
          direction: "top",
          offset: [0, -5]
        });
      });

      operationsMap.fitBounds(bounds, { padding: [34, 34], maxZoom: 5 });
      window.requestAnimationFrame(() => operationsMap && operationsMap.invalidateSize());
      window.setTimeout(() => operationsMap && operationsMap.invalidateSize(), 180);
    } catch (error) {
      showHomeMapMessage("The recent-flight map could not be loaded. Please try again later. " + error.message, true);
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
