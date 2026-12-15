(() => {
"use strict";

const API = (window.ECHO_API_URL || "https://echo-air-group-api.onrender.com/api").replace(/\/$/, "");
const STORAGE_KEY = "echo-air-group.route-centre.saved.v1";
const $ = id => document.getElementById(id);
const SVG_NS = "http://www.w3.org/2000/svg";
const MAP_WIDTH = 1200;
const MAP_HEIGHT = 560;
const MAP_PADDING = 26;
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

let currentRoute = null;
let currentCandidateCount = 0;
let savedRoutes = readSavedRoutes();
let generatedRouteCodes = [];
let mapRequestToken = 0;

const node = (tag, className, value) => {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (value !== undefined && value !== null) element.textContent = String(value);
  return element;
};

const svgNode = (tag, attributes) => {
  const element = document.createElementNS(SVG_NS, tag);
  Object.entries(attributes || {}).forEach(([name, value]) => element.setAttribute(name, String(value)));
  return element;
};

const number = value => Number(value || 0).toLocaleString("en-GB");
const duration = minutes => {
  const value = Math.max(0, Math.round(Number(minutes) || 0));
  const hours = Math.floor(value / 60);
  const mins = value % 60;
  return hours ? hours + "h" + (mins ? " " + mins + "m" : "") : mins + " min";
};

function validRoute(route) {
  return Boolean(route && Array.isArray(route.legs) && route.legs.length > 0 &&
    route.legs.length <= 3 && route.legs.every(leg =>
      leg && /^[A-Z0-9]{4}$/.test(String(leg.departure || "")) &&
      /^[A-Z0-9]{4}$/.test(String(leg.arrival || ""))));
}

function routeCode(route) {
  if (!route || !Array.isArray(route.legs) || !route.legs.length) return "";
  return route.routeCode || [route.legs[0].departure].concat(route.legs.map(leg => leg.arrival)).join("-");
}

function readSavedRoutes() {
  try {
    const value = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || "[]");
    if (!Array.isArray(value)) return [];
    return value.filter(entry => entry && validRoute(entry.route)).slice(0, 20);
  } catch (_) {
    return [];
  }
}

function persistSavedRoutes() {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(savedRoutes));
    return true;
  } catch (_) {
    return false;
  }
}

async function api(path, options = {}) {
  const headers = { Accept: "application/json", ...(options.headers || {}) };
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(API + path, { ...options, headers, cache: "no-store" });
  const raw = await response.text();
  let data = {};
  try { data = raw ? JSON.parse(raw) : {}; }
  catch (_) { data = { error: raw || "Unexpected server response." }; }
  if (!response.ok) throw new Error(data.error || "Request failed (" + response.status + ").");
  return data;
}

function feedback(message, isError = false) {
  const element = $("rcResultMessage");
  if (!element) return;
  element.textContent = message || "";
  element.classList.toggle("error", Boolean(isError));
}

function updateSliderLabels() {
  const region = Number($("rcRegion").value) === 0 ? "Europe" : "Worldwide";
  const hours = Number($("rcDuration").value);
  const durationLabel = "Up to " + hours + " h";
  const legs = Number($("rcLegs").value);
  const legsLabel = legs + " " + (legs === 1 ? "leg" : "legs");

  $("rcRegionValue").textContent = region;
  $("rcDurationValue").textContent = durationLabel;
  $("rcLegsValue").textContent = legsLabel;
  $("rcRegion").setAttribute("aria-valuetext", region);
  $("rcDuration").setAttribute("aria-valuetext", durationLabel);
  $("rcLegs").setAttribute("aria-valuetext", legsLabel);
}

