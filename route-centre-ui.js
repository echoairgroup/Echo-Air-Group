(() => {
"use strict";

const API = (window.ECHO_API_URL || "https://echo-air-group-api.onrender.com/api").replace(/\/$/, "");
const STORAGE_KEY = "echo-air-group.route-centre.saved.v1";
const AIRCRAFT_FILTER_KEY = "echo-air-group.route-centre.only-available-aircraft.v1";
const $ = id => document.getElementById(id);


let currentRoute = null;
let currentCandidateCount = 0;
let savedRoutes = readSavedRoutes();
let generatedRouteCodes = [];
let mapRequestToken = 0;
let automaticSyncRetryTimer = null;

const node = (tag, className, value) => {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (value !== undefined && value !== null) element.textContent = String(value);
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

function renderAircraftTypes(types) {
  const select = $("rcAircraftType");
  if (!select) return;
  const previous = select.value;
  select.replaceChildren(new Option("Any aircraft type", ""));
  const values = Array.isArray(types) ? types.filter(item =>
    item && typeof item.name === "string" && /^[A-Z0-9]{2,4}$/.test(String(item.icaoType || ""))
  ) : [];
  values.forEach(item => select.add(new Option(item.name + " · " + item.icaoType, item.icaoType)));
  select.value = values.some(item => item.icaoType === previous) ? previous : "";
}

function renderSource(data) {
  renderAircraftTypes(data.aircraftTypes);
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

function emptyResult(title, message, badge = "NO MATCH", action = null) {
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
  if (action && action.href && action.label) {
    const link = node("a", "rc-empty-help-link", action.label);
    link.href = action.href;
    empty.appendChild(link);
  }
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
  if (route.assignedAircraft) {
    const aircraft = route.assignedAircraft;
    const lastSeenAt = new Date(aircraft.lastFlightArrivalAt || aircraft.verifiedAt || 0);
    const automatic = Boolean(aircraft.lastFlightArrivalAt);
    lines.push(
      "Aircraft at departure: " + aircraft.registration + " · " + aircraft.aircraftType,
      "Last known station: " + aircraft.currentAirport,
      (automatic ? "Estimated arrival based on NewSky flight data: " : "Previously checked station: ") +
        (Number.isNaN(lastSeenAt.getTime()) ? "time unavailable" : lastSeenAt.toLocaleString("en-GB")),
      automatic
        ? "Position source: Automatically inferred from completed NewSky flight history; not live parked-aircraft telemetry."
        : "Position source: Previously Operations-verified station; not live NewSky telemetry."
    );
  }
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
    "This route suggestion excludes turnaround time and is not a formal aircraft or pilot assignment, fuel plan or dispatch release."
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
    const dispatch = node("button", "rc-small-action rc-simbrief-leg-button", "Create OFP in SimBrief");
    dispatch.type = "button";
    dispatch.addEventListener("click", () => openSimBrief(leg, index));
    item.append(header, pair, meta, dispatch);
    target.appendChild(item);
  });
}

function simBriefCodeFromPreference(value) {
  const compact = String(value || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  const aliases = [
    [/A320NEO|A20N/, "A20N"], [/A321NEO|A21N/, "A21N"],
    [/A320/, "A320"], [/A321/, "A321"], [/A319/, "A319"],
    [/737MAX8|B38M/, "B38M"], [/737800|B738/, "B738"], [/737700|B737/, "B737"],
    [/777300ER|B77W/, "B77W"], [/777200|B772/, "B772"],
    [/7879|B789/, "B789"], [/7878|B788/, "B788"],
    [/A330900|A339/, "A339"], [/A350900|A359/, "A359"]
  ];
  for (const [pattern, code] of aliases) if (pattern.test(compact)) return code;
  return /^[A-Z0-9]{2,4}$/.test(compact) ? compact : "";
}

function selectedSimBriefAircraft() {
  const selected = $("rcSimbriefAircraft").value;
  const raw = selected === "CUSTOM" ? $("rcSimbriefCustomType").value : selected;
  const aircraftType = String(raw || "").trim().toUpperCase();
  if (!/^[A-Z0-9]{2,4}$/.test(aircraftType)) {
    $("rcSimbriefAircraft").focus();
    feedback("Select an aircraft or enter a valid 2–4 character ICAO aircraft type.", true);
    return null;
  }
  return aircraftType;
}

function openSimBrief(leg, index) {
  const aircraftType = selectedSimBriefAircraft();
  if (!aircraftType) return;

  const flightNumber = String($("rcSimbriefFlightNumber").value || "").trim();
  if (flightNumber && !/^[0-9]{1,4}$/.test(flightNumber)) {
    $("rcSimbriefFlightNumber").focus();
    feedback("Flight number must contain 1–4 digits, or be left empty.", true);
    return;
  }

  const params = new URLSearchParams({
    airline: "ECV",
    type: aircraftType,
    orig: leg.departure,
    dest: leg.arrival,
    navlog: "1",
    stepclimbs: "1",
    notams: "1",
    maps: "detail",
    planformat: "LIDO",
    units: "KGS"
  });
  if (flightNumber) params.set("fltnum", flightNumber);

  const destination = "https://dispatch.simbrief.com/options/custom?" + params.toString();
  const link = node("a", "rc-simbrief-hidden-link");
  link.href = destination;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.setAttribute("aria-label", "Open SimBrief Dispatch for " + leg.departure + " to " + leg.arrival);
  document.body.appendChild(link);
  link.click();
  link.remove();

  feedback("Opening SimBrief Dispatch for leg " + (index + 1) + ": " +
    leg.departure + " → " + leg.arrival + ". Review the aircraft and flight details there before generating the OFP.");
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
  const subtitle = node("div", "rc-assignment-subtitle", route.assignedAircraft
    ? "Historical Echo Air Group route network · aircraft matched automatically from NewSky history"
    : "Historical Echo Air Group route network · completed NewSky flight records");

  let aircraftPanel = null;
  if (route.assignedAircraft) {
    const aircraft = route.assignedAircraft;
    aircraftPanel = node("section", "rc-matched-aircraft");
    const aircraftCopy = node("div", "rc-matched-aircraft-copy");
    aircraftCopy.append(
      node("span", "rc-eyebrow", "LAST KNOWN STATION · " + aircraft.currentAirport),
      node("strong", "", aircraft.registration),
      node("span", "", aircraft.aircraftType)
    );
    const lastSeenAt = new Date(aircraft.lastFlightArrivalAt || aircraft.verifiedAt || 0);
    const automatic = Boolean(aircraft.lastFlightArrivalAt);
    const lastSeenText = Number.isNaN(lastSeenAt.getTime())
      ? "Timestamp unavailable"
      : (automatic ? "Estimated NewSky arrival " : "Previously checked ") +
        lastSeenAt.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
    aircraftPanel.append(
      aircraftCopy,
      node("p", "rc-matched-aircraft-note", lastSeenText + (automatic
        ? " · Automatically inferred from completed NewSky flight history; not live parked-aircraft telemetry."
        : " · Previously Operations-verified; not live NewSky telemetry."))
    );
  }

  const stats = node("div", "rc-stat-grid");
  addMetric(stats, duration(route.totalDurationMinutes), "Estimated airborne time", "Historical average");
  addMetric(stats, route.distanceAvailable && Number(route.totalDistanceNm) > 0 ? number(route.totalDistanceNm) + " nm" : "—", "Total distance", "Only shown when every leg has data");
  addMetric(stats, String(route.legs.length), "Route legs", "Continuous airport sequence");
  addMetric(stats, number(route.historicalFlightCount), "Historical records", "Across all route legs");

  const dispatchPanel = node("section", "rc-simbrief-panel");
  const dispatchCopy = node("div", "rc-simbrief-copy");
  dispatchCopy.append(
    node("span", "rc-eyebrow", "ECHO AIR GROUP · SIMBRIEF DISPATCH"),
    node("strong", "", "Prepare your OFP")
  );
  const dispatchDescription = node("p", "", "Choose the aircraft for this journey. Each route leg opens separately in SimBrief Dispatch with its origin and destination prefilled. Sign in to SimBrief there, review the details and generate your OFP.");
  dispatchCopy.appendChild(dispatchDescription);

  const dispatchFields = node("div", "rc-simbrief-fields");
  const aircraftLabel = node("label", "", "Aircraft type");
  aircraftLabel.htmlFor = "rcSimbriefAircraft";
  const aircraftSelect = node("select", "");
  aircraftSelect.id = "rcSimbriefAircraft";
  aircraftSelect.append(
    new Option("Select an aircraft", ""),
    new Option("Airbus A321neo · A21N", "A21N"),
    new Option("Airbus A320 · A320", "A320"),
    new Option("Airbus A319 · A319", "A319"),
    new Option("Boeing 737-700 · B737", "B737"),
    new Option("Boeing 737-800 · B738", "B738"),
    new Option("Boeing 737 MAX 8 · B38M", "B38M"),
    new Option("Boeing 787-8 · B788", "B788"),
    new Option("Airbus A320neo · A20N", "A20N"),
    new Option("Boeing 777-300ER · B77W", "B77W"),
    new Option("Airbus A380-800 · A388", "A388"),
    new Option("Boeing 777-200 · B772", "B772"),
    new Option("Boeing 777-200LR · B77L", "B77L"),
    new Option("Airbus A350-900 · A359", "A359"),
    new Option("Other aircraft (enter ICAO code)", "CUSTOM")
  );
  if (route.assignedAircraft && route.assignedAircraft.aircraftTypeCode) {
    aircraftSelect.value = route.assignedAircraft.aircraftTypeCode;
  }

  const customTypeLabel = node("label", "", "Custom ICAO aircraft code");
  customTypeLabel.htmlFor = "rcSimbriefCustomType";
  customTypeLabel.hidden = true;
  const customType = node("input", "");
  customType.id = "rcSimbriefCustomType";
  customType.type = "text";
  customType.maxLength = 4;
  customType.minLength = 2;
  customType.pattern = "[A-Za-z0-9]{2,4}";
  customType.placeholder = "e.g. A339";
  customType.autocomplete = "off";
  customType.hidden = true;
  const flightNumberLabel = node("label", "", "Flight number (optional)");
  flightNumberLabel.htmlFor = "rcSimbriefFlightNumber";
  const flightNumber = node("input", "");
  flightNumber.id = "rcSimbriefFlightNumber";
  flightNumber.type = "text";
  flightNumber.inputMode = "numeric";
  flightNumber.maxLength = 4;
  flightNumber.pattern = "[0-9]{1,4}";
  flightNumber.placeholder = "e.g. 123";
  flightNumber.autocomplete = "off";

  aircraftLabel.appendChild(aircraftSelect);
  customTypeLabel.appendChild(customType);
  flightNumberLabel.appendChild(flightNumber);
  dispatchFields.append(aircraftLabel, customTypeLabel, flightNumberLabel);
  aircraftSelect.addEventListener("change", () => {
    customType.hidden = aircraftSelect.value !== "CUSTOM";
    customTypeLabel.hidden = customType.hidden;
    if (customType.hidden) customType.value = "";
  });
  const preferredType = simBriefCodeFromPreference($("rcAircraftType") && $("rcAircraftType").value);
  if (preferredType) {
    if (Array.from(aircraftSelect.options).some(option => option.value === preferredType)) {
      aircraftSelect.value = preferredType;
    } else {
      aircraftSelect.value = "CUSTOM";
      customType.value = preferredType;
      customType.hidden = false;
      customTypeLabel.hidden = false;
    }
  }
  dispatchPanel.append(dispatchCopy, dispatchFields);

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
  brief.append(assignmentTop, title, subtitle);
  if (aircraftPanel) brief.appendChild(aircraftPanel);
  brief.append(stats, dispatchPanel, visual, actions, note);
  root.appendChild(brief);

  const token = ++mapRequestToken;
  loadRouteMap(route, token);
}

async function loadRouteMap(route, token) {
  const mapElement = $("rcRouteMap");
  const status = $("rcMapStatus");
  if (!mapElement || !status) return;

  if (!window.L || typeof window.L.map !== "function") {
    mapElement.replaceChildren(node("div", "rc-map-message", "The interactive map library could not be loaded. Please refresh the page."));
    status.textContent = "Leaflet is unavailable. The route itself is still available below.";
    return;
  }

  const codes = Array.from(new Set([route.legs[0].departure].concat(route.legs.map(leg => leg.arrival))));
  try {
    const payload = await api("/platform/airport-coordinates?codes=" + encodeURIComponent(codes.join(",")));
    if (token !== mapRequestToken || !$("rcRouteMap")) return;
    const airports = payload.airports || {};
    const availableCodes = codes.filter(code => airports[code] &&
      Number.isFinite(Number(airports[code].latitude)) &&
      Number.isFinite(Number(airports[code].longitude)));

    if (availableCodes.length < 2) {
      mapElement.replaceChildren(node("div", "rc-map-message", "Airport coordinates are not available for at least two stops on this route."));
      status.textContent = "The route is valid, but the airport reference service returned too few coordinate matches.";
      return;
    }

    mapElement.replaceChildren();
    mapElement.setAttribute("role", "region");
    mapElement.setAttribute("aria-label", "Interactive OpenStreetMap view of route " + routeCode(route));
    const map = window.L.map(mapElement, {
      scrollWheelZoom: false,
      zoomControl: true,
      preferCanvas: true
    });
    const tileLayer = window.L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      minZoom: 2,
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a>'
    });
    tileLayer.on("tileerror", () => {
      if (token === mapRequestToken) {
        status.textContent = "Some map tiles could not be loaded. Check your connection; airport and route data remain available.";
      }
    });
    tileLayer.addTo(map);
    window.L.control.scale({ imperial: true, metric: true, position: "bottomleft" }).addTo(map);

    const points = {};
    availableCodes.forEach(code => {
      points[code] = [Number(airports[code].latitude), Number(airports[code].longitude)];
    });

    route.legs.forEach((leg, index) => {
      const from = points[leg.departure];
      const to = points[leg.arrival];
      if (!from || !to) return;
      const line = window.L.polyline([from, to], {
        color: "#78a923",
        weight: 4,
        opacity: 0.9,
        lineCap: "round",
        lineJoin: "round"
      }).addTo(map);
      line.bindTooltip("LEG " + String(index + 1).padStart(2, "0") + " · " +
        leg.departure + " → " + leg.arrival);
    });

    const stopCodes = [route.legs[0].departure].concat(route.legs.map(leg => leg.arrival));
    const uniqueStops = Array.from(new Set(stopCodes));
    uniqueStops.forEach((code, index) => {
      const point = points[code];
      if (!point) return;
      const kind = index === 0 ? "origin" : (index === uniqueStops.length - 1 ? "destination" : "stop");
      const marker = window.L.marker(point, {
        icon: window.L.divIcon({
          className: "rc-leaflet-marker-shell",
          html: '<span class="rc-leaflet-marker rc-leaflet-marker-' + kind + '">' + (index + 1) + '</span>',
          iconSize: [30, 30],
          iconAnchor: [15, 15]
        }),
        title: code,
        alt: "Airport " + code
      }).addTo(map);
      marker.bindPopup("<strong>" + code + "</strong><br>" +
        (kind === "origin" ? "Route origin" : (kind === "destination" ? "Final destination" : "Route stop")));
      marker.bindTooltip(code, { direction: "top", offset: [0, -12], opacity: 0.95 });
    });

    const bounds = window.L.latLngBounds(availableCodes.map(code => points[code]));
    map.fitBounds(bounds, { padding: [34, 34], maxZoom: 7 });
    window.requestAnimationFrame(() => map.invalidateSize());
    window.setTimeout(() => {
      if (token === mapRequestToken) map.invalidateSize();
    }, 120);

    const missing = codes.filter(code => !points[code]);
    status.textContent = "Interactive street and geographic map · " + availableCodes.length + " of " + codes.length +
      " airports mapped" + (missing.length ? " · unavailable: " + missing.join(", ") : "") +
      " · © OpenStreetMap contributors";
  } catch (error) {
    if (token !== mapRequestToken) return;
    mapElement.replaceChildren(node("div", "rc-map-message", "The route is ready, but airport coordinates could not be retrieved."));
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

async function generate(event, initial = false, automaticSyncRetryAttempt = 0) {
  if (event) {
    event.preventDefault();
    if (automaticSyncRetryTimer) {
      window.clearTimeout(automaticSyncRetryTimer);
      automaticSyncRetryTimer = null;
    }
    automaticSyncRetryAttempt = 0;
  }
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
      aircraftType: $("rcAircraftType").value || "",
      onlyWithAvailableAircraft: $("rcOnlyWithAvailableAircraft").checked,
      excludeRoutes: exclusions
    };
    const data = await api("/operations/route-centre/generate", {
      method: "POST",
      body: JSON.stringify(requestBody)
    });

    if (!data.route) {
      if (data.needsAutomaticSync && automaticSyncRetryAttempt < 2) {
        const nextAttempt = automaticSyncRetryAttempt + 1;
        emptyResult(
          "Updating NewSky aircraft data…",
          "The latest NewSky sync is being refreshed by the backend. Route Centre will retry automatically in about 20 seconds.",
          "SYNCING"
        );
        feedback("NewSky data is refreshing. The route generator will retry automatically.");
        if (automaticSyncRetryTimer) window.clearTimeout(automaticSyncRetryTimer);
        automaticSyncRetryTimer = window.setTimeout(() => {
          automaticSyncRetryTimer = null;
          void generate(null, false, nextAttempt);
        }, 20000);
        return;
      }

      const aircraftAction = data.needsAutomaticSync || data.needsRecentAircraft
        ? {
            href: data.newSkyLiveMapUrl || "https://newsky.app/map/ecv",
            label: "Open NewSky Live Map"
          }
        : null;
      emptyResult("No matching route found.", data.message || "Try adjusting the route filters.", "NO MATCH", aircraftAction);
      feedback(data.message || "No matching historical route found.");
      return;
    }

    const code = routeCode(data.route);
    generatedRouteCodes = [code].concat(generatedRouteCodes.filter(item => item !== code)).slice(0, 12);
    renderRoute(data.route, data.candidateCount);
    feedback("Generated from " + number(data.routePairCount) +
      " historical airport pairs." +
      (data.route.assignedAircraft
        ? " Starting aircraft: " + data.route.assignedAircraft.registration + " · " + data.route.assignedAircraft.aircraftType + " at its last known station " + data.route.assignedAircraft.currentAirport + "."
        : (requestBody.aircraftType ? " SimBrief aircraft preference: " + requestBody.aircraftType + "." : "")) +
      " Flight times and distances are historical averages, not an OFP.");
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
  const aircraftFilter = $("rcOnlyWithAvailableAircraft");
  if (aircraftFilter) {
    try {
      aircraftFilter.checked = window.localStorage.getItem(AIRCRAFT_FILTER_KEY) === "true";
    } catch (_) {}
    aircraftFilter.addEventListener("change", () => {
      try { window.localStorage.setItem(AIRCRAFT_FILTER_KEY, String(aircraftFilter.checked)); }
      catch (_) {}
    });
  }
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