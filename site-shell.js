/* Shared Echo Air Group navigation and page-shell behavior. */
(() => {
    "use strict";

    const siteHeader = document.getElementById("siteHeader");
    const mobileNav = document.getElementById("mobileNav");
    const menuButton = document.getElementById("menuButton");
    const pageName = (window.location.pathname.split("/").pop() || "index.html").toLowerCase();
    const isPreviewHost = /\.onrender\.com$/i.test(window.location.hostname);

    const redesignStyles = document.createElement("link");
    redesignStyles.rel = "stylesheet";
    redesignStyles.href = "site-redesign.css?v=20261218-full-preview";
    document.head.appendChild(redesignStyles);

    // Keep site branding self-hosted so headers and footers do not depend on temporary image hosts.
    const primaryBrandLogo = "brand-mark.svg";
    const fallbackBrandLogo = "echo-air-group-logo.svg";

    document.querySelectorAll("#siteHeader .brand-logo, footer .brand-logo").forEach((image) => {
        image.alt = "Echo Air Group logo";
        image.hidden = false;
        image.onerror = () => {
            image.onerror = null;
            image.src = fallbackBrandLogo;
        };
        image.src = primaryBrandLogo;
    });

    document.querySelectorAll('link[rel~="icon"]').forEach((iconLink) => {
        iconLink.href = "brand-mark.svg";
        iconLink.type = "image/svg+xml";
    });

    document.querySelectorAll("footer .footer-social a").forEach((link) => {
        const image = link.querySelector("img");
        if (!image) return;
        const href = (link.href || "").toLowerCase();
        if (href.includes("discord")) image.src = "assets/homepage/discord-icon.svg";
        if (href.includes("tiktok")) image.src = "assets/homepage/tiktok-icon.svg";
        image.alt = "";
    });

    const activePage = {
        "manager.html": "join.html",
        "pilot.html": "ranking.html",
        "server.html": "ranking.html"
    }[pageName] || pageName;

    // Add the Livery Library to shared navigation and footers across the website.
    function ensureLiveriesLink(container) {
        if (!container || container.querySelector('a[href="liveries.html"]')) return;

        const link = document.createElement("a");
        link.href = "liveries.html";
        link.textContent = "Liveries";

        const fleetLink = Array.from(container.querySelectorAll("a"))
            .find((item) => (item.getAttribute("href") || "").split("#")[0] === "fleet.html");

        if (fleetLink) {
            fleetLink.insertAdjacentElement("afterend", link);
        } else {
            container.appendChild(link);
        }
    }

    ensureLiveriesLink(document.querySelector("#siteHeader .navlinks"));
    ensureLiveriesLink(document.querySelector("#siteHeader #mobileNav .container"));
    ensureLiveriesLink(document.querySelector("footer .foot-links"));

    // Add Route Centre to the shared navigation while avoiding duplicates on its own page.
    function ensureRouteCentreLink(container) {
        if (!container || container.querySelector('a[href="route-centre.html"]')) return;
        const link = document.createElement("a");
        link.href = "route-centre.html";
        link.textContent = "Route Centre";
        const fleetLink = Array.from(container.querySelectorAll("a"))
            .find((item) => (item.getAttribute("href") || "").split("#")[0] === "fleet.html");
        if (fleetLink) fleetLink.insertAdjacentElement("afterend", link);
        else container.appendChild(link);
    }

    ensureRouteCentreLink(document.querySelector("#siteHeader .navlinks"));
    ensureRouteCentreLink(document.querySelector("#siteHeader #mobileNav .container"));
    ensureRouteCentreLink(document.querySelector("footer .foot-links"));

    // Homepage section links should work from every page.
    if (pageName !== "index.html") {
        document.querySelectorAll('a[href="#news"], a[href="#operations"], a[href="#faq"]').forEach((link) => {
            link.setAttribute("href", "index.html" + link.getAttribute("href"));
        });
    }


    // Keep the main navigation focused. Secondary destinations live in one accessible More menu.
    function groupSecondaryNavigation(container) {
        if (!container || container.querySelector(".nav-more")) return;
        const secondaryPages = new Set([
            "team.html", "join.html", "manual.html", "contact.html",
            "academy.html", "ranking.html", "booking.html"
        ]);
        const secondaryLinks = Array.from(container.querySelectorAll(":scope > a")).filter((link) => {
            const href = (link.getAttribute("href") || "").split("#")[0].toLowerCase();
            return secondaryPages.has(href);
        });
        if (!secondaryLinks.length) return;

        const details = document.createElement("details");
        details.className = "nav-more";
        const summary = document.createElement("summary");
        summary.innerHTML = '<span>More</span><span class="nav-more-chevron" aria-hidden="true">⌄</span>';
        const panel = document.createElement("div");
        panel.className = "nav-more-panel";
        secondaryLinks.forEach((link) => panel.appendChild(link));
        details.append(summary, panel);
        container.appendChild(details);
    }

    groupSecondaryNavigation(document.querySelector("#siteHeader .navlinks"));

    // This page plans from real flown routes; it does not sell tickets.
    document.querySelectorAll('a[href="booking.html"]').forEach((link) => {
        link.textContent = "Flight Planner";
    });

    // Keep desktop and mobile navigation in sync, including assistive technology.
    document.querySelectorAll("#siteHeader .navlinks a, #siteHeader #mobileNav a").forEach((link) => {
        const rawHref = link.getAttribute("href") || "";
        const pageHref = rawHref.split("#")[0];
        const targetPage = pageHref.split("/").pop().toLowerCase() || "index.html";
        const isActive = !rawHref.includes("#") && targetPage === activePage;

        link.classList.toggle("active", isActive);

        if (isActive) {
            link.setAttribute("aria-current", "page");
        } else {
            link.removeAttribute("aria-current");
        }
    });

    function closeMenu(restoreFocus = false) {
        if (mobileNav) mobileNav.classList.remove("open");

        if (menuButton) {
            menuButton.setAttribute("aria-expanded", "false");
            menuButton.setAttribute("aria-label", "Open navigation menu");
            menuButton.textContent = "☰";

            if (restoreFocus) menuButton.focus();
        }

        document.body.classList.remove("menu-open");
    }

    window.toggleMenu = function toggleMenu() {
        if (!mobileNav || !menuButton) return;

        const isOpen = mobileNav.classList.toggle("open");
        menuButton.setAttribute("aria-expanded", String(isOpen));
        menuButton.setAttribute("aria-label", isOpen ? "Close navigation menu" : "Open navigation menu");
        menuButton.textContent = isOpen ? "×" : "☰";
        document.body.classList.toggle("menu-open", isOpen);
    };

    if (mobileNav) {
        mobileNav.querySelectorAll("a").forEach((link) => {
            link.addEventListener("click", () => closeMenu());
        });
    }

    document.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && mobileNav?.classList.contains("open")) {
            closeMenu(true);
        }
    });

    // Keep the navigation available while scrolling; never hide it on downward scroll.
    function updateHeader() {
        if (!siteHeader) return;
        siteHeader.classList.toggle("scrolled", window.scrollY > 10);
        siteHeader.classList.remove("hide-on-scroll");
    }

    window.addEventListener("scroll", updateHeader, { passive: true });
    window.addEventListener("resize", () => {
        if (window.innerWidth > 1400) closeMenu();
    }, { passive: true });
    updateHeader();

    // Tracking and consent tools are intentionally disabled on the isolated preview host.
    if (!isPreviewHost) {
    // Install the shared WebControl tracker on every page that uses this site shell.
    // The homepage has a static copy as a fallback; this check prevents duplicate loading.
    const webControlSiteId = "12700946-2cf0-4a24-9d0f-f0fa1e719d7f";
    const webControlSiteKey = "fTb4Bh6XGwu__sPhSwlJ36WIt1MuQTBe";
    if (!document.querySelector('script[data-site-id="' + webControlSiteId + '"][src*="webcontrol-api.onrender.com/tracker.js"]')) {
        const trackerScript = document.createElement("script");
        trackerScript.src = "https://webcontrol-api.onrender.com/tracker.js";
        trackerScript.async = false;
        trackerScript.dataset.siteId = webControlSiteId;
        trackerScript.dataset.siteKey = webControlSiteKey;
        trackerScript.dataset.consentManaged = "external";
        trackerScript.dataset.webcontrolTracker = "true";
        document.body.appendChild(trackerScript);
    }

    // GoatCounter provides basic page-view statistics without cookies or a persistent browser ID.
    // Install it through the shared shell so every Echo Air Group page is counted consistently.
    const goatCounterEndpoint = "https://christianohms.goatcounter.com/count";
    if (
        !document.querySelector('script[data-eag-goatcounter="true"]') &&
        !document.querySelector('script[data-goatcounter="' + goatCounterEndpoint + '"]')
    ) {
        const goatCounterScript = document.createElement("script");
        goatCounterScript.src = "https://gc.zgo.at/count.js";
        goatCounterScript.async = true;
        goatCounterScript.dataset.goatcounter = goatCounterEndpoint;
        goatCounterScript.dataset.eagGoatcounter = "true";
        document.head.appendChild(goatCounterScript);
    }

    // Load shared privacy controls only when they are not already present on the page.
    if (!document.querySelector('link[data-eag-cookie-styles], link[href$="cookie-consent.css"]')) {
        const consentStyles = document.createElement("link");
        consentStyles.rel = "stylesheet";
        consentStyles.href = "cookie-consent.css";
        consentStyles.dataset.eagCookieStyles = "true";
        document.head.appendChild(consentStyles);
    }

    if (!document.querySelector('script[data-eag-cookie-script], script[src$="cookie-consent.js"]')) {
        const consentScript = document.createElement("script");
        consentScript.src = "cookie-consent.js";
        consentScript.dataset.eagCookieScript = "true";
        document.body.appendChild(consentScript);
    }
    }

    if (isPreviewHost) {
        document.querySelectorAll('form[action^="https://formsubmit.co"], form[action*="forminit"]').forEach((form) => {
            form.addEventListener("submit", (event) => {
                event.preventDefault();
                event.stopImmediatePropagation();
                let note = form.querySelector(".eag-preview-form-note");
                if (!note) {
                    note = document.createElement("p");
                    note.className = "eag-preview-form-note";
                    note.setAttribute("role", "status");
                    form.appendChild(note);
                }
                note.textContent = "Form submissions are disabled in this preview. Use the live website for real applications and messages.";
            }, true);
        });
    }
})();
