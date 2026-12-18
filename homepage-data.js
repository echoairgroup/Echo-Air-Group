(() => {
  "use strict";

  const API = (window.ECHO_API_URL || "https://echo-air-group-api.onrender.com/api").replace(/\/$/, "");
  const numberFormat = new Intl.NumberFormat("en-GB");
  let knownRoutes = [];
  let routeLoadState = 'loading';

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

  async function renderHomeFlightMap(payload) {
    const target = document.getElementById("eagHomeRecentRoutesMap");
    const status = document.getElementById("eagHomeMapStatus");
    if (!target) return;

    const flights = Array.isArray(payload && payload.flights) ? payload.flights : [];
    const flightCount = Number(payload && payload.count !== undefined ? payload.count : flights.length);

    if (status) {
      status.textContent = "Last 30 days · " + numberFormat.format(flightCount) + " flights · Loading map…";
    }

    try {
      if (!window.EAGFlownRouteMap || typeof window.EAGFlownRouteMap.render !== "function") {
        throw new Error("The shared Routes map engine did not load.");
      }

      await window.EAGFlownRouteMap.render(target, flights);

      if (status) {
        status.textContent = numberFormat.format(flightCount) +
          " completed flights · Last 30 days";
      }
      target.dataset.mapState = flights.length ? "ready" : "empty";
    } catch (error) {
      target.replaceChildren(makeNode(
        "div",
        "home-map-message home-map-error",
        "The flight map could not be displayed. " +
          (error && error.message ? error.message : "Please try again later.")
      ));
      target.dataset.mapState = "error";
      if (status) status.textContent = "Flight map unavailable";
    }
  }

  function showHomeFlightMapError(message) {
    const target = document.getElementById("eagHomeRecentRoutesMap");
    const status = document.getElementById("eagHomeMapStatus");
    if (target) {
      target.replaceChildren(makeNode("div", "home-map-message home-map-error", message));
      target.dataset.mapState = "error";
    }
    if (status) status.textContent = "Flight history unavailable";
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
      void renderHomeFlightMap(recentFlights.value);
    } else {
      updateStat("flights", "Unavailable");
      const recentTarget = document.getElementById("eagHomeRecentFlights");
      if (recentTarget) recentTarget.replaceChildren(makeNode("div", "home-data-state home-data-error",
        "Recent flight activity is temporarily unavailable."));
      showHomeFlightMapError("Recent completed flight data is temporarily unavailable.");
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
    }, 15 * 60 * 1000);
  }

  loadOverview();
  startRefresh();
})();
