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

  const MAP_SVG_NS = "http://www.w3.org/2000/svg";
  const MAP_WIDTH = 1200;
  const MAP_HEIGHT = 560;
  const MAP_PADDING = 24;
  const WORLD_LAND = [
    [[-168,72],[-150,70],[-137,61],[-130,53],[-124,48],[-124,40],[-117,32],[-108,24],[-98,18],[-91,19],[-84,9],[-79,9],[-77,18],[-82,25],[-75,32],[-67,44],[-60,51],[-56,59],[-70,68],[-91,73],[-112,76],[-140,74]],
    [[-53,82],[-39,82],[-22,75],[-30,61],[-46,58],[-59,68]],
    [[-81,12],[-70,9],[-61,2],[-51,-3],[-45,-13],[-50,-23],[-57,-34],[-66,-55],[-73,-48],[-77,-28],[-80,-8]],
    [[-11,71],[8,72],[25,68],[40,61],[55,58],[71,60],[88,67],[112,63],[133,58],[151,60],[169,55],[178,49],[166,42],[151,40],[139,34],[130,27],[121,20],[111,8],[102,2],[92,8],[83,18],[74,22],[64,25],[55,31],[45,37],[35,37],[25,43],[15,46],[7,51],[-3,54],[-10,61]],
    [[-17,36],[0,37],[19,33],[33,27],[43,12],[49,-10],[41,-24],[31,-34],[18,-35],[8,-29],[-1,-16],[-8,-1],[-15,13]],
    [[43,12],[52,17],[58,23],[52,29],[46,26]],
    [[112,-11],[129,-11],[145,-17],[154,-27],[146,-38],[131,-43],[116,-35],[112,-22]],
    [[-8,59],[-3,58],[0,51],[-5,50]],
    [[130,33],[137,36],[143,43],[146,40],[140,34]]
  ];

  function createMapSvgElement(tag, attributes) {
    const element = document.createElementNS(MAP_SVG_NS, tag);
    Object.entries(attributes || {}).forEach(([name, value]) => element.setAttribute(name, String(value)));
    return element;
  }

  function projectMapPoint(point) {
    const longitude = Math.max(-180, Math.min(180, Number(point.longitude)));
    const latitude = Math.max(-85, Math.min(85, Number(point.latitude)));
    return {
      x: MAP_PADDING + ((longitude + 180) / 360) * (MAP_WIDTH - MAP_PADDING * 2),
      y: MAP_PADDING + ((90 - latitude) / 180) * (MAP_HEIGHT - MAP_PADDING * 2)
    };
  }

  function renderOperationsMap(payload) {
    const target = document.getElementById("eagHomeRecentRoutesMap");
    const status = document.getElementById("eagHomeMapStatus");
    if (!target) return;

    const flights = Array.isArray(payload.flights) ? payload.flights : [];
    const dayCount = Number(payload.days || 30);
    const flightCount = flights.reduce((total, flight) =>
      total + Math.max(1, Number(flight.flightCount || 1)), 0);

    const pairs = new Map();
    const codes = new Set();
    flights.forEach(flight => {
      const departure = String(flight.departure || "").trim().toUpperCase();
      const arrival = String(flight.arrival || "").trim().toUpperCase();
      if (!/^[A-Z0-9]{4}$/.test(departure) || !/^[A-Z0-9]{4}$/.test(arrival) || departure === arrival) return;
      const key = departure + "|" + arrival;
      const route = pairs.get(key) || { departure, arrival, count: 0 };
      route.count += Math.max(1, Number(flight.flightCount || 1));
      pairs.set(key, route);
      codes.add(departure);
      codes.add(arrival);
    });

    if (status) {
      status.textContent = "Last " + dayCount + " days · " + numberFormat.format(flightCount) +
        " flights · " + numberFormat.format(pairs.size) + " routes";
    }

    if (!pairs.size) {
      showHomeMapMessage("No completed flights with valid ICAO airport codes were imported during this period.");
      return;
    }

    const renderToken = ++operationsMapRenderToken;
    const coordinatePath = "/platform/airport-coordinates?codes=" +
      encodeURIComponent(Array.from(codes).join(","));

    getJson(coordinatePath)
      .then(coordinateData => {
        if (renderToken !== operationsMapRenderToken || !target.isConnected) return;
        const airports = coordinateData && coordinateData.airports ? coordinateData.airports : {};
        const mappedRoutes = Array.from(pairs.values()).map(route => ({
          ...route,
          from: airports[route.departure],
          to: airports[route.arrival]
        })).filter(route => route.from && route.to);

        if (!mappedRoutes.length) {
          showHomeMapMessage("Recent flight records are available, but no airport coordinates matched their ICAO codes.", true);
          if (status) status.textContent = "Airport coordinates unavailable";
          return;
        }

        const svg = createMapSvgElement("svg", {
          viewBox: "0 0 " + MAP_WIDTH + " " + MAP_HEIGHT,
          role: "img",
          "aria-label": "World map showing " + mappedRoutes.length +
            " Echo Air Group routes completed in the last " + dayCount + " days.",
          preserveAspectRatio: "xMidYMid meet",
          focusable: "false"
        });
        const title = createMapSvgElement("title", {});
        title.textContent = "Echo Air Group recent flight routes";
        svg.appendChild(title);
        const description = createMapSvgElement("desc", {});
        description.textContent = numberFormat.format(flightCount) +
          " completed flights across " + mappedRoutes.length +
          " mapped routes. Airport dots mark departure and arrival airports.";
        svg.appendChild(description);

        svg.appendChild(createMapSvgElement("rect", {
          x: 0, y: 0, width: MAP_WIDTH, height: MAP_HEIGHT, rx: 18, fill: "#eaf1e7"
        }));

        const grid = createMapSvgElement("g", {
          fill: "none", stroke: "#d4dfd0", "stroke-width": 1, opacity: 0.9
        });
        for (let longitude = -150; longitude <= 150; longitude += 30) {
          const point = projectMapPoint({ longitude, latitude: 0 });
          grid.appendChild(createMapSvgElement("path", {
            d: "M " + point.x + " " + MAP_PADDING + " V " + (MAP_HEIGHT - MAP_PADDING)
          }));
        }
        for (let latitude = -60; latitude <= 60; latitude += 30) {
          const point = projectMapPoint({ longitude: 0, latitude });
          grid.appendChild(createMapSvgElement("path", {
            d: "M " + MAP_PADDING + " " + point.y + " H " + (MAP_WIDTH - MAP_PADDING)
          }));
        }
        svg.appendChild(grid);

        const land = createMapSvgElement("g", {
          fill: "#d1ddc9", stroke: "#b7c6ae", "stroke-width": 1.5,
          "stroke-linejoin": "round"
        });
        WORLD_LAND.forEach(points => {
          const d = points.map((point, index) => {
            const projected = projectMapPoint({ longitude: point[0], latitude: point[1] });
            return (index ? "L " : "M ") + projected.x.toFixed(1) + " " + projected.y.toFixed(1);
          }).join(" ") + " Z";
          land.appendChild(createMapSvgElement("path", { d }));
        });
        svg.appendChild(land);

        const routeLayer = createMapSvgElement("g", {
          fill: "none", stroke: "#6c9e24", "stroke-linecap": "round"
        });
        mappedRoutes.forEach(route => {
          const from = projectMapPoint(route.from);
          const to = projectMapPoint(route.to);
          const dx = to.x - from.x;
          const dy = to.y - from.y;
          const distance = Math.sqrt(dx * dx + dy * dy);
          const arc = Math.min(88, Math.max(16, distance * 0.12));
          const controlX = (from.x + to.x) / 2;
          const controlY = (from.y + to.y) / 2 - arc;
          const path = createMapSvgElement("path", {
            d: "M " + from.x.toFixed(1) + " " + from.y.toFixed(1) +
              " Q " + controlX.toFixed(1) + " " + controlY.toFixed(1) +
              " " + to.x.toFixed(1) + " " + to.y.toFixed(1),
            stroke: "#6c9e24",
            "stroke-width": Math.min(5, 1.4 + Math.log2(route.count + 1)),
            opacity: 0.66
          });
          const tooltip = createMapSvgElement("title", {});
          tooltip.textContent = route.departure + " → " + route.arrival +
            " · " + numberFormat.format(route.count) + " completed flight(s)";
          path.appendChild(tooltip);
          routeLayer.appendChild(path);
        });
        svg.appendChild(routeLayer);

        const pointCounts = new Map();
        mappedRoutes.forEach(route => {
          pointCounts.set(route.departure, (pointCounts.get(route.departure) || 0) + route.count);
          pointCounts.set(route.arrival, (pointCounts.get(route.arrival) || 0) + route.count);
        });
        const airportLayer = createMapSvgElement("g", {});
        Array.from(pointCounts.entries()).forEach(([code, count]) => {
          const point = projectMapPoint(airports[code]);
          const marker = createMapSvgElement("circle", {
            cx: point.x, cy: point.y,
            r: Math.min(8, 4 + Math.log2(count + 1)),
            fill: "#6c9e24", stroke: "#ffffff", "stroke-width": 2
          });
          const tooltip = createMapSvgElement("title", {});
          tooltip.textContent = code + " · " + numberFormat.format(count) + " flight(s)";
          marker.appendChild(tooltip);
          airportLayer.appendChild(marker);
        });
        svg.appendChild(airportLayer);

        const legend = createMapSvgElement("g", {});
        legend.appendChild(createMapSvgElement("rect", {
          x: MAP_WIDTH - 222, y: MAP_HEIGHT - 58, width: 202, height: 38,
          rx: 10, fill: "#ffffff", opacity: 0.86
        }));
        legend.appendChild(createMapSvgElement("path", {
          d: "M " + (MAP_WIDTH - 204) + " " + (MAP_HEIGHT - 39) +
            " q 12 -12 24 0", fill: "none", stroke: "#6c9e24",
          "stroke-width": 3, "stroke-linecap": "round"
        }));
        const legendText = createMapSvgElement("text", {
          x: MAP_WIDTH - 168, y: MAP_HEIGHT - 34,
          fill: "#52634b", "font-size": 13, "font-weight": 700
        });
        legendText.textContent = "Completed flight routes";
        legend.appendChild(legendText);
        svg.appendChild(legend);

        target.replaceChildren(svg);
        target.dataset.mapState = "ready";
        const missing = Array.isArray(coordinateData.missing) ? coordinateData.missing.length : 0;
        if (status) {
          status.textContent = "Last " + dayCount + " days · " + numberFormat.format(flightCount) +
            " flights · " + numberFormat.format(mappedRoutes.length) + " routes mapped" +
            (missing ? " · " + missing + " airport codes unmatched" : "");
        }
      })
      .catch(error => {
        if (renderToken !== operationsMapRenderToken) return;
        showHomeMapMessage("The route data loaded, but airport coordinates could not be retrieved. " +
          (error && error.message ? error.message : "Please try again later."), true);
        if (status) status.textContent = "Map data temporarily unavailable";
      });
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