function renderSource(data) {
  const routePairCount = Number(data.routePairCount || 0);
  const importedFlights = Number(data.importedFlights || 0);
  const airportCount = Number(data.airportCount || 0);
  const last = data.sync && data.sync.last_completed_at ? new Date(data.sync.last_completed_at) : null;
  const validLast = last && !Number.isNaN(last.getTime());
  const lastText = validLast
    ? last.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })
    : "not reported";
  const stale = validLast && Date.now() - last.getTime() > 36 * 60 * 60 * 1000;

  $("rcConnectionStatus").textContent = routePairCount > 0
    ? "Historical route network ready"
    : "Waiting for imported flight history";
  $("rcAircraftCount").textContent = number(routePairCount);
  $("rcScheduleCount").textContent = number(importedFlights);
  $("rcAirportCount").textContent = number(airportCount);
  $("rcSyncStatus").textContent = "Last completed NewSky sync: " + lastText + ". " +
    (data.newSkySyncConfigured ? "Automatic import is configured." : "Showing the latest imported records.");

  const readiness = $("rcReadinessPanel");
  readiness.dataset.state = routePairCount === 0 ? "blocked" : (stale ? "stale" : "ready");
  $("rcReadinessBadge").textContent = routePairCount === 0
    ? "NO ROUTE DATA"
    : (stale ? "SYNC MAY BE OUTDATED" : "HISTORICAL NETWORK");
  $("rcReadinessTitle").textContent = routePairCount > 0
    ? "A route network built from real completed flights."
    : "No imported routes are available yet.";
  $("rcReadinessDetail").textContent = routePairCount > 0
    ? (stale
      ? "The route history is available, but its latest completed NewSky sync is more than 36 hours old. Suggestions still use imported records."
      : "Every route suggestion is assembled from airport pairs found in completed Echo Air Group flights. Flight times and distances are historical averages.")
    : "The NewSky flight history currently contains no valid airport pairs. Check the automatic flight import connection.";
  $("rcReadinessRoutes").textContent = number(routePairCount);
  $("rcReadinessFlights").textContent = number(importedFlights);
  $("rcReadinessAirports").textContent = number(airportCount);
}

function emptyResult(title, message, badge = "NO MATCH") {
  $("rcResultTitle").textContent = title;
  $("rcResultBadge").textContent = badge;
  $("rcResultBadge").className = "rc-result-badge warning";
  const root = $("rcResultContent");
  root.replaceChildren();
  const empty = node("div", "rc-empty-result");
  empty.append(
    node("div", "rc-compass-mark", "✳"),
    node("strong", "", title),
    node("p", "", message)
  );
  root.appendChild(empty);
}

function addMetric(parent, value, label, note) {
  const metric = node("div", "rc-stat-card");
  metric.append(node("strong", "", value), node("span", "", label));
  if (note) metric.appendChild(node("small", "", note));
  parent.appendChild(metric);
}

function routeBriefText(route) {
  const lines = [
    "ECHO AIR GROUP | ROUTE BRIEF",
    "Generated: " + new Date().toLocaleString("en-GB"),
    "Route: " + routeCode(route).replace(/-/g, " -> "),
    "Legs: " + route.legs.length,
    "Estimated airborne time: " + duration(route.totalDurationMinutes)
  ];
  if (route.distanceAvailable && Number(route.totalDistanceNm) > 0) {
    lines.push("Total distance: " + number(route.totalDistanceNm) + " nautical miles");
  } else {
    lines.push("Total distance: not available for every leg");
  }
  lines.push("Historical flight records across route: " + number(route.historicalFlightCount));
  lines.push("");
  route.legs.forEach((leg, index) => {
    lines.push(
      "LEG " + String(index + 1).padStart(2, "0") + ": " + leg.departure + " -> " + leg.arrival,
      "  Average airborne time: " + duration(leg.durationMinutes),
      "  Historical distance: " + (Number(leg.distanceNm) > 0 ? number(leg.distanceNm) + " nm" : "not available"),
      "  Completed records: " + number(leg.flownCount),
      ""
    );
  });
  lines.push(
    "DATA BASIS",
    "Built from airport pairs present in completed Echo Air Group NewSky flight history.",
    "Times and distances are historical averages, not live estimates or an operational flight plan.",
    "This route brief does not include turnaround time, aircraft assignment, fuel planning or dispatch release."
  );
  return lines.join("\n");
}

