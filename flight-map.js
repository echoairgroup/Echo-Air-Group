(() => {
  "use strict";
  const API = (window.ECHO_API_URL || "https://echo-air-group-api.onrender.com/api").replace(/\/$/, "");
  const target = document.getElementById("eagSharedFlightMap");
  const status = document.getElementById("eagFlightMapStatus");
  let refreshTimer = null;
  let loading = false;
  function setStatus(message, state) {
    if (!status) return;
    status.textContent = message;
    if (state) status.dataset.state = state;
    else delete status.dataset.state;
  }
  async function getJson(path) {
    const response = await fetch(API + path, { cache: "no-store", headers: { Accept: "application/json" } });
    let payload;
    try { payload = await response.json(); }
    catch { throw new Error("The flight service returned an invalid response."); }
    if (!response.ok) throw new Error(payload.error || "The flight service is unavailable.");
    return payload;
  }
  async function refresh() {
    if (loading || !target) return;
    loading = true;
    try {
      if (!window.EAGFlownRouteMap || typeof window.EAGFlownRouteMap.render !== "function") {
        throw new Error("The shared Routes map renderer could not be loaded.");
      }
      setStatus("Loading completed NewSky flights…");
      const history = await getJson("/platform/routes?days=30");
      const flights = Array.isArray(history.flights) ? history.flights : [];
      await window.EAGFlownRouteMap.render(target, flights);
      const count = Number(history.count ?? flights.length);
      setStatus(count.toLocaleString("en-GB") + " completed flights · Last 30 days · Same map engine as Routes");
    } catch (error) {
      target.replaceChildren();
      const message = document.createElement("div");
      message.className = "eag-map-error";
      message.textContent = "The flight map could not be loaded. " + (error && error.message ? error.message : "Please try again later.");
      target.appendChild(message);
      setStatus("Flight map unavailable", "error");
    } finally { loading = false; }
  }
  refresh();
  refreshTimer = window.setInterval(() => { if (document.visibilityState === "visible") refresh(); }, 60000);
  window.addEventListener("pagehide", () => { if (refreshTimer) window.clearInterval(refreshTimer); }, { once: true });
})();
