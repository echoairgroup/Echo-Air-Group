"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "..");
const read = file => fs.readFileSync(path.join(ROOT, file), "utf8");

test("homepage no longer exposes internal image setup instructions or stale launch news", () => {
    const html = read("index.html");
    for (const phrase of [
        "Replace these background URLs",
        "Replace these images with screenshots",
        "Add your own flight screenshot here",
        "A few visual examples for your network",
        "August 8, 2026",
        "July 2026",
        "CUSTOM IMAGE"
    ]) {
        assert.equal(html.toLowerCase().includes(phrase.toLowerCase()), false, phrase);
    }
    assert.match(html, /Explore the <span>Platform\.<\/span>/);
    assert.match(html, /og:title/);
    assert.match(html, /application\/ld\+json/);
});

test("homepage directly uses the shared Routes flight-map renderer", () => {
    const html = read("index.html");
    const mapStyles = read("homepage-map.css");
    const homepageData = read("homepage-data.js");
    const routeRenderer = read("flown-routes.js");

    assert.match(html, /id="eagHomeRecentRoutesMap"/);
    assert.doesNotMatch(html, /flight-map\.html|<iframe[^>]+eagHomeRecentRoutesMap/i);
    assert.ok(html.indexOf('src="flown-routes.js?v=20261215-4"') < html.indexOf('src="homepage-data.js?v=20261215-3"'));
    assert.ok(html.includes('href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css"'));
    assert.ok(routeRenderer.includes("window.EAGFlownRouteMap"));
    assert.ok(routeRenderer.includes('window.L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"'));
    assert.ok(homepageData.includes("window.EAGFlownRouteMap.render"));
    assert.ok(homepageData.includes("renderHomeFlightMap(recentFlights.value)"));
    assert.ok(homepageData.includes("The shared Routes map engine did not load."));
    assert.ok(mapStyles.includes(".home-recent-routes-map .leaflet-container"));
    assert.ok(mapStyles.includes(".home-map-message.home-map-error"));
    assert.equal(homepageData.includes("renderOperationsMap"), false);
});
test("shared Routes map renderer works without the Routes page DOM", async () => {
    const source = read("flown-routes.js");
    const calls = { maps: 0, tiles: 0, lines: 0, markers: 0, fittedBounds: 0 };
    const layer = () => ({
        addTo() { return this; },
        bindPopup() { return this; },
        bindTooltip() { return this; }
    });
    const map = {
        remove() {},
        fitBounds(bounds) { calls.fittedBounds = bounds.length; },
        setView() {},
        invalidateSize() {}
    };
    const window = {
        ECHO_API_URL: "https://example.invalid/api",
        L: {
            map() { calls.maps += 1; return map; },
            tileLayer() { calls.tiles += 1; return layer(); },
            polyline() { calls.lines += 1; return layer(); },
            circleMarker() { calls.markers += 1; return layer(); }
        }
    };
    const document = {
        getElementById() { return null; },
        querySelector() { return null; }
    };
    const airportCsv = [
        '"1","Amsterdam Airport Schiphol","Amsterdam","Netherlands","AMS","EHAM",52.3086,4.7639',
        '"2","Heathrow Airport","London","United Kingdom","LHR","EGLL",51.4700,-0.4543'
    ].join("\\n");
    const ourAirportsCsv = [
        "id,ident,type,name,latitude_deg,longitude_deg,elevation_ft,continent,iso_country,iso_region,municipality,gps_code,iata_code,local_code,home_link,wikipedia_link,keywords,icao_code",
        "1,EHAM,large_airport,Amsterdam Airport Schiphol,52.3086,4.7639,-11,EU,NL,NL-NH,Amsterdam,EHAM,AMS,,,,,EHAM",
        "2,EGLL,large_airport,Heathrow Airport,51.47,-0.4543,83,EU,GB,GB-ENG,London,EGLL,LHR,,,,,EGLL"
    ].join("\\n");
    const context = {
        window,
        document,
        fetch: async url => ({
            ok: true,
            text: async () => String(url).includes("ourairports-data")
                ? ourAirportsCsv
                : airportCsv
        }),
        setTimeout(callback) { callback(); }
    };

    vm.runInNewContext(source, context);
    assert.equal(typeof window.EAGFlownRouteMap?.render, "function");

    const target = { cleared: false, replaceChildren() { this.cleared = true; } };
    await window.EAGFlownRouteMap.render(target, [
        { departure: "EHAM", arrival: "EGLL" }
    ]);

    assert.equal(target.cleared, true);
    assert.equal(calls.maps, 1);
    assert.equal(calls.tiles, 1);
    assert.equal(calls.lines, 1);
    assert.equal(calls.markers, 2);
    assert.equal(calls.fittedBounds, 2);
});