function copyText(text) {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
    return navigator.clipboard.writeText(text);
  }
  return new Promise((resolve, reject) => {
    const field = node("textarea", "rc-copy-fallback");
    field.value = text;
    field.setAttribute("readonly", "readonly");
    document.body.appendChild(field);
    field.select();
    let copied = false;
    try { copied = document.execCommand("copy"); }
    catch (_) { copied = false; }
    field.remove();
    copied ? resolve() : reject(new Error("Clipboard access is unavailable in this browser."));
  });
}

function updateSaveButton(button) {
  if (!button || !currentRoute) return;
  const alreadySaved = savedRoutes.some(entry => routeCode(entry.route) === routeCode(currentRoute));
  button.textContent = alreadySaved ? "✓ Saved on this device" : "＋ Save route";
  button.disabled = alreadySaved;
}

function saveCurrentRoute(button) {
  if (!currentRoute) return;
  const code = routeCode(currentRoute);
  if (savedRoutes.some(entry => routeCode(entry.route) === code)) {
    feedback("This route is already in your saved route library.");
    return;
  }
  savedRoutes.unshift({
    route: currentRoute,
    candidateCount: currentCandidateCount,
    savedAt: new Date().toISOString()
  });
  savedRoutes = savedRoutes.slice(0, 20);
  if (!persistSavedRoutes()) {
    savedRoutes = savedRoutes.filter(entry => routeCode(entry.route) !== code);
    feedback("This browser could not save the route. Check its local storage settings.", true);
    return;
  }
  renderSavedRoutes();
  updateSaveButton(button);
  feedback("Route saved to this device. It will remain available in this browser.");
}

function renderTimeline(target, route) {
  target.replaceChildren();
  route.legs.forEach((leg, index) => {
    const item = node("article", "rc-timeline-leg");
    const header = node("div", "rc-timeline-header");
    header.append(
      node("span", "rc-leg-number", "LEG " + String(index + 1).padStart(2, "0")),
      node("span", "rc-timeline-time", duration(leg.durationMinutes))
    );
    const pair = node("div", "rc-timeline-pair");
    pair.append(
      node("strong", "", leg.departure),
      node("span", "", "→"),
      node("strong", "", leg.arrival)
    );
    const meta = node("div", "rc-timeline-meta");
    meta.append(
      node("span", "", Number(leg.distanceNm) > 0 ? number(leg.distanceNm) + " nm" : "Distance unavailable"),
      node("span", "", number(leg.flownCount) + " completed records")
    );
    item.append(header, pair, meta);
    target.appendChild(item);
  });
}

