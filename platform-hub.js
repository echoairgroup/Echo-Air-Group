/* Read-only public overview for published flight plans and community events. */
(() => {
  "use strict";

  const API = (window.ECHO_API_URL || "https://echo-air-group-api.onrender.com/api").replace(/\/$/, "");
  const numberFormat = new Intl.NumberFormat("en-GB");
  const byId = (id) => document.getElementById(id);

  async function getJson(path) {
    const response = await fetch(API + path, {
      cache: "no-store",
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout ? AbortSignal.timeout(10000) : undefined
    });
    let payload;
    try { payload = await response.json(); }
    catch { throw new Error("The server returned an invalid response."); }
    if (!response.ok) throw new Error(payload.error || "The data service is unavailable.");
    return payload;
  }

  function setText(id, value) {
    const target = byId(id);
    if (target) target.textContent = String(value);
  }

  function dateLabel(value) {
    if (!value) return "Time not supplied";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "Time not supplied";
    return new Intl.DateTimeFormat("en-GB", {
      day: "2-digit", month: "short", year: "numeric",
      hour: "2-digit", minute: "2-digit", timeZone: "UTC"
    }).format(date) + " UTC";
  }

  function node(tag, className, value) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (value !== undefined && value !== null) element.textContent = String(value);
    return element;
  }

  function renderPlans(payload) {
    const root = byId("platformUpcomingFlights");
    if (!root) return;
    const plans = Array.isArray(payload.plans) ? payload.plans : [];
    root.replaceChildren();
    const upcoming = plans
      .filter(plan => plan && plan.scheduledDeparture && new Date(plan.scheduledDeparture).getTime() >= Date.now() - 12 * 60 * 60 * 1000)
      .sort((a, b) => new Date(a.scheduledDeparture) - new Date(b.scheduledDeparture))
      .slice(0, 4);

    if (!upcoming.length) {
      root.appendChild(node("p", "platform-feed-state", "No published upcoming flight plans are available right now. Check the Operations Center for the latest dispatch information."));
      return;
    }

    upcoming.forEach(plan => {
      const row = node("div", "platform-feed-item");
      const main = node("div", "platform-feed-main");
      const flightCode = plan.flightNumber || plan.callsign || "Scheduled flight";
      main.append(
        node("strong", "platform-feed-title", (plan.departureIcao || "----") + " → " + (plan.arrivalIcao || "----")),
        node("span", "platform-feed-sub", flightCode + " · " + (plan.aircraft || "Aircraft to be assigned") + " · " + dateLabel(plan.scheduledDeparture))
      );
      const count = Number(plan.pilotCount || 0);
      const capacity = Number(plan.capacity || 0);
      const meta = node("span", "platform-feed-meta", capacity > 0 ? count + " / " + capacity + " pilots" : "Schedule");
      row.append(main, meta);
      root.appendChild(row);
    });
  }

  function renderEvents(payload) {
    const root = byId("platformUpcomingEvents");
    if (!root) return;
    const events = Array.isArray(payload.events) ? payload.events : [];
    root.replaceChildren();
    const upcoming = events
      .filter(event => event && event.startsAt && new Date(event.startsAt).getTime() >= Date.now())
      .sort((a, b) => new Date(a.startsAt) - new Date(b.startsAt))
      .slice(0, 4);

    if (!upcoming.length) {
      root.appendChild(node("p", "platform-feed-state", "No upcoming community events have been published. Visit the Community page for announcements and future events."));
      return;
    }

    upcoming.forEach(event => {
      const row = node("div", "platform-feed-item");
      const main = node("div", "platform-feed-main");
      main.append(
        node("strong", "platform-feed-title", event.title || "Community event"),
        node("span", "platform-feed-sub", String(event.type || "event").replace(/-/g, " ") + " · " + (event.location || "Location to be confirmed") + " · " + dateLabel(event.startsAt))
      );
      const attending = Number(event.attendingCount || 0);
      const capacity = Number(event.capacity || 0);
      row.append(main, node("span", "platform-feed-meta", capacity > 0 ? attending + " / " + capacity + " attending" : attending + " attending"));
      root.appendChild(row);
    });
  }

  async function load() {
    setText("platformDataStatus", "Loading verified operational data…");
    const results = await Promise.allSettled([
      getJson("/operations/summary"),
      getJson("/operations/schedule"),
      getJson("/community/events")
    ]);

    const summary = results[0];
    if (summary.status === "fulfilled") {
      const flights = summary.value.flights || {};
      setText("platformFlights", numberFormat.format(Number(flights.total_flights || 0)));
      setText("platformPilots", numberFormat.format(Number(flights.active_pilots_30d || 0)));
      setText("platformRecent", numberFormat.format(Number(flights.flights_30d || 0)));
      setText("platformPlanned", numberFormat.format(Number(summary.value.upcomingPlans || 0)));
      setText("platformDataStatus", "Operational figures are based on the latest data available from the Echo Air Group backend.");
    } else {
      ["platformFlights", "platformPilots", "platformRecent", "platformPlanned"].forEach(id => setText(id, "—"));
      setText("platformDataStatus", "Operational figures are temporarily unavailable. The platform modules remain accessible.");
    }

    const schedule = results[1];
    if (schedule.status === "fulfilled") renderPlans(schedule.value);
    else {
      const root = byId("platformUpcomingFlights");
      if (root) root.replaceChildren(node("p", "platform-feed-state", "The published flight schedule could not be loaded. Open the Operations Center to retry."));
    }

    const community = results[2];
    if (community.status === "fulfilled") renderEvents(community.value);
    else {
      const root = byId("platformUpcomingEvents");
      if (root) root.replaceChildren(node("p", "platform-feed-state", "Community events could not be loaded right now. Open the Community page to retry."));
    }
  }

  load();
})();