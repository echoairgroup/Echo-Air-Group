/* Echo Air Group Fleet Center */
(() => {
    "use strict";

    const OBSERVED_TYPE_LABELS = {
        A20N:"Airbus A320neo", A319:"Airbus A319", A320:"Airbus A320", A321:"Airbus A321",
        A21N:"Airbus A321neo", A333:"Airbus A330-300", A339:"Airbus A330-900neo", A359:"Airbus A350-900",
        A388:"Airbus A380-800", B737:"Boeing 737-700", B738:"Boeing 737-800", B38M:"Boeing 737 MAX 8",
        B752:"Boeing 757-200", B772:"Boeing 777-200", B77L:"Boeing 777-200LR", B77W:"Boeing 777-300ER",
        B788:"Boeing 787-8", B789:"Boeing 787-9", CRJ7:"Bombardier CRJ-700", E190:"Embraer E190", SF34:"Saab 340B"
    };

    const observedGrid = document.getElementById("observedFleetGrid");
    const observedSummary = document.getElementById("observedFleetSummary");
    const observedCount = document.getElementById("observedFleetResultCount");
    const observedSearch = document.getElementById("observedFleetSearch");
    const observedActivity = document.getElementById("observedFleetActivity");
    let observedAircraft = [];

    function observedDate(value) {
        if (!value) return "Date not supplied";
        const date = new Date(value);
        return Number.isNaN(date.getTime())
            ? "Date not supplied"
            : date.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
    }

    function metric(label, value) {
        const wrapper = document.createElement("div");
        wrapper.className = "observed-aircraft-metric";
        const caption = document.createElement("span");
        caption.textContent = label;
        const strong = document.createElement("strong");
        strong.textContent = String(value);
        wrapper.append(caption, strong);
        return wrapper;
    }

    function renderObservedCard(aircraft) {
        const registration = String(aircraft.registration || "").trim();
        const code = String(aircraft.aircraftType || "").trim().toUpperCase();
        const typeName = OBSERVED_TYPE_LABELS[code] || (code ? "ICAO type " + code : "Aircraft type not supplied");
        const flights30d = Number(aircraft.flights30d) || 0;
        const card = document.createElement("article");
        card.className = "observed-aircraft-card";

        const top = document.createElement("div");
        top.className = "observed-aircraft-card-top";
        const title = document.createElement(registration ? "a" : "strong");
        title.className = "observed-aircraft-registration";
        title.textContent = registration || String(aircraft.name || "Registration not recorded");
        if (registration) {
            title.href = "aircraft.html?registration=" + encodeURIComponent(registration);
            title.setAttribute("aria-label", "View recorded flight history for " + registration);
            title.style.color = "inherit";
            title.style.textDecoration = "none";
        }
        const activity = document.createElement("span");
        activity.className = "observed-aircraft-activity" + (flights30d > 0 ? "" : " is-older");
        activity.textContent = flights30d > 0 ? "Flown in 30 days" : "No flight in 30 days";
        top.append(title, activity);

        const type = document.createElement("p");
        type.className = "observed-aircraft-type";
        type.textContent = typeName + (code ? " · " + code : "");

        const metrics = document.createElement("div");
        metrics.className = "observed-aircraft-metrics";
        metrics.append(
            metric("Total recorded flights", Number(aircraft.totalFlights || 0).toLocaleString("en-GB")),
            metric("Flights · 30 days", flights30d.toLocaleString("en-GB")),
            metric("Last recorded flight", observedDate(aircraft.lastFlightAt)),
            metric("Common departure · 180d", aircraft.homeBase || "No recent airport data")
        );

        card.append(top, type, metrics);
        return card;
    }

    function filterObservedFleet() {
        if (!observedGrid) return;
        const query = String(observedSearch && observedSearch.value || "").trim().toLowerCase();
        const activity = String(observedActivity && observedActivity.value || "all");
        const visible = observedAircraft.filter(aircraft => {
            const code = String(aircraft.aircraftType || "").toUpperCase();
            const label = OBSERVED_TYPE_LABELS[code] || code;
            const searchable = [
                aircraft.registration, aircraft.name, code, label, aircraft.homeBase
            ].join(" ").toLowerCase();
            const matchesQuery = !query || searchable.includes(query);
            const flights30d = Number(aircraft.flights30d) || 0;
            const matchesActivity = activity === "all" ||
                (activity === "recent" && flights30d > 0) ||
                (activity === "older" && flights30d === 0);
            return matchesQuery && matchesActivity;
        });

        observedGrid.replaceChildren();
        if (!visible.length) {
            const empty = document.createElement("div");
            empty.className = "observed-fleet-empty";
            empty.textContent = observedAircraft.length
                ? "No recorded aircraft match these filters."
                : "No registered aircraft were returned by the NewSky flight-history service.";
            observedGrid.appendChild(empty);
        } else {
            const fragment = document.createDocumentFragment();
            visible.forEach(aircraft => fragment.appendChild(renderObservedCard(aircraft)));
            observedGrid.appendChild(fragment);
        }
        if (observedCount) {
            observedCount.textContent = "Showing " + visible.length + " of " + observedAircraft.length + " NewSky records";
        }
    }

    async function loadObservedFleet() {
        if (!observedGrid) return;
        observedGrid.replaceChildren();
        const loading = document.createElement("div");
        loading.className = "observed-fleet-loading";
        loading.textContent = "Loading aircraft from NewSky flight history…";
        observedGrid.appendChild(loading);
        if (observedSummary) observedSummary.textContent = "Connecting to NewSky history…";
        if (observedCount) observedCount.textContent = "Loading records…";

        const apiBase = String(window.ECHO_API_URL || "https://echo-air-group-api.onrender.com/api").replace(/\/+$/, "");
        try {
            const response = await fetch(apiBase + "/platform/fleet", {
                method: "GET",
                headers: { Accept: "application/json" },
                cache: "no-store"
            });
            let data = {};
            try { data = await response.json(); } catch (_) {}
            if (!response.ok) throw new Error(data.error || "Fleet API returned HTTP " + response.status);
            if (!Array.isArray(data.aircraft)) throw new Error("Fleet API returned an invalid aircraft list.");

            observedAircraft = data.aircraft.slice().sort((a, b) =>
                String(a.registration || a.name || "").localeCompare(String(b.registration || b.name || ""))
            );
            const registrations = Number(data.totals && data.totals.registrationsKnown) ||
                observedAircraft.filter(item => String(item.registration || "").trim()).length;
            const nameOnly = Math.max(0, observedAircraft.length - registrations);
            if (observedSummary) {
                observedSummary.textContent = registrations + " registrations recorded" +
                    (nameOnly ? " · " + nameOnly + " records without a registration" : "") +
                    " · updated from imported NewSky flights";
            }
            filterObservedFleet();
        } catch (error) {
            observedAircraft = [];
            observedGrid.replaceChildren();
            const message = document.createElement("div");
            message.className = "observed-fleet-error";
            const text = document.createElement("p");
            text.textContent = "The NewSky aircraft list could not be loaded: " + error.message;
            const retry = document.createElement("button");
            retry.type = "button";
            retry.className = "observed-fleet-retry";
            retry.textContent = "Retry";
            retry.addEventListener("click", loadObservedFleet);
            message.append(text, retry);
            observedGrid.appendChild(message);
            if (observedSummary) observedSummary.textContent = "Fleet data unavailable";
            if (observedCount) observedCount.textContent = "Unable to load records";
        }
    }

    if (observedSearch) observedSearch.addEventListener("input", filterObservedFleet);
    if (observedActivity) observedActivity.addEventListener("change", filterObservedFleet);
    void loadObservedFleet();

    const cards = Array.from(document.querySelectorAll(".cards > .fcard"));
    const search = document.getElementById("fleetSearch");
    const manufacturer = document.getElementById("fleetManufacturerFilter");
    const mission = document.getElementById("fleetMissionFilter");
    const resultCount = document.getElementById("fleetResultCount");
    if (!cards.length || !search || !manufacturer || !mission) return;

    const normalized = (value) => String(value || "").trim().toLowerCase();
    const dialog = document.createElement("dialog");
    dialog.className = "fleet-dialog";
    dialog.setAttribute("aria-labelledby", "fleetDialogTitle");
    document.body.appendChild(dialog);

    function applyFilters() {
        const query = normalized(search.value);
        const selectedMaker = manufacturer.value;
        const selectedMission = mission.value;
        let shown = 0;

        cards.forEach((card) => {
            const title = card.querySelector("h3");
            const subtitle = card.querySelector(".fcard-sub");
            const badge = card.querySelector(".fcard-badge");
            const specs = card.querySelector(".fcard-specs");
            const searchable = normalized([
                title && title.textContent,
                subtitle && subtitle.textContent,
                badge && badge.textContent,
                specs && specs.textContent
            ].join(" "));

            const makerText = normalized(title && title.textContent);
            const missionText = normalized([
                subtitle && subtitle.textContent,
                badge && badge.textContent
            ].join(" "));
            const matchesQuery = !query || searchable.includes(query);
            const matchesMaker = selectedMaker === "all" || makerText.startsWith(selectedMaker);
            const matchesMission = selectedMission === "all" || missionText.includes(selectedMission);
            const visible = matchesQuery && matchesMaker && matchesMission;

            card.hidden = !visible;
            if (visible) shown++;
        });

        if (resultCount) {
            resultCount.textContent = "Showing " + shown + " of " + cards.length + " aircraft";
        }
    }

    function closeDialog() {
        if (typeof dialog.close === "function" && dialog.open) dialog.close();
    }

    function openDetails(card) {
        const titleNode = card.querySelector("h3");
        const title = titleNode ? titleNode.textContent.trim() : "Aircraft details";
        const imageNode = card.querySelector("img");
        const badgeNode = card.querySelector(".fcard-badge");
        const subtitleNode = card.querySelector(".fcard-sub");
        const specNode = card.querySelector(".fcard-specs");

        dialog.replaceChildren();

        const header = document.createElement("div");
        header.className = "fleet-dialog-header";
        if (imageNode && imageNode.src) {
            const image = document.createElement("img");
            image.className = "fleet-dialog-image";
            image.src = imageNode.src;
            image.alt = imageNode.alt || title;
            image.loading = "eager";
            header.appendChild(image);
        }

        const closeButton = document.createElement("button");
        closeButton.type = "button";
        closeButton.className = "fleet-dialog-close";
        closeButton.setAttribute("aria-label", "Close aircraft details");
        closeButton.textContent = "×";
        closeButton.addEventListener("click", closeDialog);
        header.appendChild(closeButton);

        const heading = document.createElement("div");
        heading.className = "fleet-dialog-header-content";
        const eyebrow = document.createElement("div");
        eyebrow.className = "fleet-dialog-eyebrow";
        eyebrow.textContent = badgeNode ? badgeNode.textContent.trim() : "Echo Air Group Fleet";
        const h2 = document.createElement("h2");
        h2.id = "fleetDialogTitle";
        h2.textContent = title;
        heading.append(eyebrow, h2);
        header.appendChild(heading);

        const body = document.createElement("div");
        body.className = "fleet-dialog-body";
        const subtitle = document.createElement("p");
        subtitle.className = "fleet-dialog-subtitle";
        subtitle.textContent = subtitleNode ? subtitleNode.textContent.trim() : "Aircraft information";
        body.appendChild(subtitle);

        if (specNode) {
            const specs = specNode.cloneNode(true);
            specs.classList.add("fleet-dialog-specs");
            body.appendChild(specs);
        }

        const note = document.createElement("p");
        note.className = "fleet-dialog-note";
        note.textContent = "These specifications are indicative. Exact range, seating, engine options and performance vary by aircraft variant and simulator add-on.";
        body.appendChild(note);

        const actions = document.createElement("div");
        actions.className = "fleet-dialog-actions";
        const bookingLink = document.createElement("a");
        bookingLink.href = "booking.html";
        bookingLink.textContent = "Open flight booking";
        const done = document.createElement("button");
        done.type = "button";
        done.textContent = "Close details";
        done.addEventListener("click", closeDialog);
        actions.append(bookingLink, done);
        body.appendChild(actions);

        dialog.append(header, body);
        if (typeof dialog.showModal === "function") dialog.showModal();
        else dialog.setAttribute("open", "");
    }

    cards.forEach((card) => {
        const info = card.querySelector(".fcard-info");
        if (!info || info.querySelector(".fcard-detail-btn")) return;

        const button = document.createElement("button");
        button.type = "button";
        button.className = "fcard-detail-btn";
        button.textContent = "Explore aircraft →";
        button.addEventListener("click", () => openDetails(card));
        info.appendChild(button);
    });

    dialog.addEventListener("click", (event) => {
        if (event.target === dialog) closeDialog();
    });
    dialog.addEventListener("cancel", () => {
        if (!dialog.open) dialog.removeAttribute("open");
    });
    search.addEventListener("input", applyFilters);
    manufacturer.addEventListener("change", applyFilters);
    mission.addEventListener("change", applyFilters);
    applyFilters();
})();