function renderRoute(route, candidateCount, options = {}) {
  if (!validRoute(route)) {
    emptyResult("The route data was incomplete.", "The route generator returned an unexpected route. Please generate another suggestion.", "DATA ERROR");
    return;
  }

  currentRoute = route;
  currentCandidateCount = Number(candidateCount || 0);
  $("rcResultTitle").textContent = "Your route is ready.";
  $("rcResultBadge").textContent = options.saved ? "SAVED ROUTE" : "ROUTE GENERATED";
  $("rcResultBadge").className = "rc-result-badge ready";

  const root = $("rcResultContent");
  root.replaceChildren();

  const brief = node("div", "rc-route-brief");
  const assignmentTop = node("div", "rc-assignment-top");
  assignmentTop.append(
    node("span", "rc-assignment-registration", route.legs.length + " " + (route.legs.length === 1 ? "LEG" : "LEGS")),
    node("span", "rc-assignment-registration", number(currentCandidateCount) + " matching combinations")
  );
  const title = node("div", "rc-assignment-title", routeCode(route).replace(/-/g, "  →  "));
  const subtitle = node("div", "rc-assignment-subtitle", "Historical Echo Air Group route network · completed NewSky flight records");

  const stats = node("div", "rc-stat-grid");
  addMetric(stats, duration(route.totalDurationMinutes), "Estimated airborne time", "Historical average");
  addMetric(stats, route.distanceAvailable && Number(route.totalDistanceNm) > 0 ? number(route.totalDistanceNm) + " nm" : "—", "Total distance", "Only shown when every leg has data");
  addMetric(stats, String(route.legs.length), "Route legs", "Continuous airport sequence");
  addMetric(stats, number(route.historicalFlightCount), "Historical records", "Across all route legs");

  const visual = node("div", "rc-route-visual-grid");
  const mapCard = node("section", "rc-map-card");
  const mapHeader = node("div", "rc-map-header");
  const mapHeading = node("div", "");
  mapHeading.append(node("span", "rc-eyebrow", "GEOGRAPHIC OVERVIEW"), node("strong", "", "Your route, on the map"));
  mapHeader.append(mapHeading, node("span", "rc-map-live-label", "ICAO COORDINATES"));
  const map = node("div", "rc-route-map");
  map.id = "rcRouteMap";
  map.appendChild(node("div", "rc-map-loading", "Loading real airport coordinates…"));
  const mapStatus = node("p", "rc-map-status");
  mapStatus.id = "rcMapStatus";
  mapStatus.textContent = "Retrieving airport positions from the Echo Air Group airport reference service.";
  mapCard.append(mapHeader, map, mapStatus);

  const sidebar = node("aside", "rc-route-sidebar");
  const sidebarHead = node("div", "rc-sidebar-head");
  sidebarHead.append(node("span", "rc-eyebrow", "FLIGHT BREAKDOWN"), node("strong", "", "Leg-by-leg detail"));
  const timeline = node("div", "rc-route-timeline");
  renderTimeline(timeline, route);
  const evidence = node("div", "rc-route-evidence");
  evidence.append(
    node("strong", "", "Historical route data"),
    node("p", "", "Each leg has been flown by an Echo Air Group pilot. Time and distance values are averages of imported completed flights.")
  );
  sidebar.append(sidebarHead, timeline, evidence);
  visual.append(mapCard, sidebar);

  const actions = node("div", "rc-brief-actions");
  const saveButton = node("button", "rc-action-button rc-action-primary", "＋ Save route");
  saveButton.type = "button";
  saveButton.addEventListener("click", () => saveCurrentRoute(saveButton));
  updateSaveButton(saveButton);

  const copyButton = node("button", "rc-action-button", "Copy route");
  copyButton.type = "button";
  copyButton.addEventListener("click", async () => {
    try {
      await copyText(routeBriefText(currentRoute));
      feedback("Route brief copied to your clipboard.");
    } catch (error) {
      feedback(error.message || "Could not copy the route brief.", true);
    }
  });

  const downloadButton = node("button", "rc-action-button", "Download route brief");
  downloadButton.type = "button";
  downloadButton.addEventListener("click", () => {
    try {
      const file = new Blob([routeBriefText(currentRoute)], { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(file);
      const link = node("a", "");
      link.href = url;
      link.download = "EAG-route-" + routeCode(currentRoute).replace(/-/g, "-") + ".txt";
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      feedback("Route brief downloaded.");
    } catch (_) {
      feedback("The route brief could not be downloaded in this browser.", true);
    }
  });

  actions.append(saveButton, copyButton, downloadButton);
  const note = node("p", "rc-route-disclaimer", "Route suggestions only. Historical airborne averages are not an OFP, dispatch release, live weather assessment or aircraft reservation.");
  brief.append(assignmentTop, title, subtitle, stats, visual, actions, note);
  root.appendChild(brief);

  const token = ++mapRequestToken;
  loadRouteMap(route, token);
}

function projectMapPoint(point) {
  const longitude = Math.max(-180, Math.min(180, Number(point.longitude)));
  const latitude = Math.max(-85, Math.min(85, Number(point.latitude)));
  return {
    x: MAP_PADDING + ((longitude + 180) / 360) * (MAP_WIDTH - MAP_PADDING * 2),
    y: MAP_PADDING + ((90 - latitude) / 180) * (MAP_HEIGHT - MAP_PADDING * 2)
  };
}

function routeViewBox(points) {
  if (!points.length) return "0 0 " + MAP_WIDTH + " " + MAP_HEIGHT;
  const xs = points.map(point => point.x);
  const ys = points.map(point => point.y);
  const minX = Math.min.apply(null, xs);
  const maxX = Math.max.apply(null, xs);
  const minY = Math.min.apply(null, ys);
  const maxY = Math.max.apply(null, ys);
  const spanX = Math.max(190, maxX - minX);
  const spanY = Math.max(110, maxY - minY);
  const aspect = MAP_WIDTH / MAP_HEIGHT;
  let width = Math.max(spanX * 1.65, spanY * 1.65 * aspect);
  let height = width / aspect;
  width = Math.min(MAP_WIDTH, width);
  height = Math.min(MAP_HEIGHT, height);
  let x = (minX + maxX) / 2 - width / 2;
  let y = (minY + maxY) / 2 - height / 2;
  x = Math.max(0, Math.min(MAP_WIDTH - width, x));
  y = Math.max(0, Math.min(MAP_HEIGHT - height, y));
  return [x, y, width, height].map(value => value.toFixed(1)).join(" ");
}

async function loadRouteMap(route, token) {
  const map = $("rcRouteMap");
  const status = $("rcMapStatus");
  if (!map || !status) return;
  const codes = Array.from(new Set([route.legs[0].departure].concat(route.legs.map(leg => leg.arrival))));
  try {
    const payload = await api("/platform/airport-coordinates?codes=" + encodeURIComponent(codes.join(",")));
    if (token !== mapRequestToken || !$("rcRouteMap")) return;
    const airports = payload.airports || {};
    const availableCodes = codes.filter(code => airports[code] &&
      Number.isFinite(Number(airports[code].latitude)) &&
      Number.isFinite(Number(airports[code].longitude)));
    const points = {};
    availableCodes.forEach(code => { points[code] = projectMapPoint(airports[code]); });

    if (availableCodes.length < 2) {
      map.replaceChildren(node("div", "rc-map-message", "Airport coordinates are not available for this route yet."));
      status.textContent = "The route itself is valid, but the airport reference service could not locate at least two stops.";
      return;
    }

    const svg = svgNode("svg", {
      viewBox: routeViewBox(availableCodes.map(code => points[code])),
      role: "img",
      "aria-label": "Geographic route map for " + routeCode(route).replace(/-/g, " to "),
      preserveAspectRatio: "xMidYMid meet",
      focusable: "false"
    });
    const title = svgNode("title", {});
    title.textContent = "Echo Air Group route " + routeCode(route);
    svg.appendChild(title);
    svg.appendChild(svgNode("rect", {
      x: 0, y: 0, width: MAP_WIDTH, height: MAP_HEIGHT, rx: 18,
      fill: "#101a15"
    }));

    const grid = svgNode("g", { fill: "none", stroke: "#28392c", "stroke-width": 1, opacity: 0.8 });
    for (let longitude = -150; longitude <= 150; longitude += 30) {
      const point = projectMapPoint({ longitude, latitude: 0 });
      grid.appendChild(svgNode("path", { d: "M " + point.x + " " + MAP_PADDING + " V " + (MAP_HEIGHT - MAP_PADDING) }));
    }
    for (let latitude = -60; latitude <= 60; latitude += 30) {
      const point = projectMapPoint({ longitude: 0, latitude: latitude });
      grid.appendChild(svgNode("path", { d: "M " + MAP_PADDING + " " + point.y + " H " + (MAP_WIDTH - MAP_PADDING) }));
    }
    svg.appendChild(grid);

    const land = svgNode("g", {
      fill: "#26382b", stroke: "#405542", "stroke-width": 1.3,
      "stroke-linejoin": "round", opacity: 0.96
    });
    WORLD_LAND.forEach(polygon => {
      const path = polygon.map((point, index) => {
        const projected = projectMapPoint({ longitude: point[0], latitude: point[1] });
        return (index ? "L " : "M ") + projected.x.toFixed(1) + " " + projected.y.toFixed(1);
      }).join(" ") + " Z";
      land.appendChild(svgNode("path", { d: path }));
    });
    svg.appendChild(land);

    const routeLayer = svgNode("g", { fill: "none", stroke: "#ace336", "stroke-linecap": "round" });
    route.legs.forEach((leg, index) => {
      const from = points[leg.departure];
      const to = points[leg.arrival];
      if (!from || !to) return;
      const deltaX = to.x - from.x;
      const distance = Math.sqrt(deltaX * deltaX + (to.y - from.y) * (to.y - from.y));
      const controlX = (from.x + to.x) / 2;
      const controlY = (from.y + to.y) / 2 - Math.min(88, Math.max(18, distance * 0.13));
      const path = svgNode("path", {
        d: "M " + from.x.toFixed(1) + " " + from.y.toFixed(1) +
          " Q " + controlX.toFixed(1) + " " + controlY.toFixed(1) +
          " " + to.x.toFixed(1) + " " + to.y.toFixed(1),
        stroke: "#ace336",
        "stroke-width": 4,
        opacity: 0.9,
        "stroke-dasharray": "9 7",
        class: "rc-map-route-line"
      });
      const tooltip = svgNode("title", {});
      tooltip.textContent = "Leg " + (index + 1) + ": " + leg.departure + " to " + leg.arrival;
      path.appendChild(tooltip);
      routeLayer.appendChild(path);
    });
    svg.appendChild(routeLayer);

    const markerLayer = svgNode("g", {});
    const routeStops = [route.legs[0].departure].concat(route.legs.map(leg => leg.arrival));
    const uniqueStops = Array.from(new Set(routeStops));
    uniqueStops.forEach((code, index) => {
      const point = points[code];
      if (!point) return;
      const isOrigin = index === 0;
      const isDestination = index === uniqueStops.length - 1;
      markerLayer.appendChild(svgNode("circle", {
        cx: point.x, cy: point.y, r: 12,
        fill: isOrigin ? "#ace336" : (isDestination ? "#f5f7f2" : "#c4ef62"),
        stroke: "#101a15", "stroke-width": 4
      }));
      markerLayer.appendChild(svgNode("circle", {
        cx: point.x, cy: point.y, r: 4, fill: "#101a15"
      }));
      const label = svgNode("text", {
        x: point.x, y: point.y - 20,
        fill: "#f5f7f2", "font-size": 17,
        "font-weight": 900, "text-anchor": "middle",
        "paint-order": "stroke", stroke: "#101a15", "stroke-width": 4,
        "stroke-linejoin": "round"
      });
      label.textContent = code;
      markerLayer.appendChild(label);
    });
    svg.appendChild(markerLayer);
    map.replaceChildren(svg);

    const missing = codes.filter(code => !points[code]);
    status.textContent = "Real ICAO airport coordinates · " + availableCodes.length + " of " + codes.length +
      " airports mapped" + (missing.length ? " · unavailable: " + missing.join(", ") : "") +
      (payload.source ? " · source: " + payload.source : "");
  } catch (error) {
    if (token !== mapRequestToken) return;
    map.replaceChildren(node("div", "rc-map-message", "The route is ready, but the airport map is temporarily unavailable."));
    status.textContent = error.message || "Airport coordinates could not be retrieved.";
  }
}

function renderSavedRoutes() {
  const target = $("rcSavedRoutes");
  const count = $("rcSavedCount");
  if (!target) return;
  if (count) count.textContent = String(savedRoutes.length);
  target.replaceChildren();

  if (!savedRoutes.length) {
    target.appendChild(node("div", "rc-library-empty", "Your saved routes will appear here. Save a generated route to keep it in this browser."));
    return;
  }

  savedRoutes.forEach(entry => {
    const card = node("article", "rc-saved-route");
    const details = node("div", "rc-saved-route-details");
    details.append(
      node("strong", "", routeCode(entry.route).replace(/-/g, "  →  ")),
      node("span", "", entry.route.legs.length + " " + (entry.route.legs.length === 1 ? "leg" : "legs") +
        " · " + duration(entry.route.totalDurationMinutes) +
        " · " + number(entry.route.historicalFlightCount) + " historical records")
    );
    const actions = node("div", "rc-saved-route-actions");
    const open = node("button", "rc-small-action", "Open");
    open.type = "button";
    open.addEventListener("click", () => {
      renderRoute(entry.route, entry.candidateCount || 0, { saved: true });
      feedback("Loaded " + routeCode(entry.route) + " from your saved route library.");
      const result = document.querySelector(".rc-result-panel");
      if (result && typeof result.scrollIntoView === "function") {
        result.scrollIntoView({ behavior: window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
      }
    });
    const remove = node("button", "rc-small-action danger", "Remove");
    remove.type = "button";
    remove.addEventListener("click", () => {
      savedRoutes = savedRoutes.filter(item => item !== entry);
      persistSavedRoutes();
      renderSavedRoutes();
      if (currentRoute && routeCode(currentRoute) === routeCode(entry.route)) {
        const saveButton = document.querySelector(".rc-action-primary");
        if (saveButton) updateSaveButton(saveButton);
      }
    });
    actions.append(open, remove);
    card.append(details, actions);
    target.appendChild(card);
  });
}

async function generate(event, initial = false) {
  if (event) event.preventDefault();
  const button = $("rcGenerateButton");
  if (button.disabled) return;
  button.disabled = true;
  button.querySelector("span").textContent = initial ? "Finding a route…" : "Generating route…";
  $("rcResultBadge").textContent = "SEARCHING";
  $("rcResultBadge").className = "rc-result-badge";
  feedback("");

  try {
    const exclusions = Array.from(new Set(generatedRouteCodes.concat(
      savedRoutes.map(entry => routeCode(entry.route))
    ))).slice(-20);
    const requestBody = {
      region: Number($("rcRegion").value) === 0 ? "europe" : "all",
      maxDurationMinutes: Math.round(Number($("rcDuration").value) * 60),
      legs: Number($("rcLegs").value),
      excludeRoutes: exclusions
    };
    const data = await api("/operations/route-centre/generate", {
      method: "POST",
      body: JSON.stringify(requestBody)
    });

    if (!data.route) {
      emptyResult("No matching route found.", data.message || "Try adjusting the route filters.");
      feedback(data.message || "No matching historical route found.");
      return;
    }

    const code = routeCode(data.route);
    generatedRouteCodes = [code].concat(generatedRouteCodes.filter(item => item !== code)).slice(0, 12);
    renderRoute(data.route, data.candidateCount);
    feedback("Generated from " + number(data.routePairCount) +
      " historical airport pairs. Flight times and distances are historical averages, not an OFP.");
  } catch (error) {
    emptyResult("The route generator could not complete.", error.message, "ERROR");
    feedback(error.message, true);
  } finally {
    button.disabled = false;
    button.querySelector("span").textContent = "Generate another route";
  }
}

async function refreshSource() {
  const button = $("rcRefreshData");
  if (button) {
    button.disabled = true;
    button.textContent = "Refreshing…";
  }
  try {
    const summary = await api("/operations/route-centre");
    renderSource(summary);
    feedback("Route network status refreshed.");
  } catch (error) {
    $("rcConnectionStatus").textContent = "Route data unavailable";
    $("rcSyncStatus").textContent = error.message;
    feedback(error.message, true);
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = "Refresh status";
    }
  }
}

function bindActions() {
  $("rcGeneratorForm").addEventListener("submit", generate);
  ["rcRegion", "rcDuration", "rcLegs"].forEach(id =>
    $(id).addEventListener("input", updateSliderLabels));
  $("rcRefreshData").addEventListener("click", refreshSource);
}

async function init() {
  updateSliderLabels();
  renderSavedRoutes();
  bindActions();

  try {
    const summary = await api("/operations/route-centre");
    renderSource(summary);
    await generate(null, true);
  } catch (error) {
    $("rcConnectionStatus").textContent = "Route data unavailable";
    $("rcSyncStatus").textContent = error.message;
    $("rcReadinessPanel").dataset.state = "blocked";
    $("rcReadinessBadge").textContent = "OFFLINE";
    $("rcReadinessTitle").textContent = "The route network could not be reached.";
    $("rcReadinessDetail").textContent = "Check the Echo Air Group backend connection and try again.";
    emptyResult("Unable to load route data.", error.message, "OFFLINE");
    feedback(error.message, true);
  }
}

init();
})();