test("Discord homepage status distinguishes a real gateway rate limit", () => {
    const server = read("server.js");
    const platform = read("platform-extension.js");
    const widget = read("platform-live-status.js");

    assert.match(server, /discordRateLimitUntil/);
    assert.match(server, /markDiscordGatewayRateLimited/);
    assert.equal(server.includes("discordPublicGatewayProbeStarted"), false);
    assert.equal(server.includes("https://discord.com/api/v10/gateway"), false);
    assert.match(platform, /label: "Rate limited"/);
    assert.ok(platform.includes("runtime.discordStatusDetail"));
    assert.ok(widget.includes("item.detail"));
});

test("NewSky fleet and Route Centre use the complete airline feed, not only linked pilot accounts", () => {
    const server = read("server.js");
    const platform = read("platform-extension.js");
    const routeCentre = read("route-centre.js");

    assert.match(platform, /CREATE TABLE IF NOT EXISTS newsky_airline_flights/);
    assert.match(platform, /airline_flights_full_synced_at/);

    const syncStart = server.indexOf("async function runAutomaticFlightSync");
    const syncEnd = server.indexOf("async function startAutomaticFlightSync", syncStart);
    assert.ok(syncStart >= 0 && syncEnd > syncStart, "Automatic NewSky sync runner must exist");
    const syncRunner = server.slice(syncStart, syncEnd);
    const allAirlineSave = syncRunner.indexOf("saveNewSkyAirlineFlights(externalFlights)");
    const accountSave = syncRunner.indexOf("importAllFlights(externalFlights)");
    assert.ok(allAirlineSave >= 0, "All airline flights must be saved independently");
    assert.ok(accountSave > allAirlineSave, "Personal account import must happen after the full airline import");
    assert.match(server, /async function saveNewSkyAirlineFlights\(allFlights\)/);
    assert.match(server, /RETURNING \(xmax = 0\) AS inserted",\s*values\s*\)/);

    assert.match(platform, /FROM newsky_airline_flights WHERE \(aircraft_registration IS NOT NULL/);
    assert.match(platform, /FROM newsky_airline_flights f LEFT JOIN users/);
    assert.match(platform, /FROM newsky_airline_flights f/);
    assert.doesNotMatch(routeCentre, /\bFROM flights\b/);
    assert.match(routeCentre, /FROM newsky_airline_flights/);
});

test("Render automatically retries NewSky sync when GitHub scheduled runs are delayed", () => {
    const server = read("server.js");

    assert.match(server, /ENABLE_IN_PROCESS_NEWSKY_SCHEDULER \|\| "true"/);
    assert.match(server, /const renderFallbackDisabled = \["false", "0", "off", "no"\]/);
    assert.match(server, /const lastSyncSucceeded = row\.status === "completed" && !row\.last_error/);
    assert.match(server, /Date\.now\(\) - lastCompleted >= 0 && Date\.now\(\) - lastCompleted <= 45 \* 60 \* 1000/);
    assert.match(server, /GitHub Actions \+ Render fallback/);
    assert.match(server, /INSERT INTO flight_sync_state/);
});

test("Fleet page loads the complete aircraft registration inventory from the NewSky API", () => {
    const html = read("fleet.html");
    const script = read("fleet-center.js");
    const styles = read("fleet-center.css");

    assert.match(html, /id="observedFleetGrid"/);
    assert.match(html, /id="observedFleetSearch"/);
    assert.match(html, /id="observedFleetActivity"/);
    assert.match(script, /\/platform\/fleet/);
    assert.match(script, /aircraft\.registration/);
    assert.match(script, /filterObservedFleet/);
    assert.match(styles, /\.observed-fleet-grid/);
    assert.match(html, /does not confirm that the aircraft is currently operating/i);
});

test("Route Centre publishes NewSky-observed aircraft types rather than a fixed 13-type selector", () => {
    const routeCentre = read("route-centre.js");
    const routeHtml = read("route-centre.html");
    const routeUi = read("route-centre-ui.js");
    const operations = read("operations-center.js");

    assert.match(routeCentre, /function buildAircraftTypeChoices/);
    assert.match(routeCentre, /SELECT DISTINCT UPPER\(BTRIM\(aircraft_type\)\) AS icao_type FROM newsky_airline_flights/);
    assert.match(routeCentre, /aircraftTypes=buildAircraftTypeChoices\(typeRows\.rows\)/);
    assert.match(routeHtml, /Route history and the aircraft at the departure airport must match the same type/i);
    assert.match(routeUi, /aircraftTypes\.filter\(item => usable\.has\(item\.icaoType\)\)/);
    assert.match(operations, /data\.aircraftTypes/);
    assert.doesNotMatch(routeHtml, /Based on the 13 aircraft listed/);
});

test("Route Centre defaults to a usable route search and explains unavailable last-known stations", () => {
    const html = read("route-centre.html");
    const routeCentre = read("route-centre.js");

    assert.match(html, /id="rcRegion"[^>]+value="1"[^>]+Worldwide/);
    assert.match(html, /id="rcLegs"[^>]+value="1"[^>]+1 leg/);
    assert.match(html, /id="rcRegionValue"[^>]*>Worldwide<\/output>/);
    assert.match(html, /id="rcLegsValue"[^>]*>1 leg<\/output>/);
    assert.match(routeCentre, /function buildAircraftFleet\(/);
    assert.match(routeCentre, /function buildAircraftBasedRouteCandidates\(/);
    assert.match(routeCentre, /latest\.arrival_at/);
    assert.match(routeCentre, /This is the best recorded station, not live parking telemetry/);
    assert.doesNotMatch(routeCentre, /latest\.arrival_at>=CURRENT_TIMESTAMP-INTERVAL '72 hours'/);
});

test("Route Centre uses existing NewSky history without waiting on a fresh sync", () => {
    const html = read("route-centre.html");
    const script = read("route-centre-ui.js");
    const routeCentre = read("route-centre.js");

    assert.match(html, /route-centre-ui\.js\?v=20261218-my-echo/);
    assert.match(script, /route-centre\.saved\.v1/);
    assert.doesNotMatch(script, /automaticSyncRetryTimer|needsAutomaticSync|Updating NewSky aircraft data/);
    assert.doesNotMatch(routeCentre, /MAX_AUTOMATIC_SYNC_AGE_MS|needsAutomaticSync/);
    assert.ok(routeCentre.includes("UPPER(BTRIM(aircraft_type))=$1"));
});

test("Route Centre treats recent aircraft as a preference and always falls back to valid history", () => {
    const html = read("route-centre.html");
    const routeCentre = read("route-centre.js");
    const ui = read("route-centre-ui.js");

    assert.match(html, /Every aircraft\.<br><span>Every next route\.<\/span>/);
    assert.match(html, /Older last-known stations remain visible in the register, but they are not proof that an aircraft is still parked there/i);
    assert.match(html, /Only a fresh Operations verification is labelled as confirmed availability/i);
    assert.match(routeCentre, /buildAircraftBasedRouteCandidates\(routeResult\.rows,aircraft/);
    assert.match(routeCentre, /Route Centre will not invent a route or start it at an airport without a matching aircraft/);
    assert.match(ui, /data\.message \|\| "The route has been matched to a recorded aircraft station\."/);
});


test("Route Centre rebuild exposes the full aircraft register and position map", () => {
    const html = read("route-centre.html");
    const routeCentre = read("route-centre.js");
    const ui = read("route-centre-ui.js");
    assert.match(html, /id="rcFleetMap"/);
    assert.match(html, /id="rcFleetList"/);
    assert.match(html, /id="rcFleetSearch"/);
    assert.match(html, /id="rcAircraftType"/);
    assert.match(html, /https:\/\/newsky\.app\/map\/ecv/);
    assert.match(routeCentre, /\/api\/operations\/route-centre\/aircraft/);
    assert.match(routeCentre, /ORDER BY \(f\.dep_time::timestamptz\+f\.duration\*INTERVAL '1 minute'\) DESC/);
    assert.match(ui, /positionFreshness/);
    assert.match(ui, /currentVerification \? "Operations available" : "Last known"/);
    assert.match(ui, /last known station/i);
});

test("team page lists the current published Echo Air Group team", () => {
    const html = read("team.html");
    for (const name of ["Christian Ohms", "Eliaz Törnqvist", "Slaagi", "Tom"]) {
        assert.ok(html.includes(name), "Missing team profile: " + name);
    }
    for (const draftName of ["Alex Morgan", "Jordan Blake", "Sofia Bennett", "Daniel Reed"]) {
        assert.equal(html.includes(draftName), false, "Draft profile remains: " + draftName);
    }
});

test("the original Booking experience remains unchanged by the website redesign", () => {
    const html = read("booking.html");
    for (const sample of ["EAG123ABC", "ECV000", "11 Aug 2026", "12A", "30 minutes before departure"]) {
        assert.equal(html.includes(sample), false, "Sample boarding-pass value remains: " + sample);
    }
    assert.match(html, /<title>Book a Flight — Echo Air Group<\/title>/);
    assert.match(html, /id="passBooking">—<\/strong>/);
    assert.match(html, /id="cardNumber"/);
    assert.doesNotMatch(html, /Flight Planner|booking-planner\.js/);
});

test("redesign preserves the original header and excludes Booking from redesign styles", () => {
    const shell = read("site-shell.js");
    const styles = read("site-redesign.css");
    assert.match(shell, /primaryBrandLogo = "https:\/\/lh3\.googleusercontent\.com\/d\/1pPTawjq1pNmovHej7om3OaZUZgRXScBQ/);
    assert.match(shell, /pageName !== "booking\.html"/);
    assert.doesNotMatch(shell, /nav-more|Flight Planner|groupSecondaryNavigation/);
    assert.doesNotMatch(styles.replaceAll(".container:not(#siteHeader .container)", ""), /#siteHeader|\.nav-more/);
});

test("robots.txt points crawlers to the public sitemap and excludes admin pages", () => {
    const robots = read("robots.txt");
    assert.match(robots, /Sitemap: https:\/\/echoairgroup\.github\.io\/Echo-Air-Group\/sitemap\.xml/);
    assert.match(robots, /Disallow: \/admin\.html/);
    assert.match(robots, /Disallow: \/manager\.html/);
});

test("XML sitemap includes the canonical homepage and core public sections", () => {
    const sitemap = read("sitemap.xml");
    assert.match(sitemap, /<urlset[^>]+xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9"/);
    for (const page of ["/Echo-Air-Group/", "routes.html", "route-centre.html", "fleet.html", "join.html", "liveries.html"]) {
        assert.ok(sitemap.includes(page), "Sitemap is missing " + page);
    }
});

test("relative local HTML, stylesheet, script and image references resolve", () => {
    const htmlFiles = fs.readdirSync(ROOT).filter(file => file.endsWith(".html"));
    const missing = [];

    for (const file of htmlFiles) {
        const html = read(file);
        const attributes = /\b(href|src)=["']([^"']+)["']/gi;
        let match;
        while ((match = attributes.exec(html))) {
            const url = match[2].trim();
            if (!url || url.startsWith("#") || /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(url)) continue;
            const pathname = url.split(/[?#]/, 1)[0];
            if (!pathname) continue;
            let decoded;
            try { decoded = decodeURIComponent(pathname); }
            catch { missing.push(file + " -> " + url + " (invalid URL encoding)"); continue; }
            const target = path.resolve(ROOT, decoded === "/" ? "index.html" : decoded);
            if (!target.startsWith(ROOT + path.sep) && target !== path.join(ROOT, "index.html")) {
                missing.push(file + " -> " + url + " (outside site root)");
            } else if (!fs.existsSync(target)) {
                missing.push(file + " -> " + url);
            }
        }
    }

    assert.deepEqual(missing, [], "Broken local references:\n" + missing.join("\n"));
});


test("Route Centre uses only completed aircraft arrivals and reports NewSky sync health", () => {
    const backend = read("route-centre.js");
    const ui = read("route-centre-ui.js");
    const html = read("route-centre.html");

    assert.ok(backend.includes("INTERVAL '1 minute')<=CURRENT_TIMESTAMP"),
        "Both aircraft positions and route averages must ignore in-progress flights");
    assert.ok(backend.includes("dep_time::timestamptz+duration*INTERVAL '1 minute')<=CURRENT_TIMESTAMP"),
        "Route history averages must only include completed flights");
    assert.ok(backend.includes("pg_input_is_valid(dep_time,'timestamptz')"),
        "Route aggregation must reject invalid flight timestamps");
    assert.ok(backend.includes('olderPositionCount:positions.filter(item=>["aging","stale","very-stale"]'),
        "The older-position total must include the 3–7 day aging category");
    assert.match(ui, /45 \* 60 \* 1000/);
    assert.match(ui, /36 \* 60 \* 60 \* 1000/);
    assert.match(ui, /NewSky sync overdue/);
    assert.match(ui, /    loadFleetMap\(\);\s*if \(showMessage\)/);
    assert.ok(ui.includes("let fleetMapRequestToken = 0"));
    assert.ok(ui.includes("if (token !== fleetMapRequestToken) return;"));
    assert.match(html, /route-centre-ui\.js\?v=20261218-my-echo/);
});


test("homepage fleet cards use locally hosted, full-bleed images and retain licence credits", () => {
    const html = read("index.html");
    const fallback = read("aircraft-fallback.svg");
    const fleetStart = html.indexOf('<section class="fleet-section');
    const finderStart = html.indexOf('<section class="flight-finder', fleetStart);
    assert.ok(fleetStart >= 0 && finderStart > fleetStart, "Homepage fleet section should exist");
    const fleetMarkup = html.slice(fleetStart, finderStart);
    const imageTags = [...fleetMarkup.matchAll(/<img class="fcard-plane-img"[^>]*>/g)].map(match => match[0]);

    assert.equal(imageTags.length, 9, "All nine homepage fleet cards should have a photo");
    for (const tag of imageTags) {
        const source = tag.match(/\bsrc="([^"]+)"/)?.[1];
        assert.ok(source && source.startsWith("assets/homepage/"), "Fleet images must be served from the repository");
        assert.equal(fs.existsSync(path.join(ROOT, source)), true, source);
        assert.match(tag, /loading="lazy"/);
        assert.match(tag, /decoding="async"/);
        assert.match(tag, /alt="Representative /);
    }

    assert.match(html, /\.fcard-plane-img\s*\{[\s\S]*object-fit:\s*cover;/);
    assert.match(html, /\.fcard-plane-img\s*\{[\s\S]*width:\s*100%;[\s\S]*height:\s*100%;/);
    assert.match(html, /image\.classList\.contains\("fcard-plane-img"\)[\s\S]*image\.dataset\.fallbackApplied !== "true"[\s\S]*image\.src = "aircraft-fallback\.svg"/);
    assert.match(html, /class="fleet-photo-credits"/);
    assert.match(html, /CC BY-SA 3\.0/);
    assert.match(html, /CC BY 2\.0/);
    assert.match(html, /CC0 1\.0/);
    assert.match(html, /representative aircraft references/i);
    assert.match(fallback, /<svg[\s\S]*Echo Air Group[\s\S]*<\/svg>/);
});

test("homepage fleet photos cannot be overwritten by legacy one-time fleet workflows", () => {
    const workflows = path.join(ROOT, ".github", "workflows");
    assert.equal(fs.existsSync(path.join(workflows, "fleet-run.yml")), false,
        "The Pages-completion workflow must not rewrite homepage fleet image URLs");
    assert.equal(fs.existsSync(path.join(workflows, "fleet-fix.yml")), false,
        "The push workflow must not rewrite homepage fleet image URLs");
});


test("all visible homepage images are self-hosted and have local source files", () => {
    const html = read("index.html");
    const vendor = read("scripts/vendor-homepage-assets.py");
    const vendorWorkflow = read(".github/workflows/vendor-homepage-assets.yml");
    const ciWorkflow = read(".github/workflows/backend-ci.yml");
    const imageTags = html.match(/<img[\s\S]*?>/g) || [];
    const expectedPhotoFiles = [
        "hero-aircraft.jpg",
        "story-aircraft.jpg",
        "destination-paris.jpg",
        "destination-greece.jpg",
        "destination-london.jpg",
        "destination-worldwide.jpg",
        "gallery-long-haul.jpg",
        "gallery-wing-view.jpg",
        "gallery-cockpit.jpg",
        "gallery-airport-night.jpg",
        "gallery-above-clouds.jpg",
        "aircraft-a320.jpg",
        "aircraft-a321neo.jpg",
        "aircraft-a319.jpg",
        "aircraft-b737-800.jpg",
        "aircraft-b737-max8.jpg",
        "aircraft-b787-8.jpg",
        "aircraft-b777-300er.jpg",
        "aircraft-a350-900.jpg",
        "aircraft-a380-800.jpg"
    ];

    assert.equal(imageTags.length, 21, "Homepage should retain all logo, fleet, story, gallery and social images");
    for (const tag of imageTags) {
        const source = tag.match(/\bsrc="([^"]+)"/)?.[1];
        assert.ok(source, "Every image tag needs a source");
        assert.equal(/^https?:\/\//i.test(source), false, "Image must not be a third-party hotlink: " + source);
        assert.equal(fs.existsSync(path.join(ROOT, source)), true, "Local image file must exist: " + source);
        assert.equal((tag.match(/\salt="/g) || []).length, 1, "Image should have exactly one alt attribute");
        assert.ok((tag.match(/\sloading=/g) || []).length <= 1, "Image should not repeat loading attributes");
    }

    for (const filename of expectedPhotoFiles) {
        assert.ok(vendor.includes('"' + filename + '"'), "Asset downloader must include " + filename);
        assert.equal(fs.existsSync(path.join(ROOT, "assets", "homepage", filename)), true, filename);
    }

    assert.equal(fs.existsSync(path.join(ROOT, "brand-mark.svg")), true);
    assert.match(html, /<link rel="icon" href="https:\/\/lh3\.googleusercontent\.com\/d\/1pPTawjq1pNmovHej7om3OaZUZgRXScBQ=w1920-h913\?v=20261218-2">/);
    assert.doesNotMatch(html, /<link rel="icon"[^>]+brand-mark\.svg/);
    assert.equal(fs.existsSync(path.join(ROOT, "assets", "homepage", "discord-icon.svg")), true);
    assert.equal(fs.existsSync(path.join(ROOT, "assets", "homepage", "tiktok-icon.svg")), true);
    assert.ok(html.includes('url("assets/homepage/hero-aircraft.jpg")'));
    for (const destination of ["paris", "greece", "london", "worldwide"]) {
        assert.ok(html.includes("url('assets/homepage/destination-" + destination + ".jpg')"));
    }

    assert.doesNotMatch(html, /<img[^>]+src="https?:\/\//i);
    assert.doesNotMatch(html, /url\(["']?https?:\/\//i);
    assert.match(html, /\.fcard-plane-img\s*\{[\s\S]*object-fit:\s*cover;/);
    assert.match(html, /\.story-image > img[\s\S]*object-fit:\s*cover/);
    assert.match(html, /class="gallery-photo-credits"/);
    assert.match(html, /homepage-photo/);
    assert.ok(ciWorkflow.includes("python3 scripts/vendor-homepage-assets.py"));
    assert.ok(vendorWorkflow.includes("pages build and deployment"));
    assert.match(vendorWorkflow, /branches:\s*\n\s*- main/, "Image vendoring must also support a direct main-branch trigger");
    assert.ok(vendorWorkflow.includes("github.event_name == 'push'"), "A main push must be able to start the first local image upload");
    assert.ok(vendorWorkflow.includes("actions/deploy-pages@v5"));
});


test("redesign uses live homepage metrics while preserving the original Booking and header", () => {
    const home = read("index.html");
    const booking = read("booking.html");
    const shell = read("site-shell.js");
    const design = read("site-redesign.css");

    for (const metric of ["aircraft", "routes", "flights", "sync"]) {
        assert.ok(home.includes('data-home-stat="' + metric + '"' ), "Homepage is missing dynamic " + metric + " metric");
    }
    assert.doesNotMatch(home, /data-target="100"/);
    assert.match(booking, /<title>Book a Flight — Echo Air Group<\/title>/);
    assert.match(booking, /id="cardNumber"/);
    assert.doesNotMatch(booking, /Flight Planner|booking-planner\.js/);
    assert.match(shell, /primaryBrandLogo = "https:\/\/lh3\.googleusercontent\.com\/d\/1pPTawjq1pNmovHej7om3OaZUZgRXScBQ/);
    assert.match(shell, /pageName !== "booking\.html"/);
    assert.doesNotMatch(shell, /nav-more|Flight Planner|groupSecondaryNavigation/);
    assert.doesNotMatch(design.replaceAll(".container:not(#siteHeader .container)", ""), /#siteHeader|\.nav-more/);
});

test("Neon scale-to-zero is not defeated by frequent health checks or minute polling", () => {
    const server = read("server.js");
    const healthWorkflow = read(".github/workflows/backend-health-check.yml");
    const liveStatus = read("platform-live-status.js");
    const homepageData = read("homepage-data.js");
    const flownRoutes = read("flown-routes.js");

    const livenessStart = server.indexOf('app.get(\n    "/api/liveness"');
    const healthStart = server.indexOf('app.get(\n    "/api/health"', livenessStart);
    assert.ok(livenessStart >= 0 && healthStart > livenessStart, "A dedicated liveness route must exist before database health");
    const livenessRoute = server.slice(livenessStart, healthStart);
    assert.match(livenessRoute, /process\.uptime\(\)/);
    assert.doesNotMatch(livenessRoute, /await query|pool\.query|SELECT 1/i, "Liveness must not connect to Neon");

    assert.match(healthWorkflow, /cron:\s*"17 \*\/6 \* \* \*"/);
    assert.match(healthWorkflow, /\/api\/liveness/);
    assert.doesNotMatch(healthWorkflow, /\/api\/health/);

    for (const [name, source] of [
        ["platform-live-status.js", liveStatus],
        ["homepage-data.js", homepageData],
        ["flown-routes.js", flownRoutes]
    ]) {
        assert.match(source, /15\s*\*\s*60\s*\*\s*1000/, name + " should refresh no more often than every 15 minutes");
        assert.doesNotMatch(source, /setInterval\([^;]*,\s*60000\s*\)/, name + " must not poll the API every minute");
    }
});


test("My Echo is private, personalised and connected to the production pilot APIs", () => {
    const page = read("my-echo.html");
    const script = read("my-echo.js");
    const profileEditor = read("pilot-dashboard-expansion.js");
    const shell = read("site-shell.js");

    assert.match(page, /<title>My Echo/);
    assert.match(page, /name="robots" content="noindex,nofollow"/);
    assert.ok(script.includes("/pilot/dashboard"));
    assert.ok(script.includes("/platform/pilot/profile"));
    assert.ok(script.includes("person.avatarUrl"));
    assert.ok(script.includes("person.bio"));
    assert.ok(script.includes("distanceNm"));
    assert.ok(script.includes("ranking.html#pilot-profile-settings"));
    assert.ok(profileEditor.includes('section.id="pilot-profile-settings"'));
    assert.ok(shell.includes('link.href = "my-echo.html"'));
    assert.ok(shell.includes('link.textContent = "My Echo"'));
    assert.doesNotMatch(page + script + shell, /My EAG|my-eag\.html/);
});

test("Flight Passport privacy and aircraft detail records use imported NewSky data", () => {
    const passportPage = read("flight-passport.html");
    const passportScript = read("flight-passport.js");
    const sharedRouteMap = read("flown-routes.js");
    const aircraftPage = read("aircraft.html");
    const aircraftScript = read("aircraft.js");
    const fleetScript = read("fleet-center.js");
    const experienceApi = read("pilot-experience.js");
    const airportApi = read("platform-extension.js");
    const server = read("server.js");

    assert.match(passportPage, /id="flightPassportMap"/);
    assert.match(passportPage, /name="robots" content="noindex,nofollow"/);
    assert.ok(passportScript.includes("/pilot/passport"));
    assert.ok(passportScript.includes("/pilot/passport/visibility"));
    assert.match(passportPage, /flown-routes\.js/);
    assert.ok(passportScript.includes("window.EAGFlownRouteMap"));
    assert.ok(passportScript.includes("renderer.render"));
    assert.ok(passportScript.includes("const routeRecords=routeStats.map"));
    assert.ok(passportScript.includes("mappedRoutes+\" of \"+totalRoutes"));
    assert.ok(sharedRouteMap.includes("loadAirports:codes"));
    assert.ok(sharedRouteMap.includes("bindTooltip(code+"));
    assert.ok(sharedRouteMap.includes("ourairports-data/main/airports.csv"));
    assert.ok(sharedRouteMap.includes("openflights/master/data/airports.dat"));
    assert.ok(sharedRouteMap.includes("unmappedRoutes:pairs.size-mappedRoutes"));
    assert.ok(passportScript.includes("passportAirportDirectory"));
    assert.ok(passportScript.includes("passportDetailMetrics"));
    assert.ok(passportScript.includes("renderAnalytics"));
    assert.ok(experienceApi.includes("averageDurationMinutes"));
    assert.ok(experienceApi.includes("averageDistanceNm"));
    assert.ok(experienceApi.includes("airports: airportRows"));
    assert.ok(experienceApi.includes("routes: routes.rows"));
    assert.doesNotMatch(experienceApi, /LIMIT 350/);
    assert.ok(airportApi.includes("municipality"));
    assert.ok(airportApi.includes("country:"));
    assert.match(aircraftPage, /id="aircraftHistory"/);
    assert.ok(aircraftScript.includes("/platform/fleet/"));
    assert.ok(aircraftScript.includes("positionNotice"));
    assert.ok(fleetScript.includes('aircraft.html?registration='));
    assert.ok(experienceApi.includes("flight_passport_public"));
    assert.ok(experienceApi.includes("FROM newsky_airline_flights"));
    assert.ok(server.includes('require("./pilot-experience")'));
    assert.ok(server.includes("registerPilotExperienceRoutes(app"));
    assert.ok(server.includes("initializePilotExperienceSchema(query)"));
});

test("Route Centre cloud collections and revocable share links are connected to the pilot account", () => {
    const html = read("route-centre.html");
    const script = read("route-centre-ui.js");
    const sharedPage = read("saved-route.html");
    const sharedScript = read("shared-route.js");
    const css = read("route-centre.css");

    assert.match(html, /id="rcCollectionFilter"/);
    assert.match(html, /id="rcSaveCollection"/);
    assert.match(html, /id="rcNewCollectionForm"/);
    assert.ok(script.includes("/pilot/route-library"));
    assert.ok(script.includes("/pilot/saved-routes"));
    assert.ok(script.includes("/pilot/route-collections"));
    assert.ok(script.includes("Disable link"));
    assert.ok(script.includes("saved-route.html?share="));
    assert.match(sharedPage, /id="sharedRouteLegs"/);
    assert.ok(sharedScript.includes("/shared/routes/"));
    assert.ok(css.includes(".rc-library-tools"));
    assert.doesNotMatch(html, /Saved locally in this browser on this device/);
});
