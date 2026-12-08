/* Real Echo dispatch planner: no demo itineraries, fares, passenger payments or fake reservations. */
(() => {
  "use strict";

  const API = (window.ECHO_API_URL || "https://echo-air-group-api.onrender.com/api").replace(/\/$/, "");
  const $ = (selector) => document.querySelector(selector);
  let plans = [];
  let loading = false;

  function node(tag, className, value) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (value !== undefined && value !== null) element.textContent = String(value);
    return element;
  }

  function dateLabel(value) {
    if (!value) return "Departure time not supplied";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "Departure time not supplied";
    return new Intl.DateTimeFormat("en-GB", {
      day: "2-digit", month: "short", year: "numeric",
      hour: "2-digit", minute: "2-digit", timeZone: "UTC"
    }).format(date) + " UTC";
  }

  function durationLabel(value) {
    const total = Math.max(0, Math.round(Number(value) || 0));
    if (!total) return "Duration not supplied";
    const hours = Math.floor(total / 60);
    const minutes = total % 60;
    return hours ? hours + "h " + (minutes ? minutes + "m" : "") : minutes + "m";
  }

  function availability(plan) {
    const capacity = Number(plan.capacity || 0);
    const assigned = Number(plan.pilotCount || 0);
    return capacity > 0 ? Math.max(0, capacity - assigned) : null;
  }

  function isFull(plan) {
    const remaining = availability(plan);
    return remaining !== null && remaining <= 0;
  }

  function statusLabel(plan) {
    if (String(plan.status || "").toLowerCase() === "boarding") return "Boarding";
    return isFull(plan) ? "Fully assigned" : "Scheduled";
  }

  function matches(plan, query, filter) {
    const haystack = [
      plan.flightNumber, plan.callsign, plan.departureIcao, plan.arrivalIcao, plan.aircraft, plan.pilotName
    ].join(" ").toLowerCase();
    if (query && !haystack.includes(query)) return false;
    if (filter === "available" && (isFull(plan) || String(plan.status || "").toLowerCase() === "boarding")) return false;
    if (filter === "full" && !isFull(plan)) return false;
    if (filter === "boarding" && String(plan.status || "").toLowerCase() !== "boarding") return false;
    return true;
  }

  function renderCard(plan) {
    const card = node("article", "flight-plan-card");
    const main = node("div", "flight-plan-main");
    const route = node("div", "flight-plan-route");
    route.append(
      node("span", "", plan.departureIcao || "----"),
      node("span", "", "→"),
      node("span", "", plan.arrivalIcao || "----")
    );
    const details = node("div", "flight-plan-details");
    [
      plan.flightNumber || plan.callsign || "Echo Air Group flight",
      plan.aircraft || "Aircraft to be assigned",
      dateLabel(plan.scheduledDeparture),
      durationLabel(plan.estimatedDurationMinutes),
      plan.pilotName ? "Lead pilot · " + plan.pilotName : "Lead pilot not assigned"
    ].forEach(item => details.appendChild(node("span", "", item)));
    main.append(route, details);

    const aside = node("div", "flight-plan-aside");
    const full = isFull(plan);
    const status = node("span", "flight-plan-status" + (full ? " full" : ""), statusLabel(plan));
    const remaining = availability(plan);
    const slot = node("span", "flight-plan-slot-count",
      remaining === null ? Number(plan.pilotCount || 0) + " pilot(s) assigned" : remaining + " pilot slot(s) available");
    const link = node("a", "flight-plan-open", "Review & join");
    link.href = "operations-center.html";
    aside.append(status, slot, link);
    card.append(main, aside);
    return card;
  }

  function render() {
    const root = $("#flightPlannerResults");
    const empty = $("#flightPlannerEmpty");
    if (!root || !empty) return;
    const query = ($("#flightPlannerSearch")?.value || "").trim().toLowerCase();
    const filter = $("#flightPlannerFilter")?.value || "all";
    const visible = plans.filter(plan => matches(plan, query, filter));
    root.replaceChildren();
    visible.forEach(plan => root.appendChild(renderCard(plan)));
    empty.hidden = visible.length > 0;
    if (!plans.length) {
      empty.hidden = false;
      empty.textContent = "No published flight plans are available right now. Check the Community page for group flights and the Operations Center for the latest dispatch information.";
    }
  }

  function renderSummary() {
    const now = Date.now();
    const published = plans.filter(plan => plan && plan.scheduledDeparture &&
      new Date(plan.scheduledDeparture).getTime() >= now - 12 * 60 * 60 * 1000);
    const openSlots = published.reduce((total, plan) => total + (availability(plan) || 0), 0);
    const next = published
      .filter(plan => new Date(plan.scheduledDeparture).getTime() >= now)
      .sort((a, b) => new Date(a.scheduledDeparture) - new Date(b.scheduledDeparture))[0];

    $("#flightPlannerCount").textContent = String(published.length);
    $("#flightPlannerSlots").textContent = String(openSlots);
    $("#flightPlannerNext").textContent = next ? dateLabel(next.scheduledDeparture).replace(/ UTC$/, "") : "—";
  }

  async function load() {
    if (loading) return;
    loading = true;
    const refresh = $("#flightPlannerRefresh");
    if (refresh) { refresh.disabled = true; refresh.textContent = "Refreshing…"; }
    $("#flightPlannerStatus").textContent = "Loading published dispatch plans…";
    try {
      const response = await fetch(API + "/operations/schedule", {
        cache: "no-store",
        headers: { Accept: "application/json" }
      });
      let payload;
      try { payload = await response.json(); }
      catch { throw new Error("The dispatch service returned an invalid response."); }
      if (!response.ok) throw new Error(payload.error || "The published schedule is unavailable.");
      plans = Array.isArray(payload.plans) ? payload.plans : [];
      plans.sort((a, b) => new Date(a.scheduledDeparture || 0) - new Date(b.scheduledDeparture || 0));
      renderSummary();
      render();
      $("#flightPlannerStatus").textContent = "Showing published plans from the Echo Air Group dispatch schedule.";
    } catch (error) {
      const root = $("#flightPlannerResults");
      root.replaceChildren(node("div", "flight-planner-state error",
        error.message + " You can still open the Operations Center to check the dispatch board."));
      $("#flightPlannerEmpty").hidden = true;
      $("#flightPlannerStatus").textContent = "The schedule could not be loaded.";
      ["flightPlannerCount", "flightPlannerSlots", "flightPlannerNext"].forEach(id => {
        const element = $("#" + id);
        if (element) element.textContent = "—";
      });
    } finally {
      loading = false;
      if (refresh) { refresh.disabled = false; refresh.textContent = "Refresh schedule"; }
    }
  }

  $("#flightPlannerSearch")?.addEventListener("input", render);
  $("#flightPlannerFilter")?.addEventListener("change", render);
  $("#flightPlannerRefresh")?.addEventListener("click", load);
  load();
})();