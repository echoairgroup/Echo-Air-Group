(() => {
    "use strict";

    const API = "https://echo-air-group-api.onrender.com/api";
    const $ = (selector) => document.querySelector(selector);
    const localToken = () => localStorage.getItem("echo_token") || "";
    const adminToken = () => sessionStorage.getItem("eag_admin_token") || localToken();
    let editingPlanId = null;
    let aircraftDirectory = [];
    let routeStartAirports = new Set();

    function node(tag, className, text) {
        const element = document.createElement(tag);
        if (className) element.className = className;
        if (text !== undefined && text !== null) element.textContent = String(text);
        return element;
    }

    function dateTime(value) {
        if (!value) return "Time to be confirmed";
        const date = new Date(value);
        return Number.isNaN(date.getTime()) ? "Time to be confirmed" : date.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
    }

    function duration(value) {
        const minutes = Number(value) || 0;
        if (minutes < 60) return minutes + " min";
        const hours = Math.floor(minutes / 60);
        const remaining = minutes % 60;
        return hours + "h" + (remaining ? " " + remaining + "m" : "");
    }

    async function request(path, options, token) {
        const opts = options || {};
        const headers = { Accept: "application/json", ...(opts.headers || {}) };
        if (opts.body !== undefined) headers["Content-Type"] = "application/json";
        const selectedToken = token === "admin" ? adminToken() : token === "pilot" ? localToken() : (adminToken() || localToken());
        if (selectedToken) headers.Authorization = "Bearer " + selectedToken;
        const response = await fetch(API + path, { ...opts, headers, cache: "no-store" });
        const raw = await response.text();
        let data = {};
        try { data = raw ? JSON.parse(raw) : {}; } catch { data = { error: raw }; }
        if (!response.ok) {
            const error = new Error(data.error || "Request failed (" + response.status + ").");
            error.status = response.status;
            throw error;
        }
        return data;
    }

    function setStatus(target, message, error) {
        if (!target) return;
        target.textContent = message || "";
        target.classList.toggle("error", error === true);
    }

    async function loadSummary() {
        const [summary, schedule] = await Promise.all([
            request("/operations/summary"),
            request("/operations/schedule")
        ]);

        const stats = $("#opsStats");
        const data = summary.flights || {};
        const items = [
            ["Recorded flights", Number(data.total_flights || 0), "NewSky flight history"],
            ["Flights · 30 days", Number(data.flights_30d || 0), "Imported activity"],
            ["Active pilots · 30 days", Number(data.active_pilots_30d || 0), "Based on flown records"],
            ["Upcoming plans", Number(summary.upcomingPlans || 0), "Published schedule"]
        ];
        stats.replaceChildren();
        items.forEach(([label, value, note]) => {
            const card = node("article", "ops-stat");
            card.append(node("span", "", label), node("strong", "", value.toLocaleString("en-GB")), node("small", "", note));
            stats.appendChild(card);
        });

        const sync = summary.sync && summary.sync.last_completed_at ? dateTime(summary.sync.last_completed_at) : "No completed sync reported";
        $("#opsUpdated").textContent = "Last data sync: " + sync;
        $("#trackingStatus").textContent = summary.liveTracking && summary.liveTracking.available ? "Telemetry connected" : "Telemetry not connected";
        $("#trackingMessage").textContent = summary.liveTracking && summary.liveTracking.reason
            ? summary.liveTracking.reason
            : "Live position tracking is available from the configured telemetry source.";
        renderSchedule(schedule.plans || []);
        renderActualFlights(summary.recentFlights || []);
    }

    function renderSchedule(plans) {
        const root = $("#flightPlans");
        root.replaceChildren();
        if (!plans.length) {
            root.appendChild(node("div", "ops-empty", "There are no published upcoming flight plans yet. Check the community calendar for group flights and events."));
            return;
        }

        plans.forEach((plan) => {
            const card = node("article", "ops-flight-item");
            const left = node("div");
            const route = node("div", "ops-flight-route");
            const origin = node("div", "ops-airport");
            origin.append(node("strong", "", plan.departureIcao), node("small", "", "DEPARTURE"));
            const line = node("span", "ops-route-line");
            const destination = node("div", "ops-airport");
            destination.append(node("strong", "", plan.arrivalIcao), node("small", "", "ARRIVAL"));
            route.append(origin, line, destination);
            const meta = node("div", "ops-flight-meta");
            meta.append(
                node("span", "", dateTime(plan.scheduledDeparture)),
                node("span", "", plan.aircraft || "Aircraft TBC"),
                node("span", "", plan.aircraftRegistration ? "Registration: " + plan.aircraftRegistration : "Aircraft not registered"),
                node("span", "", duration(plan.estimatedDurationMinutes)),
                node("span", "", (Number(plan.pilotCount || 0) + " / " + Number(plan.capacity || 1) + " pilot slots")),
                node("span", "", plan.pilotName ? "Lead pilot: " + plan.pilotName : "Pilot open")
            );
            left.append(route, meta);

            const actions = node("div", "ops-flight-actions");
            actions.append(node("span", "ops-flight-number", plan.flightNumber));
            const status = node("span", "ops-pill" + (plan.status === "boarding" ? " boarding" : ""), plan.status === "boarding" ? "Boarding" : "Planned");
            actions.appendChild(status);
            if (localToken()) {
                let actionLabel = "Join flight";
                let actionMethod = "POST";
                let actionDisabled = false;
                if (plan.status !== "planned") {
                    actionLabel = plan.status === "boarding" ? "Boarding in progress" : "Unavailable";
                    actionDisabled = true;
                } else if (plan.assignedToMe) {
                    actionLabel = "Release assignment";
                    actionMethod = "DELETE";
                } else if (plan.full || Number(plan.pilotCount || 0) >= Number(plan.capacity || 1)) {
                    actionLabel = "Fully assigned";
                    actionDisabled = true;
                }
                const button = node("button", "ops-claim-button", actionLabel);
                button.type = "button";
                button.disabled = actionDisabled;
                if (!actionDisabled) {
                    button.addEventListener("click", async () => {
                        button.disabled = true;
                        button.textContent = "Saving…";
                        try {
                            await request("/operations/flight-plans/" + encodeURIComponent(plan.id) + "/claim", { method: actionMethod }, "pilot");
                            await loadSummary();
                        } catch (error) {
                            button.disabled = false;
                            button.textContent = error.message;
                            window.setTimeout(() => { button.textContent = actionLabel; }, 3200);
                        }
                    });
                }
                actions.appendChild(button);
            } else {
                const signIn = node("a", "ops-claim-button", "Pilot sign in");
                signIn.href = "ranking.html";
                actions.appendChild(signIn);
            }
            card.append(left, actions);
            root.appendChild(card);
        });
    }

    async function loadStaffWorkspace() {
        if (!adminToken()) return;
        try {
            const session = await request("/platform/admin/session", {}, "admin");
            const permissions = session.permissions || [];
            const canManage = session.role === "super_admin" || session.role === "admin" ||
                session.role === "operations_manager" || permissions.includes("*") || permissions.includes("operations.write");
            if (!canManage) return;

            $("#opsStaffPanel").hidden = false;
            $("#opsRoleLabel").textContent = (session.role || "Operations staff").replace(/_/g, " ");
            await loadAircraftDirectory();
            await loadStaffPlans();
        } catch (_error) {
            // Visitors and pilots without operations permissions keep the public view.
        }
    }

    function renderActualFlights(flights) {
        const root = $("#recentFlights");
        root.replaceChildren();
        if (!flights.length) {
            root.appendChild(node("div", "ops-empty", "No completed flight records have been imported yet."));
            return;
        }
        flights.forEach((flight) => {
            const card = node("article", "ops-actual-item");
            const durationText = Number(flight.durationMinutes || 0) > 0 ? duration(flight.durationMinutes) : "Duration not supplied";
            const distanceText = Number(flight.distanceNm || 0) > 0 ? " · " + Math.round(flight.distanceNm).toLocaleString("en-GB") + " nm" : "";
            card.append(
                node("strong", "", (flight.departure || "----") + " → " + (flight.arrival || "----")),
                node("small", "", (flight.pilotName || "Echo pilot") + " · " + (flight.aircraft || "Aircraft not supplied") + (flight.aircraftRegistration ? " · " + flight.aircraftRegistration : "")),
                node("small", "", dateTime(flight.departureTime) + " · " + durationText + distanceText)
            );
            root.appendChild(card);
        });
    }

    function renderAircraftStations() {
        const root = $("#aircraftStationList");
        if (!root) return;
        root.replaceChildren();
        const summary = $("#aircraftStationSummary");
        const verifiedCount = aircraftDirectory.filter(aircraft =>
            aircraft.positionStatus === "available" && aircraft.positionFresh
        ).length;
        const suggestedCount = aircraftDirectory.filter(aircraft => {
            const arrival = String(aircraft.lastRecordedArrivalAirport || "").toUpperCase();
            return aircraft.positionStatus !== "reserved" &&
                Boolean(aircraft.aircraftTypeCode) &&
                Boolean(arrival) &&
                routeStartAirports.has(arrival);
        }).length;
        if (summary) {
            summary.textContent = verifiedCount + " currently verified and available · " +
                suggestedCount + " aircraft have a previous-arrival suggestion with outbound route history. " +
                "Suggestions are historical only, not live positions.";
        }
        if (!aircraftDirectory.length) {
            root.appendChild(node("div", "ops-empty", "No aircraft registrations have been observed in imported NewSky flight records yet."));
            return;
        }
        aircraftDirectory.forEach((aircraft) => {
            const row = node("article", "ops-aircraft-state");
            const details = node("div", "ops-aircraft-state-details");
            const type = aircraft.aircraftType || "Aircraft type not verified";
            const position = aircraft.currentAirport ? "Station: " + aircraft.currentAirport : "No airport confirmed";
            const status = aircraft.positionStatus === "available"
                ? (aircraft.positionFresh ? "Available · verified" : "Available · check expired")
                : String(aircraft.positionStatus || "unverified").replace(/_/g, " ");
            const verified = aircraft.positionVerifiedAt ? "Last checked: " + dateTime(aircraft.positionVerifiedAt) : "No station check recorded";
            const hasLoggedRoute = Boolean(aircraft.lastRecordedDepartureAirport && aircraft.lastRecordedArrivalAirport);
            const loggedRoute = hasLoggedRoute
                ? "Last NewSky route: " + aircraft.lastRecordedDepartureAirport + " → " + aircraft.lastRecordedArrivalAirport
                : "No completed NewSky route found";
            const loggedAt = aircraft.lastRecordedDeparture
                ? "Flight departed: " + dateTime(aircraft.lastRecordedDeparture) +
                    (Number(aircraft.lastRecordedDurationMinutes) > 0 ? " · " + duration(aircraft.lastRecordedDurationMinutes) : "")
                : "Flight date unavailable";
            details.append(
                node("strong", "", aircraft.registration + " · " + type),
                node("small", "", position + " · " + status),
                node("small", "", verified),
                node("small", "", loggedRoute),
                node("small", "", loggedAt)
            );

            const actions = node("div", "ops-aircraft-state-actions");
            const lastArrival = String(aircraft.lastRecordedArrivalAirport || "").toUpperCase();
            const canUseSuggestion = Boolean(lastArrival) &&
                routeStartAirports.has(lastArrival) &&
                Boolean(aircraft.aircraftTypeCode) &&
                aircraft.positionStatus !== "reserved";

            const review = node("button", "", "Use arrival suggestion");
            review.type = "button";
            review.disabled = !canUseSuggestion;
            if (!lastArrival) review.title = "No completed NewSky arrival is recorded for this aircraft.";
            else if (!routeStartAirports.has(lastArrival)) review.title = "No valid historical departure route starts at this airport.";
            else if (!aircraft.aircraftTypeCode) review.title = "The aircraft type must be confirmed before it can be marked available.";
            else if (review.disabled) review.title = "This aircraft is reserved in an active assignment.";
            review.addEventListener("click", () => {
                fillAircraftStationForm({
                    ...aircraft,
                    currentAirport: lastArrival,
                    positionStatus: "unverified"
                }, true);
                setStatus($("#aircraftStationStatus"),
                    "Historical suggestion only: NewSky last recorded " + aircraft.registration + " arriving at " + lastArrival +
                    (aircraft.lastRecordedDeparture ? " on a flight departed " + dateTime(aircraft.lastRecordedDeparture) : "") +
                    ". Check its actual current station independently before selecting Available.");
            });

            const confirmStation = node("button", "ops-aircraft-confirm-button", "Verify as available");
            confirmStation.type = "button";
            confirmStation.disabled = !canUseSuggestion;
            if (!canUseSuggestion) {
                confirmStation.title = review.title || "A valid historical arrival and fleet type are required.";
            }
            confirmStation.addEventListener("click", async () => {
                const arrivalDate = aircraft.lastRecordedDeparture
                    ? dateTime(aircraft.lastRecordedDeparture)
                    : "date unavailable";
                const prompt = "Operations station confirmation\n\n" +
                    "Aircraft: " + aircraft.registration + " · " + (aircraft.aircraftType || aircraft.aircraftTypeCode) + "\n" +
                    "Suggested airport from last completed flight: " + lastArrival + "\n" +
                    "That flight departed: " + arrivalDate + "\n\n" +
                    "IMPORTANT: the previous arrival is only historical information and may be several days old. " +
                    "It does not prove the aircraft is still at " + lastArrival + ".\n\n" +
                    "Have you independently checked the aircraft's actual current airport and confirmed it is available for a new flight? " +
                    "Only confirm if both are true. This records your Operations check for 24 hours.";
                if (!window.confirm(prompt)) return;

                confirmStation.disabled = true;
                confirmStation.textContent = "Saving…";
                setStatus($("#aircraftStationStatus"), "Saving the Operations-verified station for " + aircraft.registration + "…");
                try {
                    const note = "Operations manually confirmed current station after an independent check. " +
                        "Previous NewSky completed-flight arrival suggestion: " + lastArrival +
                        (aircraft.lastRecordedDeparture ? " (flight departed " + aircraft.lastRecordedDeparture + ")" : "") +
                        ". Historical arrival was not treated as proof of current location.";
                    const saved = await request(
                        "/platform/route-centre/fleet/" + encodeURIComponent(aircraft.registration),
                        {
                            method: "PUT",
                            body: JSON.stringify({
                                aircraftType: aircraft.aircraftTypeCode,
                                currentIcao: lastArrival,
                                status: "available",
                                notes: note
                            })
                        },
                        "admin"
                    );
                    setStatus($("#aircraftStationStatus"),
                        (saved.message || "Aircraft station verified and saved.") +
                        " Return to Route Centre and select Generate another route.");
                    await loadAircraftDirectory(aircraft.registration);
                } catch (error) {
                    setStatus($("#aircraftStationStatus"), error.message, true);
                    confirmStation.disabled = false;
                    confirmStation.textContent = "Verify as available";
                }
            });

            const edit = node("button", "", "Edit station");
            edit.type = "button";
            edit.disabled = aircraft.positionStatus === "reserved";
            if (edit.disabled) edit.title = "This aircraft is reserved in an active assignment.";
            edit.addEventListener("click", () => fillAircraftStationForm(aircraft, true));
            actions.append(review, confirmStation, edit);
            row.append(details, actions);
            root.appendChild(row);
        });
    }

    function fillAircraftStationForm(aircraft, scroll = false) {
        const form = $("#aircraftStationForm");
        if (!form || !aircraft) return;
        form.elements.registration.value = aircraft.registration || "";
        form.elements.aircraftType.value = aircraft.aircraftTypeCode || "";
        form.elements.currentIcao.value = aircraft.currentAirport || "";
        form.elements.status.value = ["available", "maintenance", "unavailable", "unverified"].includes(aircraft.positionStatus)
            ? aircraft.positionStatus : "unverified";
        form.elements.notes.value = aircraft.notes || "";
        syncAircraftStationRequirements();
        if (scroll) form.scrollIntoView({ behavior: "smooth", block: "center" });
    }

    function syncAircraftStationRequirements() {
        const form = $("#aircraftStationForm");
        if (!form) return;
        const available = form.elements.status.value === "available";
        form.elements.aircraftType.required = available;
        form.elements.currentIcao.required = available;
    }

    async function loadAircraftDirectory(selectedRegistration) {
        const planSelect = $("#planForm").elements.aircraftRegistration;
        const stationForm = $("#aircraftStationForm");
        try {
            const data = await request("/platform/route-centre/fleet", {}, "admin");
            aircraftDirectory = Array.isArray(data.fleet) ? data.fleet : [];
            routeStartAirports = new Set(Array.isArray(data.airports) ? data.airports : []);
            const selectedPlan = selectedRegistration || planSelect.value;
            planSelect.replaceChildren(node("option", "", "Not bound — excluded from generated assignments"));
            aircraftDirectory.forEach((aircraft) => {
                if (!aircraft.registration) return;
                const option = node("option", "", aircraft.registration + " · " + (aircraft.aircraftType || "type not verified") +
                    " · " + (aircraft.positionStatus === "available" ? (aircraft.currentAirport || "station not set") : aircraft.positionStatus));
                option.value = aircraft.registration;
                planSelect.appendChild(option);
            });
            if (selectedPlan) planSelect.value = selectedPlan;

            if (stationForm) {
                const stationSelect = stationForm.elements.registration;
                const selectedStation = selectedRegistration || stationSelect.value;
                stationSelect.replaceChildren(node("option", "", "Choose an observed aircraft"));
                aircraftDirectory.forEach((aircraft) => {
                    const option = node("option", "", aircraft.registration + " · " + (aircraft.aircraftType || "type not verified"));
                    option.value = aircraft.registration;
                    stationSelect.appendChild(option);
                });
                if (selectedStation) stationSelect.value = selectedStation;

                const airportSelect = stationForm.elements.currentIcao;
                const selectedAirport = airportSelect.value;
                airportSelect.replaceChildren(node("option", "", "Choose airport"));
                (Array.isArray(data.airports) ? data.airports : []).forEach((airport) => {
                    airportSelect.appendChild(new Option(airport, airport));
                });
                if (selectedAirport) airportSelect.value = selectedAirport;
            }
            renderAircraftStations();
            const selectedAircraft = aircraftDirectory.find(aircraft => aircraft.registration === (selectedRegistration || (stationForm && stationForm.elements.registration.value)));
            if (selectedAircraft) fillAircraftStationForm(selectedAircraft);
        } catch (error) {
            planSelect.replaceChildren(node("option", "", "Aircraft directory unavailable: " + error.message));
            const list = $("#aircraftStationList");
            if (list) list.replaceChildren(node("div", "ops-empty", error.message));
        }
    }

    function wireAircraftStationForm() {
        const form = $("#aircraftStationForm");
        if (!form) return;
        form.elements.status.addEventListener("change", syncAircraftStationRequirements);
        form.elements.registration.addEventListener("change", () => {
            const aircraft = aircraftDirectory.find(item => item.registration === form.elements.registration.value);
            if (aircraft) fillAircraftStationForm(aircraft);
        });
        form.addEventListener("submit", async (event) => {
            event.preventDefault();
            const registration = form.elements.registration.value;
            if (!registration) {
                setStatus($("#aircraftStationStatus"), "Select an observed aircraft registration first.", true);
                return;
            }
            const fields = new FormData(form);
            const body = {
                aircraftType: fields.get("aircraftType"),
                currentIcao: fields.get("currentIcao"),
                status: fields.get("status"),
                notes: fields.get("notes")
            };
            const button = $("#saveAircraftStationButton");
            button.disabled = true;
            setStatus($("#aircraftStationStatus"), "Saving the verified aircraft station…");
            try {
                const data = await request("/platform/route-centre/fleet/" + encodeURIComponent(registration), {
                    method: "PUT", body: JSON.stringify(body)
                }, "admin");
                setStatus($("#aircraftStationStatus"), data.message || "Aircraft station saved.");
                await loadAircraftDirectory(registration);
            } catch (error) {
                setStatus($("#aircraftStationStatus"), error.message, true);
            } finally {
                button.disabled = false;
            }
        });
        $("#refreshAircraftStations").addEventListener("click", async () => {
            const button = $("#refreshAircraftStations");
            button.disabled = true;
            button.textContent = "Refreshing…";
            try {
                await loadAircraftDirectory(form.elements.registration.value);
                setStatus($("#aircraftStationStatus"), "Aircraft station list refreshed.");
            } catch (error) {
                setStatus($("#aircraftStationStatus"), error.message, true);
            } finally {
                button.disabled = false;
                button.textContent = "Refresh aircraft";
            }
        });
        syncAircraftStationRequirements();
    }

    async function loadStaffPlans() {
        const root = $("#staffPlanList");
        try {
            const data = await request("/platform/operations/flight-plans", {}, "admin");
            root.replaceChildren();
            if (!(data.plans || []).length) {
                root.appendChild(node("div", "ops-empty", "No flight plans have been created."));
                return;
            }
            data.plans.forEach((plan) => {
                const row = node("div", "ops-staff-plan");
                const info = node("div");
                info.append(
                    node("strong", "", plan.flight_number + " · " + plan.departure_icao + " → " + plan.arrival_icao),
                    node("small", "", dateTime(plan.scheduled_departure) + " · " + Number(plan.pilot_count || 0) + " / " + Number(plan.capacity || 1) + " pilots · " + (plan.aircraft_registration || "No aircraft registration") + " · " + (plan.pilot_name || "No lead pilot") + " · " + (plan.published ? "Published" : "Draft"))
                );
                const actions = node("div", "ops-staff-plan-actions");
                const edit = node("button", "", "Edit");
                edit.type = "button";
                edit.addEventListener("click", () => fillPlanForm(plan));
                const cancel = node("button", "danger", "Cancel");
                cancel.type = "button";
                cancel.disabled = plan.status === "cancelled";
                cancel.addEventListener("click", async () => {
                    if (!window.confirm("Cancel " + plan.flight_number + "? The plan will be unpublished and retained for the audit trail.")) return;
                    try {
                        await request("/platform/operations/flight-plans/" + plan.id, { method: "DELETE" }, "admin");
                        await loadAircraftDirectory();
                await loadStaffPlans();
                        await loadSummary();
                    } catch (error) {
                        window.alert(error.message);
                    }
                });
                actions.append(edit, cancel);
                row.append(info, actions);
                root.appendChild(row);
            });
        } catch (error) {
            root.replaceChildren(node("div", "ops-empty", error.message));
        }
    }

    function fillPlanForm(plan) {
        editingPlanId = Number(plan.id);
        const form = $("#planForm");
        form.elements.flightNumber.value = plan.flight_number || "";
        form.elements.aircraft.value = plan.aircraft || "";
        form.elements.aircraftRegistration.value = plan.aircraft_registration || "";
        form.elements.departureIcao.value = plan.departure_icao || "";
        form.elements.arrivalIcao.value = plan.arrival_icao || "";
        const date = new Date(plan.scheduled_departure);
        form.elements.scheduledDeparture.value = Number.isNaN(date.getTime()) ? "" : new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
        form.elements.estimatedDurationMinutes.value = plan.estimated_duration_minutes || 60;
        form.elements.callsign.value = plan.callsign || "";
        form.elements.capacity.value = plan.capacity || 1;
        form.elements.status.value = plan.status || "planned";
        form.elements.notes.value = plan.notes || "";
        form.elements.published.checked = plan.published === true;
        $("#planFormTitle").textContent = "Edit flight plan";
        $("#savePlanButton").textContent = "Save changes";
        $("#cancelPlanEdit").hidden = false;
        $("#planForm").scrollIntoView({ behavior: "smooth", block: "center" });
    }

    function resetPlanForm() {
        editingPlanId = null;
        $("#planForm").reset();
        $("#planForm").elements.estimatedDurationMinutes.value = 90;
        $("#planForm").elements.capacity.value = 1;
        $("#planForm").elements.aircraftRegistration.value = "";
        $("#planForm").elements.status.value = "planned";
        $("#planForm").elements.published.checked = true;
        $("#planFormTitle").textContent = "Publish a flight plan";
        $("#savePlanButton").textContent = "Publish flight plan";
        $("#cancelPlanEdit").hidden = true;
        setStatus($("#planFormStatus"), "");
    }

    function wirePlanForm() {
        const form = $("#planForm");
        form.addEventListener("submit", async (event) => {
            event.preventDefault();
            const fields = new FormData(form);
            const localDate = fields.get("scheduledDeparture");
            const date = new Date(localDate);
            const body = {
                flightNumber: fields.get("flightNumber"),
                aircraft: fields.get("aircraft"),
                aircraftRegistration: fields.get("aircraftRegistration"),
                departureIcao: fields.get("departureIcao"),
                arrivalIcao: fields.get("arrivalIcao"),
                scheduledDeparture: Number.isNaN(date.getTime()) ? "" : date.toISOString(),
                estimatedDurationMinutes: Number(fields.get("estimatedDurationMinutes")),
                callsign: fields.get("callsign"),
                capacity: Number(fields.get("capacity")),
                status: fields.get("status"),
                notes: fields.get("notes"),
                published: form.elements.published.checked
            };
            const button = $("#savePlanButton");
            button.disabled = true;
            setStatus($("#planFormStatus"), "Saving flight plan…");
            try {
                const path = editingPlanId
                    ? "/platform/operations/flight-plans/" + editingPlanId
                    : "/platform/operations/flight-plans";
                await request(path, { method: editingPlanId ? "PATCH" : "POST", body: JSON.stringify(body) }, "admin");
                setStatus($("#planFormStatus"), editingPlanId ? "Flight plan updated." : "Flight plan published.");
                resetPlanForm();
                await loadStaffPlans();
                await loadSummary();
            } catch (error) {
                setStatus($("#planFormStatus"), error.message, true);
            } finally {
                button.disabled = false;
            }
        });
        $("#cancelPlanEdit").addEventListener("click", resetPlanForm);
        $("#refreshSchedule").addEventListener("click", async () => {
            try { await loadSummary(); } catch (error) { $("#flightPlans").replaceChildren(node("div", "ops-empty", error.message)); }
        });
    }

    async function init() {
        wirePlanForm();
        wireAircraftStationForm();
        try {
            await loadSummary();
        } catch (error) {
            $("#opsStats").replaceChildren(node("div", "ops-empty", error.message));
            $("#flightPlans").replaceChildren(node("div", "ops-empty", "The schedule could not be loaded. Please try again later."));
        }
        await loadStaffWorkspace();
    }

    init();
})();