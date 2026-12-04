/* Echo Air Group — live livery catalogue and direct file downloads */
(() => {
    "use strict";
    const API_BASE = "https://echo-air-group-api.onrender.com/api";
    const grid = document.getElementById("liveryGrid");
    const search = document.getElementById("liverySearch");
    const count = document.getElementById("liveryResultCount");
    const empty = document.getElementById("liveryEmpty");
    const loading = document.getElementById("liveryLoading");
    const filters = Array.from(document.querySelectorAll(".livery-filter"));
    if (!grid || !search || !count || !empty) return;

    let aircraft = [];
    let liveries = [];
    let activeSimulator = "all";

    const simulatorNames = {
        msfs2020: "Microsoft Flight Simulator 2020",
        msfs2024: "Microsoft Flight Simulator 2024",
        xplane: "X-Plane"
    };

    function formatBytes(value) {
        const bytes = Number(value || 0);
        if (!Number.isFinite(bytes) || bytes <= 0) return "File size unavailable";
        const units = ["B", "KB", "MB", "GB", "TB"];
        const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
        return (bytes / Math.pow(1024, index)).toFixed(index > 1 ? 2 : 0) + " " + units[index];
    }

    function make(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    }

    function createPlaneSvg() {
        const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        svg.setAttribute("viewBox", "0 0 620 220");
        svg.setAttribute("aria-hidden", "true");
        const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
        path.setAttribute("d", "M28 105 232 105 330 74 468 74 574 96 590 108 574 120 468 142 330 142 232 111 80 111 28 126 12 116Z M249 104 320 22 357 22 331 105 M249 112 320 194 357 194 331 112");
        svg.appendChild(path);
        return svg;
    }

    function makeAircraftTile(item, files) {
        const card = make("article", "livery-aircraft-tile");
        card.dataset.search = [
            item.name, item.manufacturer, item.addon_name, item.description,
            ...files.flatMap(file => [file.display_name, file.filename, file.registration, simulatorNames[file.simulator]])
        ].join(" ").toLowerCase();

        const visual = make("div", "livery-aircraft-visual");
        if (item.image_url) {
            const image = make("img", "livery-aircraft-image");
            image.src = item.image_url;
            image.alt = item.name + " aircraft";
            image.loading = "lazy";
            image.addEventListener("error", () => {
                image.remove();
                visual.appendChild(createPlaneSvg());
                visual.classList.add("image-fallback");
            }, { once: true });
            visual.appendChild(image);
        } else {
            visual.classList.add("image-fallback");
            visual.appendChild(createPlaneSvg());
        }
        const visualLabel = make("span", "livery-aircraft-visual-label", "ECHO AIR GROUP · LIVERY COLLECTION");
        visual.appendChild(visualLabel);
        card.appendChild(visual);

        const body = make("div", "livery-aircraft-body");
        const maker = [item.manufacturer, item.addon_name].filter(Boolean).join(" · ");
        body.appendChild(make("span", "livery-aircraft-maker", maker || "Aircraft livery collection"));
        body.appendChild(make("h3", "livery-aircraft-title", item.name));
        if (item.description) body.appendChild(make("p", "livery-aircraft-description", item.description));

        const fileList = make("div", "livery-aircraft-files");
        files.forEach(file => {
            const row = make("article", "livery-download-row");
            row.dataset.simulator = file.simulator;
            row.dataset.search = [
                file.display_name, file.registration, file.filename, simulatorNames[file.simulator]
            ].join(" ").toLowerCase();

            const details = make("div", "livery-download-details");
            const label = file.display_name + (file.registration ? " · " + file.registration : "");
            details.appendChild(make("strong", "livery-download-name", label));
            const meta = [
                simulatorNames[file.simulator] || file.simulator,
                file.filename,
                formatBytes(file.size_bytes)
            ].filter(Boolean).join(" · ");
            details.appendChild(make("span", "livery-download-meta", meta));

            const download = make("a", "livery-download", "Download");
            download.href = API_BASE + "/liveries/" + encodeURIComponent(file.id) + "/download";
            download.setAttribute("aria-label", "Download " + file.display_name);
            download.setAttribute("rel", "nofollow");
            const arrow = make("span", "", "↓");
            arrow.setAttribute("aria-hidden", "true");
            download.appendChild(arrow);
            row.append(details, download);
            fileList.appendChild(row);
        });
        body.appendChild(fileList);
        card.appendChild(body);
        return card;
    }

    function render() {
        grid.replaceChildren();
        const query = search.value.trim().toLowerCase();
        let visibleFiles = 0;
        let visibleAircraft = 0;

        aircraft.forEach(item => {
            const files = liveries.filter(file => String(file.aircraft_id) === String(item.id));
            const card = makeAircraftTile(item, files);
            const rows = Array.from(card.querySelectorAll(".livery-download-row"));
            let cardVisibleFiles = 0;

            rows.forEach(row => {
                const simulatorMatches = activeSimulator === "all" || row.dataset.simulator === activeSimulator;
                const textMatches = !query || card.dataset.search.includes(query) || row.dataset.search.includes(query);
                const visible = simulatorMatches && textMatches;
                row.hidden = !visible;
                if (visible) cardVisibleFiles += 1;
            });

            const matchesAircraft = !query || card.dataset.search.includes(query);
            if (cardVisibleFiles > 0 && (matchesAircraft || rows.some(row => !row.hidden))) {
                visibleAircraft += 1;
                visibleFiles += cardVisibleFiles;
                grid.appendChild(card);
            }
        });

        count.textContent = visibleFiles + (visibleFiles === 1 ? " livery" : " liveries");
        empty.hidden = visibleFiles !== 0;
        empty.querySelector("strong").textContent = liveries.length
            ? "No matching liveries found."
            : "No liveries have been published yet.";
        empty.querySelector("span").textContent = liveries.length
            ? "Try another search or simulator filter."
            : "The Echo Air Group team will add aircraft and files here.";
        if (loading) loading.hidden = true;
        grid.dataset.aircraftCount = String(visibleAircraft);
    }

    async function loadCatalogue() {
        try {
            const response = await fetch(API_BASE + "/liveries", { cache: "no-store" });
            if (!response.ok) throw new Error("The livery library could not be loaded (HTTP " + response.status + ").");
            const data = await response.json();
            aircraft = Array.isArray(data.aircraft) ? data.aircraft : [];
            liveries = Array.isArray(data.liveries) ? data.liveries : [];
            render();
        } catch (error) {
            if (loading) loading.textContent = "The livery library is temporarily unavailable. Please refresh the page.";
            empty.hidden = false;
            empty.querySelector("strong").textContent = "Unable to load liveries.";
            empty.querySelector("span").textContent = error.message;
            count.textContent = "Unavailable";
        }
    }

    filters.forEach(button => {
        button.addEventListener("click", () => {
            activeSimulator = button.dataset.filter || "all";
            filters.forEach(item => {
                const active = item === button;
                item.classList.toggle("active", active);
                item.setAttribute("aria-pressed", String(active));
            });
            render();
        });
    });
    search.addEventListener("input", render);
    document.querySelectorAll("[data-current-year]").forEach(item => {
        item.textContent = String(new Date().getFullYear());
    });

    void loadCatalogue();
})();
