/* Shared Echo Air Group navigation and page-shell behavior. */
(() => {
    "use strict";

    const siteHeader = document.getElementById("siteHeader");
    const mobileNav = document.getElementById("mobileNav");
    const menuButton = document.getElementById("menuButton");
    const pageName = (window.location.pathname.split("/").pop() || "index.html").toLowerCase();

    // Use the original photo logo supplied by the site owner.
    // The local wordmark remains only as a fallback if Google rejects the image request.
    const primaryBrandLogo = "https://lh3.googleusercontent.com/d/1pPTawjq1pNmovHej7om3OaZUZgRXScBQ=w1920-h913";
    const fallbackBrandLogo = "echo-air-group-logo.svg?v=20261101-7";

    document.querySelectorAll("#siteHeader .brand-logo, footer .brand-logo").forEach((image) => {
        image.alt = "Echo Air Group logo";
        image.hidden = false;
        image.onerror = () => {
            image.onerror = null;
            image.src = fallbackBrandLogo;
        };
        image.src = primaryBrandLogo;
    });

    const activePage = {
        "manager.html": "join.html",
        "pilot.html": "ranking.html",
        "server.html": "ranking.html"
    }[pageName] || pageName;

    // Keep the main navigation consistent across all public pages.
    function ensureNavigationLink(container, href, label, afterHref) {
        if (!container || container.querySelector('a[href="' + href + '"]')) return;

        const link = document.createElement("a");
        link.href = href;
        link.textContent = label;

        const anchor = Array.from(container.querySelectorAll("a"))
            .find((item) => (item.getAttribute("href") || "").split("#")[0] === afterHref);

        if (anchor) anchor.insertAdjacentElement("afterend", link);
        else container.appendChild(link);
    }

    const desktopNav = document.querySelector("#siteHeader .navlinks");
    const mobileNavLinks = document.querySelector("#siteHeader #mobileNav .container");
    const footerLinks = document.querySelector("footer .foot-links");

    [desktopNav, mobileNavLinks, footerLinks].forEach((container) => {
        ensureNavigationLink(container, "liveries.html", "Liveries", "fleet.html");
        ensureNavigationLink(container, "operations-center.html", "Operations Center", "routes.html");
        ensureNavigationLink(container, "route-centre.html", "Route Centre", "operations-center.html");
        ensureNavigationLink(container, "community.html", "Community", "team.html");
        ensureNavigationLink(container, "platform.html", "Platform", "operations-center.html");
    });

    // Homepage section links should work from every page.
    if (pageName !== "index.html") {
        document.querySelectorAll('a[href="#news"], a[href="#operations"], a[href="#faq"]').forEach((link) => {
            link.setAttribute("href", "index.html" + link.getAttribute("href"));
        });
    }

    // This is a virtual pilot dispatch planner, not a commercial passenger ticket checkout.
    document.querySelectorAll('#siteHeader a[href="booking.html"], footer a[href="booking.html"]').forEach((link) => {
        if (link.textContent.trim().toLowerCase() === "book a flight") {
            link.textContent = "Flight Planning";
        }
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
        if (window.innerWidth > 1480) closeMenu();
    }, { passive: true });
    updateHeader();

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
})();
