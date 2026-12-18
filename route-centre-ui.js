(() => {
"use strict";

const API = (window.ECHO_API_URL || "https://echo-air-group-api.onrender.com/api").replace(/\/$/, "");
const STORAGE_KEY = "echo-air-group.route-centre.saved.v1";
const $ = id => document.getElementById(id);
const number = value => Number(value || 0).toLocaleString("en-GB");
const duration = minutes => {
  const value = Math.max(0, Math.round(Number(minutes) || 0));
  const hours = Math.floor(value / 60);
  const mins = value % 60;
  return hours ? hours + "h" + (mins ? " " + mins + "m" : "") : mins + " min";
};
const node = (tag, className, value) => {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (value !== undefined && value !== null) element.textContent = String(value);
  return element;
};
const escapeHTML = value => String(value == null ? "" : value).replace(/[&<>"']/g, char => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[char]));

let aircraftRegister = [];
let aircraftTypes = [];
let currentRoute = null;
let currentCandidateCount = 0;
let savedRoutes = readSavedRoutes();
let routeCollections = [];
let routeLibraryLoaded = false;
let generatedRouteCodes = [];
let fleetMap = null;
let fleetMapRequestToken = 0;
let routeMap = null;
let mapRequestToken = 0;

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
  } catch (_) { return []; }
}
function persistSavedRoutes() {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(savedRoutes));
    return true;
  } catch (_) { return false; }
}
async function api(path, options = {}) {
  const headers = { Accept: "application/json", ...(options.headers || {}) };
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(API + path, { ...options, headers, cache: "no-store" });
  const raw = await response.text();
  let data = {};
  try { data = raw ? JSON.parse(raw) : {}; }
  catch (_) { data = { error: raw || "Unexpected server response." }; }
  if (!response.ok) {
    const error = new Error(data.error || "Request failed (" + response.status + ").");
    error.status = response.status;
    throw error;
  }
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
function formatDate(value) {
  if (!value) return "Date not recorded";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Date not recorded"
    : date.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
}
function ageLabel(minutes) {
  if (minutes === null || minutes === undefined || !Number.isFinite(Number(minutes))) return "Age unknown";
  const value = Math.max(0, Number(minutes));
  if (value < 60) return Math.round(value) + " min ago";
  if (value < 1440) return Math.floor(value / 60) + " h ago";
  const days = value / 1440;
  if (days < 30) return Math.floor(days) + " d ago";
  if (days < 365) return Math.floor(days / 30) + " mo ago";
  return (days / 365).toFixed(1) + " y ago";
}
function aircraftStatusLabel(aircraft) {
  const status = String(aircraft.status || aircraft.positionStatus || "").toLowerCase();
  if (status === "maintenance") return "Maintenance";
  if (status === "unavailable") return "Unavailable";
  if (status === "reserved") return "Reserved";
  if (status === "available") {
    const currentVerification = aircraft.positionFresh === true &&
      (aircraft.positionSource === "operations_verified" || aircraft.locationSource === "operations_verified");
    return currentVerification ? "Operations available" : "Last known";
  }
  if (aircraft.currentAirport) return "Last known";
  return "No station";
}
function positionSourceLabel(aircraft) {
  if (!aircraft.currentAirport) return "No airport position recorded";
  if (aircraft.positionSource === "operations_verified" || aircraft.locationSource === "operations_verified") {
    return "Operations-verified station";
  }
  return "Last known station · last completed NewSky arrival";
}
function renderSource(data) {
  const routePairCount = Number(data.routePairCount || 0);
  const importedFlights = Number(data.importedFlights || 0);
  const airportCount = Number(data.airportCount || 0);
  const sync = data.sync || {};
  const last = sync.last_completed_at ? new Date(sync.last_completed_at) : null;
  const validLast = last && !Number.isNaN(last.getTime());
  const lastText = validLast
    ? last.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })
    : "not reported";
  const syncAge = validLast ? Date.now() - last.getTime() : Number.POSITIVE_INFINITY;
  const syncState = String(sync.status || "unknown").toLowerCase();
  let health = { label: "NewSky sync unavailable", state: "overdue",
    detail: "No successful import has been recorded yet." };

  if (syncState === "running") {
    health = { label: "NewSky import running", state: "updating",
      detail: "An import is currently running. The register continues to show the last completed database data." };
  } else if (syncState === "failed" || sync.last_error) {
    health = { label: "NewSky sync failed", state: "failed",
      detail: "The last import attempt reported an error. Previously imported aircraft and route data remain visible." };
  } else if (validLast && syncAge >= 0 && syncAge <= 45 * 60 * 1000) {
    health = { label: "NewSky data current", state: "ready",
      detail: "The last successful import completed recently." };
  } else if (validLast && syncAge > 45 * 60 * 1000 && syncAge <= 36 * 60 * 60 * 1000) {
    health = { label: "NewSky sync delayed", state: "delayed",
      detail: "The latest successful import is older than the normal 45-minute update window. Stored data is still available." };
  } else if (validLast && syncAge > 36 * 60 * 60 * 1000) {
    health = { label: "NewSky sync overdue", state: "overdue",
      detail: "The latest successful import is more than 36 hours old. Aircraft stations may have changed since then." };
  }

  $("rcConnectionStatus").textContent = routePairCount > 0 ? health.label : "No imported route history";
  $("rcConnectionStatus").dataset.state = health.state;
  $("rcAircraftCount").textContent = number(aircraftRegister.length || data.aircraftCount || 0);
  $("rcScheduleCount").textContent = number(importedFlights);
  $("rcAirportCount").textContent = number(airportCount);
  $("rcSyncStatus").textContent = health.detail + " Last successful sync: " + lastText +
    (data.newSkySyncConfigured ? ". Automatic import is configured." : ". The page is showing previously imported records.");
}
function renderAircraftTypes() {
  const routeSelect = $("rcAircraftType");
  const fleetSelect = $("rcFleetTypeFilter");
  if (routeSelect) {
    const previous = routeSelect.value;
    routeSelect.replaceChildren(new Option("Any aircraft with a recorded station", ""));
    const usable = new Set(aircraftRegister.filter(item =>
      item.routeEligible && item.currentAirport && item.aircraftTypeCode
    ).map(item => item.aircraftTypeCode));
    aircraftTypes.filter(item => usable.has(item.icaoType)).forEach(item =>
      routeSelect.add(new Option(item.name + " · " + item.icaoType, item.icaoType)));
    routeSelect.value = usable.has(previous) ? previous : "";
  }
  if (fleetSelect) {
    const previous = fleetSelect.value;
    fleetSelect.replaceChildren(new Option("All aircraft types", ""));
    aircraftTypes.forEach(item => fleetSelect.add(new Option(item.name + " · " + item.icaoType, item.icaoType)));
    fleetSelect.value = aircraftTypes.some(item => item.icaoType === previous) ? previous : "";
  }
}
function renderFleetSummary(data) {
  const located = aircraftRegister.filter(item => item.currentAirport);
  const recent = located.filter(item => item.positionFreshness === "recent");
  const older = located.filter(item => ["stale", "very-stale", "aging"].includes(item.positionFreshness));
  $("rcFleetAircraftCount").textContent = number(data.aircraftCount ?? aircraftRegister.length);
  $("rcFleetLocatedCount").textContent = number(data.locatedAircraftCount ?? located.length);
  $("rcFleetRecentCount").textContent = number(data.recentPositionCount ?? recent.length);
  $("rcFleetOlderCount").textContent = number(data.olderPositionCount ?? older.length);
  const sync = data.sync && data.sync.last_completed_at ? formatDate(data.sync.last_completed_at) : "not reported";
  $("rcFleetUpdated").textContent = "Database snapshot · " + sync + " · " +
    number(aircraftRegister.length) + " registrations retained, including older and unknown locations.";
}
function renderFleetList() {
  const target = $("rcFleetList");
  const count = $("rcFleetResultCount");
  if (!target) return;
  const query = String($("rcFleetSearch").value || "").trim().toLowerCase();
  const type = $("rcFleetTypeFilter").value;
  const visible = aircraftRegister.filter(item => {
    if (type && item.aircraftTypeCode !== type) return false;
    if (!query) return true;
    const search = [
      item.registration, item.name, item.aircraftType, item.aircraftTypeCode,
      item.currentAirport, aircraftStatusLabel(item), positionSourceLabel(item)
    ].join(" ").toLowerCase();
    return search.includes(query);
  });
  count.textContent = number(visible.length) + " of " + number(aircraftRegister.length);
  target.replaceChildren();
  if (!visible.length) {
    target.appendChild(node("div", "rc-register-empty",
      aircraftRegister.length ? "No aircraft match this search." : "No aircraft registrations have been imported yet."));
    return;
  }
  visible.forEach(aircraft => {
    const row = node("article", "rc-aircraft-row");
    const main = node("div", "rc-aircraft-main");
    const regline = node("div", "rc-aircraft-regline");
    regline.append(
      node("strong", "", aircraft.registration),
      node("span", "rc-aircraft-type", aircraft.aircraftType || aircraft.aircraftTypeCode || "Type not recorded")
    );
    const location = node("div", "rc-aircraft-location");
    location.append(
      node("span", "pin", "⌖"),
      node("span", "", aircraft.currentAirport || "No recorded airport")
    );
    const meta = node("div", "rc-aircraft-meta");
    meta.textContent = aircraft.currentAirport
      ? positionSourceLabel(aircraft) + " · " + ageLabel(aircraft.positionAgeMinutes) +
        (aircraft.lastFlightArrivalAt ? " · " + formatDate(aircraft.lastFlightArrivalAt) : "")
      : "No valid completed arrival or Operations station found in the imported records.";
    main.append(regline, location, meta);
    const side = node("div", "rc-aircraft-side");
    const status = node("span", "rc-state-pill " + String(aircraft.status || "last-known").toLowerCase(), aircraftStatusLabel(aircraft));
    const age = node("span", "rc-age-pill " + String(aircraft.positionFreshness || "unknown"),
      aircraft.currentAirport ? ageLabel(aircraft.positionAgeMinutes) : "No position");
    side.append(status, age);
    row.append(main, side);
    target.appendChild(row);
  });
}
async function loadFleetMap() {
  const token = ++fleetMapRequestToken;
  const mapElement = $("rcFleetMap");
  const status = $("rcFleetMapStatus");
  if (!mapElement || !status) return;
  if (!window.L || typeof window.L.map !== "function") {
    mapElement.replaceChildren(node("div", "rc-map-placeholder", "The map library did not load. The complete aircraft register is still available beside this panel."));
    status.textContent = "Leaflet is unavailable. Use the NewSky live map for current airborne traffic.";
    return;
  }
  if (fleetMap) {
    fleetMap.remove();
    fleetMap = null;
  }
  const located = aircraftRegister.filter(item => item.currentAirport);
  if (!located.length) {
    mapElement.replaceChildren(node("div", "rc-map-placeholder", "No recorded aircraft stations are available yet."));
    status.textContent = "Aircraft registrations remain visible in the register even when no valid airport is recorded.";
    return;
  }
  const codes = Array.from(new Set(located.map(item => item.currentAirport)));
  try {
    const payload = await api("/platform/airport-coordinates?codes=" + encodeURIComponent(codes.join(",")));
    if (token !== fleetMapRequestToken) return;
    const airports = payload.airports || {};
    const mapped = codes.filter(code => airports[code] &&
      Number.isFinite(Number(airports[code].latitude)) &&
      Number.isFinite(Number(airports[code].longitude)));
    mapElement.replaceChildren();
    fleetMap = window.L.map(mapElement, { scrollWheelZoom: false, zoomControl: true, preferCanvas: true });
    window.L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      minZoom: 2, maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a>'
    }).addTo(fleetMap);
    window.L.control.scale({ imperial: true, metric: true, position: "bottomleft" }).addTo(fleetMap);
    const bounds = [];
    mapped.forEach(code => {
      const airport = airports[code];
      const position = [Number(airport.latitude), Number(airport.longitude)];
      bounds.push(position);
      const atAirport = located.filter(item => item.currentAirport === code);
      const rows = atAirport.slice(0, 25).map(item =>
        '<div style="margin-top:5px"><strong>' + escapeHTML(item.registration) + '</strong> · ' +
        escapeHTML(item.aircraftType || item.aircraftTypeCode || "Type unknown") + '<br><small>' +
        escapeHTML(ageLabel(item.positionAgeMinutes)) + ' · ' + escapeHTML(positionSourceLabel(item)) + '</small></div>'
      ).join("");
      const popup = '<div><strong>' + escapeHTML(code) + '</strong><br>' +
        escapeHTML(atAirport.length + (atAirport.length === 1 ? " aircraft" : " aircraft")) +
        rows + (atAirport.length > 25 ? '<p>More aircraft in the register.</p>' : '') + '</div>';
      const icon = window.L.divIcon({
        className: "rc-leaflet-marker-shell",
        html: '<span class="rc-airport-count-marker">' + atAirport.length + '</span>',
        iconSize: [31, 31], iconAnchor: [15, 15]
      });
      window.L.marker(position, { icon, title: code, alt: code + " last-known aircraft station" })
        .addTo(fleetMap).bindPopup(popup).bindTooltip(code + " · " + atAirport.length + " aircraft");
    });
    if (bounds.length) fleetMap.fitBounds(bounds, { padding: [30, 30], maxZoom: 6 });
    else fleetMap.setView([25, 0], 2);
    window.requestAnimationFrame(() => fleetMap && fleetMap.invalidateSize());
    window.setTimeout(() => fleetMap && fleetMap.invalidateSize(), 100);
    const missing = codes.filter(code => !mapped.includes(code));
    status.textContent = mapped.length + " of " + codes.length + " recorded airports mapped · " +
      located.length + " aircraft with a known station · position markers show last recorded airports, not live GPS." +
      (missing.length ? " Missing coordinates: " + missing.join(", ") : "");
  } catch (error) {
    if (token !== fleetMapRequestToken) return;
    mapElement.replaceChildren(node("div", "rc-map-placeholder", "Aircraft positions are loaded, but airport coordinates could not be retrieved."));
    status.textContent = error.message || "Airport coordinate service unavailable.";
  }
}
function emptyResult(title, message, badge = "NO MATCH", action = true) {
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
  if (action) {
    const link = node("a", "rc-empty-help-link", "Open NewSky live map ↗");
    link.href = "https://newsky.app/map/ecv";
    link.target = "_blank";
    link.rel = "noopener noreferrer";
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
  const plane = route.assignedAircraft || {};
  const lines = [
    "ECHO AIR GROUP | ROUTE BRIEF",
    "Generated: " + new Date().toLocaleString("en-GB"),
    "Route: " + routeCode(route).replace(/-/g, " -> "),
    "Aircraft: " + (plane.registration || "not assigned") + " · " + (plane.aircraftType || route.aircraftType || "type unavailable"),
    "Departure station: " + (plane.currentAirport || "not recorded"),
    "Position source: " + positionSourceLabel(plane),
    "Position last recorded: " + formatDate(plane.positionAt || plane.lastFlightArrivalAt || plane.verifiedAt),
    "Position age: " + ageLabel(plane.positionAgeMinutes),
    "Legs: " + route.legs.length,
    "Estimated airborne time: " + duration(route.totalDurationMinutes),
    "Total distance: " + (route.distanceAvailable && Number(route.totalDistanceNm) > 0
      ? number(route.totalDistanceNm) + " nautical miles" : "not available for every leg"),
    "Historical flight records across route: " + number(route.historicalFlightCount),
    ""
  ];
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
    "Route starts at the last recorded station of a matching aircraft registration.",
    "Airport position comes from the newest usable Operations verification or completed NewSky arrival.",
    "Historical airborne averages are not live tracking, an OFP, dispatch release or aircraft reservation.",
    "Verify the aircraft's actual current station and availability before departure."
  );
  return lines.join("\n");
}
function copyText(value) {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") return navigator.clipboard.writeText(value);
  return new Promise((resolve, reject) => {
    const field = node("textarea", "rc-copy-fallback");
    field.value = value;
    field.setAttribute("readonly", "readonly");
    document.body.appendChild(field);
    field.select();
    let copied = false;
    try { copied = document.execCommand("copy"); } catch (_) { copied = false; }
    field.remove();
    copied ? resolve() : reject(new Error("Clipboard access is unavailable in this browser."));
  });
}
function authHeaders() {
  const token = window.localStorage.getItem("echo_token");
  return token ? { Authorization: "Bearer " + token } : {};
}
function updateSaveButton(button) {
  if (!button || !currentRoute) return;
  const signedIn = Boolean(window.localStorage.getItem("echo_token"));
  const alreadySaved = savedRoutes.some(entry => routeCode(entry.route) === routeCode(currentRoute));
  button.textContent = alreadySaved ? "✓ Saved to My Echo" : (signedIn ? "＋ Save to My Echo" : "Sign in to save route");
  button.disabled = alreadySaved;
}
async function loadRouteLibrary() {
  const token = window.localStorage.getItem("echo_token");
  if (!token) {
    routeLibraryLoaded = false;
    savedRoutes = readSavedRoutes();
    renderCollectionControls();
    renderSavedRoutes();
    return;
  }
  const legacyRoutes = readSavedRoutes();
  const data = await api("/pilot/route-library", { headers: authHeaders() });
  routeCollections = Array.isArray(data.collections) ? data.collections : [];
  savedRoutes = (Array.isArray(data.routes) ? data.routes : []).map(entry => ({
    ...entry,
    route: entry.route,
    candidateCount: 0,
    savedAt: entry.createdAt
  }));
  let legacyMigrated = true;
  for (const legacy of legacyRoutes) {
    const code = routeCode(legacy.route);
    if (!validRoute(legacy.route) || savedRoutes.some(entry => routeCode(entry.route) === code)) continue;
    try {
      const result = await api("/pilot/saved-routes", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ route: legacy.route, title: code, collectionId: null })
      });
      if (result.route) savedRoutes.unshift({ ...result.route, candidateCount: 0 });
    } catch (error) {
      if (error.status !== 409) legacyMigrated = false;
    }
  }
  if (legacyMigrated) {
    try { window.localStorage.removeItem(STORAGE_KEY); } catch (_) {}
  }
  routeLibraryLoaded = true;
  renderCollectionControls();
  renderSavedRoutes();
}
function renderCollectionControls() {
  const filter = $("rcCollectionFilter");
  const save = $("rcSaveCollection");
  if (!filter || !save) return;
  const filterValue = filter.value || "all";
  const saveValue = save.value || "";
  filter.replaceChildren();
  save.replaceChildren();
  const all = node("option", "", "All saved routes"); all.value = "all"; filter.appendChild(all);
  const unsortedFilter = node("option", "", "Unsorted routes"); unsortedFilter.value = "none"; filter.appendChild(unsortedFilter);
  const unsortedSave = node("option", "", "Unsorted routes"); unsortedSave.value = ""; save.appendChild(unsortedSave);
  routeCollections.forEach(collection => {
    const filterOption = node("option", "", collection.name);
    filterOption.value = String(collection.id);
    filter.appendChild(filterOption);
    const saveOption = node("option", "", collection.name);
    saveOption.value = String(collection.id);
    save.appendChild(saveOption);
  });
  filter.value = Array.from(filter.options).some(option => option.value === filterValue) ? filterValue : "all";
  save.value = Array.from(save.options).some(option => option.value === saveValue) ? saveValue : "";
  const deleteButton = $("rcDeleteCollection");
  if (deleteButton) {
    deleteButton.disabled = !/^\d+$/.test(filter.value);
    deleteButton.hidden = !/^\d+$/.test(filter.value);
  }
}
async function saveCurrentRoute(button) {
  if (!currentRoute) return;
  const token = window.localStorage.getItem("echo_token");
  if (!token) {
    window.location.href = "ranking.html";
    return;
  }
  const code = routeCode(currentRoute);
  if (savedRoutes.some(entry => routeCode(entry.route) === code)) {
    feedback("This route is already in your My Echo route library.");
    return;
  }
  const oldLabel = button.textContent;
  button.disabled = true;
  button.textContent = "Saving to My Echo…";
  try {
    const collectionId = $("rcSaveCollection") && $("rcSaveCollection").value
      ? Number($("rcSaveCollection").value) : null;
    const result = await api("/pilot/saved-routes", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ route: currentRoute, title: code, collectionId })
    });
    if (!result.route) throw new Error("The API did not return the saved route.");
    savedRoutes.unshift({ ...result.route, candidateCount: currentCandidateCount });
    renderSavedRoutes();
    updateSaveButton(button);
    feedback("Route saved to your My Echo account. It is now available across devices.");
  } catch (error) {
    feedback(error.message || "Unable to save this route to your account.", true);
    button.disabled = false;
    button.textContent = oldLabel;
  }
}
async function setRouteSharing(entry, enabled) {
  const result = await api("/pilot/saved-routes/" + encodeURIComponent(entry.id), {
    method: "PATCH",
    headers: authHeaders(),
    body: JSON.stringify({ isPublic: enabled })
  });
  const index = savedRoutes.findIndex(item => Number(item.id) === Number(entry.id));
  if (index >= 0) savedRoutes[index] = { ...savedRoutes[index], ...result.route };
  renderSavedRoutes();
  return result.route;
}
async function copySharedRoute(entry) {
  try {
    let saved = entry;
    if (!entry.isPublic || !entry.shareToken) saved = await setRouteSharing(entry, true);
    const url = window.location.origin + "/saved-route.html?share=" + encodeURIComponent(saved.shareToken);
    await copyText(url);
    feedback("A read-only share link has been copied. You can revoke it from this route card.");
  } catch (error) {
    feedback(error.message || "Unable to create a share link.", true);
  }
}
async function revokeSharedRoute(entry) {
  try {
    await setRouteSharing(entry, false);
    feedback("The public link has been disabled.");
  } catch (error) {
    feedback(error.message || "Unable to disable the share link.", true);
  }
}
function simBriefCodeFromPreference(value) {
  const compact = String(value || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  const aliases = [
    [/A320NEO|A20N/, "A20N"], [/A321NEO|A21N/, "A21N"], [/A320/, "A320"], [/A321/, "A321"],
    [/A319/, "A319"], [/737MAX8|B38M/, "B38M"], [/737800|B738/, "B738"], [/737700|B737/, "B737"],
    [/777300ER|B77W/, "B77W"], [/777200|B772/, "B772"], [/7879|B789/, "B789"], [/7878|B788/, "B788"],
    [/A330900|A339/, "A339"], [/A350900|A359/, "A359"]
  ];
  for (const [pattern, code] of aliases) if (pattern.test(compact)) return code;
  return /^[A-Z0-9]{2,4}$/.test(compact) ? compact : "";
}
function openSimBrief(leg, index, aircraftCode) {
  const aircraftType = simBriefCodeFromPreference(aircraftCode);
  if (!aircraftType) {
    feedback("The aircraft type is not available for SimBrief. Select a valid ICAO type in SimBrief.", true);
    return;
  }
  const params = new URLSearchParams({
    airline: "ECV", type: aircraftType, orig: leg.departure, dest: leg.arrival,
    navlog: "1", stepclimbs: "1", notams: "1", maps: "detail", planformat: "LIDO", units: "KGS"
  });
  const link = node("a", "rc-simbrief-hidden-link");
  link.href = "https://dispatch.simbrief.com/options/custom?" + params.toString();
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.setAttribute("aria-label", "Open SimBrief Dispatch for " + leg.departure + " to " + leg.arrival);
  document.body.appendChild(link);
  link.click();
  link.remove();
  feedback("Opening SimBrief Dispatch for leg " + (index + 1) + ": " + leg.departure + " → " + leg.arrival +
    ". Review the selected aircraft and flight details before generating the OFP.");
}
function renderTimeline(target, route) {
  target.replaceChildren();
  const aircraftCode = route.assignedAircraft && route.assignedAircraft.aircraftTypeCode || route.aircraftTypeCode || "";
  route.legs.forEach((leg, index) => {
    const item = node("article", "rc-timeline-leg");
    const header = node("div", "rc-timeline-header");
    header.append(
      node("span", "rc-leg-number", "LEG " + String(index + 1).padStart(2, "0")),
      node("span", "rc-timeline-time", duration(leg.durationMinutes))
    );
    const pair = node("div", "rc-timeline-pair");
    pair.append(node("strong", "", leg.departure), node("span", "", "→"), node("strong", "", leg.arrival));
    const meta = node("div", "rc-timeline-meta");
    meta.append(
      node("span", "", Number(leg.distanceNm) > 0 ? number(leg.distanceNm) + " nm" : "Distance unavailable"),
      node("span", "", number(leg.flownCount) + " completed records")
    );
    const dispatch = aircraftCode ? node("button", "rc-small-action", "Create OFP in SimBrief") : null;
    if (dispatch) {
      dispatch.type = "button";
      dispatch.addEventListener("click", () => openSimBrief(leg, index, aircraftCode));
    }
    item.append(header, pair, meta);
    if (dispatch) item.appendChild(dispatch);
    target.appendChild(item);
  });
}
function renderRoute(route, candidateCount, options = {}) {
  const aircraft = route && route.assignedAircraft;
  const hasAircraftMatch = Boolean(aircraft && aircraft.registration && aircraft.currentAirport);
  if (!validRoute(route) || (!hasAircraftMatch && !options.saved)) {
    emptyResult("The aircraft match is incomplete.",
      "The generator did not return a confirmed registration and recorded departure station. Generate another route or refresh the aircraft register.",
      "DATA ERROR", false);
    return;
  }
  currentRoute = route;
  currentCandidateCount = Number(candidateCount || 0);
  $("rcResultTitle").textContent = options.saved ? "Saved route loaded." : "Aircraft route is ready.";
  $("rcResultBadge").textContent = options.saved ? "SAVED ROUTE" : "AIRCRAFT MATCHED";
  $("rcResultBadge").className = "rc-result-badge ready";
  const root = $("rcResultContent");
  root.replaceChildren();

  const brief = node("div", "rc-route-brief");
  const assignmentTop = node("div", "rc-assignment-top");
  assignmentTop.append(
    node("span", "rc-assignment-registration", route.legs.length + " " + (route.legs.length === 1 ? "LEG" : "LEGS")),
    node("span", "rc-assignment-registration", number(currentCandidateCount) + " matching routes")
  );
  const title = node("div", "rc-assignment-title", routeCode(route).replace(/-/g, "  →  "));
  const subtitle = node("div", "rc-assignment-subtitle", hasAircraftMatch
    ? "Every leg was flown by an Echo Air Group pilot in NewSky using " + (route.aircraftType || aircraft.aircraftType) + "."
    : "Legacy saved route · retained from an earlier Route Centre version · current aircraft not matched.");
  const aircraftPanel = node("section", "rc-matched-aircraft");
  const copy = node("div", "rc-matched-aircraft-copy");
  if (hasAircraftMatch) {
    copy.append(
      node("span", "rc-eyebrow", "MATCHED AIRCRAFT · " + aircraft.currentAirport),
      node("strong", "", aircraft.registration),
      node("span", "", aircraft.aircraftType + " · " + (aircraft.totalFlights || 0) + " imported flights")
    );
    const noteText = positionSourceLabel(aircraft) + " · " + ageLabel(aircraft.positionAgeMinutes) +
      " · " + formatDate(aircraft.positionAt || aircraft.lastFlightArrivalAt || aircraft.verifiedAt) +
      ". This is a recorded station, not live parked-aircraft telemetry. Verify before departure.";
    aircraftPanel.append(copy, node("p", "rc-matched-aircraft-note", noteText));
  } else {
    copy.append(
      node("span", "rc-eyebrow", "SAVED ROUTE"),
      node("strong", "", "Aircraft not matched"),
      node("span", "", "This saved route predates the aircraft register.")
    );
    aircraftPanel.append(copy, node("p", "rc-matched-aircraft-note",
      "This route is preserved for reference, but it is not linked to a current aircraft station. Generate a new route to receive a verified register match."));
  }

  const stats = node("div", "rc-stat-grid");
  addMetric(stats, duration(route.totalDurationMinutes), "Airborne time", "Historical average");
  addMetric(stats, route.distanceAvailable && Number(route.totalDistanceNm) > 0 ? number(route.totalDistanceNm) + " nm" : "—",
    "Total distance", "Only when all legs have data");
  addMetric(stats, String(route.legs.length), "Route legs", "Connected sequence");
  addMetric(stats, number(route.historicalFlightCount), "Completed records", "Across all legs");

  const visual = node("div", "rc-route-visual-grid");
  const mapCard = node("section", "rc-map-card");
  const mapHeader = node("div", "rc-map-header");
  const mapHeading = node("div", "");
  mapHeading.append(node("span", "rc-eyebrow", "GEOGRAPHIC OVERVIEW"), node("strong", "", "Your route on the map"));
  mapHeader.append(mapHeading, node("span", "rc-map-live-label", "AIRPORT COORDINATES"));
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
    node("strong", "", "Historical route evidence"),
    node("p", "", "Route legs are aggregated from completed NewSky flights for this aircraft type. The route starts where the matched aircraft was last recorded.")
  );
  sidebar.append(sidebarHead, timeline, evidence);
  visual.append(mapCard, sidebar);

  const dispatchPanel = node("section", "rc-simbrief-panel");
  const dispatchCopy = node("div", "rc-simbrief-copy");
  dispatchCopy.append(
    node("span", "rc-eyebrow", "ECHO AIR GROUP · SIMBRIEF"),
    node("strong", "", "Prepare your OFP"),
    node("p", "", "Each leg opens separately in SimBrief with the matched aircraft type and route prefilled. Review all information there.")
  );
  dispatchPanel.append(dispatchCopy);

  const actions = node("div", "rc-brief-actions");
  const saveButton = node("button", "rc-action-button rc-action-primary", "＋ Save route");
  saveButton.type = "button";
  saveButton.addEventListener("click", () => saveCurrentRoute(saveButton));
  updateSaveButton(saveButton);
  const copyButton = node("button", "rc-action-button", "Copy route brief");
  copyButton.type = "button";
  copyButton.addEventListener("click", async () => {
    try { await copyText(routeBriefText(currentRoute)); feedback("Route brief copied to your clipboard."); }
    catch (error) { feedback(error.message || "Could not copy the route brief.", true); }
  });
  const downloadButton = node("button", "rc-action-button", "Download route brief");
  downloadButton.type = "button";
  downloadButton.addEventListener("click", () => {
    try {
      const file = new Blob([routeBriefText(currentRoute)], { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(file);
      const link = node("a", "");
      link.href = url;
      link.download = "EAG-route-" + routeCode(currentRoute) + ".txt";
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      feedback("Route brief downloaded.");
    } catch (_) { feedback("The route brief could not be downloaded in this browser.", true); }
  });
  actions.append(saveButton, copyButton, downloadButton);
  const note = node("p", "rc-route-disclaimer",
    "Route suggestions only. Historical airborne averages are not an OFP, dispatch release, live weather assessment or aircraft reservation.");
  brief.append(assignmentTop, title, subtitle, aircraftPanel, stats, visual);
  if (hasAircraftMatch) brief.appendChild(dispatchPanel);
  brief.append(actions, note);
  root.appendChild(brief);
  const token = ++mapRequestToken;
  loadRouteMap(route, token);
}
async function loadRouteMap(route, token) {
  const mapElement = $("rcRouteMap");
  const status = $("rcMapStatus");
  if (!mapElement || !status) return;
  if (!window.L || typeof window.L.map !== "function") {
    mapElement.replaceChildren(node("div", "rc-map-message", "The interactive map library could not be loaded. The route itself is still available."));
    status.textContent = "Leaflet is unavailable.";
    return;
  }
  if (routeMap) { routeMap.remove(); routeMap = null; }
  const codes = Array.from(new Set([route.legs[0].departure].concat(route.legs.map(leg => leg.arrival))));
  try {
    const payload = await api("/platform/airport-coordinates?codes=" + encodeURIComponent(codes.join(",")));
    if (token !== mapRequestToken || !$("rcRouteMap")) return;
    const airports = payload.airports || {};
    const availableCodes = codes.filter(code => airports[code] &&
      Number.isFinite(Number(airports[code].latitude)) && Number.isFinite(Number(airports[code].longitude)));
    if (availableCodes.length < 2) {
      mapElement.replaceChildren(node("div", "rc-map-message", "Airport coordinates are not available for at least two stops on this route."));
      status.textContent = "The route is valid, but the airport reference service returned too few coordinate matches.";
      return;
    }
    mapElement.replaceChildren();
    routeMap = window.L.map(mapElement, { scrollWheelZoom: false, zoomControl: true, preferCanvas: true });
    window.L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      minZoom: 2, maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a>'
    }).addTo(routeMap);
    window.L.control.scale({ imperial: true, metric: true, position: "bottomleft" }).addTo(routeMap);
    const points = {};
    availableCodes.forEach(code => { points[code] = [Number(airports[code].latitude), Number(airports[code].longitude)]; });
    route.legs.forEach((leg, index) => {
      const from = points[leg.departure], to = points[leg.arrival];
      if (!from || !to) return;
      window.L.polyline([from, to], {
        color: "#78a923", weight: 4, opacity: .9, lineCap: "round", lineJoin: "round"
      }).addTo(routeMap).bindTooltip("LEG " + String(index + 1).padStart(2, "0") + " · " + leg.departure + " → " + leg.arrival);
    });
    const stops = [route.legs[0].departure].concat(route.legs.map(leg => leg.arrival));
    Array.from(new Set(stops)).forEach((code, index) => {
      if (!points[code]) return;
      const kind = index === 0 ? "origin" : (index === stops.length - 1 ? "destination" : "stop");
      window.L.marker(points[code], {
        icon: window.L.divIcon({
          className: "rc-leaflet-marker-shell",
          html: '<span class="rc-leaflet-marker rc-leaflet-marker-' + kind + '">' + (index + 1) + '</span>',
          iconSize: [28, 28], iconAnchor: [14, 14]
        }),
        title: code, alt: "Airport " + code
      }).addTo(routeMap).bindPopup("<strong>" + escapeHTML(code) + "</strong><br>" +
        (kind === "origin" ? "Matched aircraft's recorded station" : (kind === "destination" ? "Final destination" : "Route stop")));
    });
    const bounds = availableCodes.map(code => points[code]);
    routeMap.fitBounds(window.L.latLngBounds(bounds), { padding: [32, 32], maxZoom: 7 });
    window.requestAnimationFrame(() => routeMap && routeMap.invalidateSize());
    window.setTimeout(() => { if (token === mapRequestToken && routeMap) routeMap.invalidateSize(); }, 120);
    const missing = codes.filter(code => !points[code]);
    status.textContent = "Interactive OpenStreetMap view · " + availableCodes.length + " of " + codes.length +
      " airports mapped" + (missing.length ? " · unavailable: " + missing.join(", ") : "") + " · © OpenStreetMap contributors";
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
  if (!window.localStorage.getItem("echo_token")) {
    const box = node("div", "rc-library-empty", "Sign in to your Pilot Dashboard to save routes, organise collections and share route links across devices.");
    const link = node("a", "rc-small-action", "Sign in to My Echo ↗");
    link.href = "ranking.html";
    box.appendChild(link);
    target.appendChild(box);
    return;
  }
  if (!routeLibraryLoaded) {
    target.appendChild(node("div", "rc-library-empty", "Your cloud route library could not be loaded. Refresh the page to retry."));
    return;
  }
  const filterValue = $("rcCollectionFilter") ? $("rcCollectionFilter").value : "all";
  const visible = savedRoutes.filter(entry => {
    if (filterValue === "none") return entry.collectionId === null || entry.collectionId === undefined;
    if (filterValue !== "all") return String(entry.collectionId) === filterValue;
    return true;
  });
  if (!visible.length) {
    target.appendChild(node("div", "rc-library-empty", "No saved routes in this collection yet. Generate a route and save it to My Echo."));
    return;
  }
  visible.forEach(entry => {
    const card = node("article", "rc-saved-route");
    const details = node("div", "rc-saved-route-details");
    const title = node("strong", "", entry.title || routeCode(entry.route).replace(/-/g, "  →  "));
    const collection = node("small", "", entry.collectionName || "UNSORTED");
    const metadata = node("span", "", (entry.route.assignedAircraft && entry.route.assignedAircraft.registration || "Aircraft unavailable") +
      " · " + duration(entry.route.totalDurationMinutes) + " · " + number(entry.route.historicalFlightCount) + " historical records");
    details.append(title, collection, metadata);
    const actions = node("div", "rc-saved-route-actions");
    const open = node("button", "rc-small-action", "Open");
    open.type = "button";
    open.addEventListener("click", () => {
      renderRoute(entry.route, entry.candidateCount || 0, { saved: true });
      feedback("Loaded " + routeCode(entry.route) + " from your My Echo route library.");
      const result = document.querySelector(".rc-result-panel");
      if (result && typeof result.scrollIntoView === "function") result.scrollIntoView({ behavior: "smooth", block: "start" });
    });
    const share = node("button", "rc-small-action", entry.isPublic ? "Copy link" : "Create share link");
    share.type = "button";
    share.addEventListener("click", () => copySharedRoute(entry));
    const remove = node("button", "rc-small-action danger", "Remove");
    remove.type = "button";
    remove.addEventListener("click", async () => {
      remove.disabled = true;
      try {
        await api("/pilot/saved-routes/" + encodeURIComponent(entry.id), {
          method: "DELETE", headers: authHeaders()
        });
        savedRoutes = savedRoutes.filter(item => Number(item.id) !== Number(entry.id));
        renderSavedRoutes();
        if (currentRoute && routeCode(currentRoute) === routeCode(entry.route)) {
          const saveButton = document.querySelector(".rc-action-primary");
          if (saveButton) updateSaveButton(saveButton);
        }
      } catch (error) {
        remove.disabled = false;
        feedback(error.message || "Unable to remove this saved route.", true);
      }
    });
    actions.append(open, share);
    if (entry.isPublic) {
      const revoke = node("button", "rc-small-action danger", "Disable link");
      revoke.type = "button";
      revoke.addEventListener("click", () => revokeSharedRoute(entry));
      actions.appendChild(revoke);
    }
    actions.appendChild(remove);
    card.append(details, actions);
    target.appendChild(card);
  });
}
async function generate(event, initial = false) {
  if (event) event.preventDefault();
  const button = $("rcGenerateButton");
  if (button.disabled) return;
  button.disabled = true;
  const label = button.querySelector("span");
  if (label) label.textContent = initial ? "Finding an aircraft…" : "Generating route…";
  $("rcResultBadge").textContent = "MATCHING FLEET";
  $("rcResultBadge").className = "rc-result-badge";
  $("rcResultTitle").textContent = "Matching an aircraft to a real route…";
  feedback("");
  try {
    const exclusions = Array.from(new Set(generatedRouteCodes.concat(
      savedRoutes.map(entry => routeCode(entry.route))
    ))).slice(-30);
    const requestBody = {
      region: Number($("rcRegion").value) === 0 ? "europe" : "all",
      maxDurationMinutes: Math.round(Number($("rcDuration").value) * 60),
      legs: Number($("rcLegs").value),
      aircraftType: $("rcAircraftType").value || "",
      excludeRoutes: exclusions
    };
    const data = await api("/operations/route-centre/generate", {
      method: "POST", body: JSON.stringify(requestBody)
    });
    if (!data.route) {
      emptyResult("No matching aircraft-based route found.", data.message || "No route can be started from a recorded aircraft station with these filters.", "NO MATCH");
      feedback(data.message || "No route could be matched to a recorded aircraft.", true);
      return;
    }
    const code = routeCode(data.route);
    generatedRouteCodes = [code].concat(generatedRouteCodes.filter(item => item !== code)).slice(0, 20);
    renderRoute(data.route, data.candidateCount);
    feedback((data.message || "The route has been matched to a recorded aircraft station.") +
      " Flight times and distances are historical averages, not an OFP.");
  } catch (error) {
    emptyResult("The route generator could not complete.", error.message, "ERROR", false);
    feedback(error.message, true);
  } finally {
    button.disabled = false;
    if (label) label.textContent = "Generate another route";
  }
}
async function loadData(showMessage = false) {
  const refresh = $("rcRefreshData");
  if (refresh) { refresh.disabled = true; refresh.textContent = "Refreshing…"; }
  try {
    const [summaryResult, fleetResult] = await Promise.allSettled([
      api("/operations/route-centre"),
      api("/operations/route-centre/aircraft")
    ]);
    if (summaryResult.status === "fulfilled") {
      renderSource(summaryResult.value);
    } else {
      $("rcConnectionStatus").textContent = "Flight history unavailable";
      $("rcSyncStatus").textContent = summaryResult.reason.message;
    }
    if (fleetResult.status === "rejected") throw fleetResult.reason;
    const data = fleetResult.value;
    aircraftRegister = Array.isArray(data.aircraft) ? data.aircraft : [];
    aircraftTypes = Array.isArray(data.aircraftTypes) ? data.aircraftTypes : [];
    $("rcAircraftCount").textContent = number(data.aircraftCount ?? aircraftRegister.length);
    renderAircraftTypes();
    renderFleetSummary(data);
    renderFleetList();
    loadFleetMap();
    if (showMessage) feedback("Aircraft register refreshed from the latest imported NewSky and Operations records.");
  } catch (error) {
    $("rcConnectionStatus").textContent = "Aircraft register unavailable";
    $("rcSyncStatus").textContent = error.message || "The aircraft register could not be reached.";
    $("rcFleetList").replaceChildren(node("div", "rc-register-empty", "The aircraft register could not be loaded. Please try Refresh data."));
    $("rcFleetMap").replaceChildren(node("div", "rc-map-placeholder", "The aircraft position map is unavailable."));
    $("rcFleetMapStatus").textContent = error.message || "Aircraft location data could not be loaded.";
    if (showMessage) feedback(error.message || "Aircraft data could not be refreshed.", true);
    throw error;
  } finally {
    if (refresh) { refresh.disabled = false; refresh.textContent = "↻ Refresh data"; }
  }
}
function bindActions() {
  $("rcGeneratorForm").addEventListener("submit", generate);
  ["rcRegion", "rcDuration", "rcLegs"].forEach(id => $(id).addEventListener("input", updateSliderLabels));
  $("rcRefreshData").addEventListener("click", async () => {
    try { await loadData(true); await generate(null, true); }
    catch (_) {}
  });
  $("rcFleetSearch").addEventListener("input", renderFleetList);
  $("rcFleetTypeFilter").addEventListener("change", renderFleetList);
  if ($("rcCollectionFilter")) $("rcCollectionFilter").addEventListener("change", () => {
    renderCollectionControls();
    renderSavedRoutes();
  });
  if ($("rcNewCollectionForm")) $("rcNewCollectionForm").addEventListener("submit", async event => {
    event.preventDefault();
    const input = $("rcNewCollectionName");
    const name = String(input.value || "").trim();
    if (name.length < 2) return;
    try {
      const result = await api("/pilot/route-collections", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ name })
      });
      routeCollections.push(result.collection);
      input.value = "";
      renderCollectionControls();
      if ($("rcSaveCollection")) $("rcSaveCollection").value = String(result.collection.id);
      if ($("rcCollectionFilter")) $("rcCollectionFilter").value = String(result.collection.id);
      renderSavedRoutes();
      feedback("Collection created in your My Echo route library.");
    } catch (error) {
      feedback(error.message || "Unable to create collection.", true);
    }
  });
  if ($("rcDeleteCollection")) $("rcDeleteCollection").addEventListener("click", async () => {
    const id = $("rcCollectionFilter").value;
    if (!/^\d+$/.test(id)) return;
    try {
      await api("/pilot/route-collections/" + encodeURIComponent(id), {
        method: "DELETE",
        headers: authHeaders()
      });
      routeCollections = routeCollections.filter(item => String(item.id) !== id);
      savedRoutes = savedRoutes.map(item => String(item.collectionId) === id
        ? { ...item, collectionId: null, collectionName: null } : item);
      renderCollectionControls();
      renderSavedRoutes();
      feedback("Collection removed. Its saved routes have been kept under Unsorted routes.");
    } catch (error) {
      feedback(error.message || "Unable to delete collection.", true);
    }
  });
}
async function init() {
  updateSliderLabels();
  renderSavedRoutes();
  bindActions();
  try { await loadRouteLibrary(); } catch (error) { feedback(error.message || "Your cloud route library is unavailable.", true); }
  try {
    await loadData(false);
    await generate(null, true);
  } catch (error) {
    emptyResult("Route Centre could not connect.", error.message || "The aircraft register is unavailable.", "OFFLINE", true);
    feedback(error.message || "The aircraft register is unavailable.", true);
  }
}
init();
})();