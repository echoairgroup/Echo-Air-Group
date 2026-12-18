/* Public website content loaded from the Echo Air Group API. */
(() => {
    "use strict";

    const API_BASE = "https://echo-air-group-api.onrender.com/api";
    const pageName = (window.location.pathname.split("/").pop() || "index.html").toLowerCase();

    function updateDiscordLinks(invite) {
        if (!invite) return;

        document.querySelectorAll("a[href]").forEach((anchor) => {
            try {
                const url = new URL(anchor.getAttribute("href"), window.location.href);
                const isInvite =
                    (url.hostname === "discord.gg" || url.hostname === "www.discord.gg") ||
                    ((url.hostname === "discord.com" || url.hostname === "www.discord.com") &&
                        url.pathname.startsWith("/invite/"));

                if (isInvite) anchor.href = invite;
            } catch {
                // Keep unrelated or malformed links unchanged.
            }
        });

        document.querySelectorAll('img[src*="api.qrserver.com/v1/create-qr-code"]').forEach((img) => {
            try {
                const url = new URL(img.src);
                url.search = "";
                url.searchParams.set("size", "300x300");
                url.searchParams.set("data", invite);
                img.src = url.toString();
            } catch {
                // Leave an image unchanged if its QR URL cannot be parsed.
            }
        });
    }

    function safeHref(value) {
        const raw = String(value || "").trim();
        if (!raw) return null;

        try {
            if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) {
                const url = new URL(raw);
                return ["https:", "http:"].includes(url.protocol) ? url.href : null;
            }

            if (raw.startsWith("//")) return null;
            return raw;
        } catch {
            return null;
        }
    }

    function makeItemCard(item) {
        const card = document.createElement("article");
        card.className = "site-added-card";

        if (item.image_url) {
            const image = document.createElement("img");
            image.className = "site-added-image";
            image.src = /^https?:\/\//i.test(item.image_url)
                ? item.image_url
                : API_BASE.replace(/\/api$/, "") + item.image_url;
            image.alt = item.title ? String(item.title) : "Website item";
            image.loading = "lazy";
            image.addEventListener("error", () => image.classList.add("site-added-image-error"), { once: true });
            card.appendChild(image);
        }

        const body = document.createElement("div");
        body.className = "site-added-card-body";

        const category = document.createElement("span");
        category.className = "site-added-category";
        category.textContent = String(item.category || "Update").replace(/[-_]/g, " ");
        body.appendChild(category);

        const title = document.createElement("h3");
        title.textContent = String(item.title || "Website item");
        body.appendChild(title);

        if (item.description) {
            const description = document.createElement("p");
            description.textContent = String(item.description);
            body.appendChild(description);
        }

        const href = safeHref(item.link_url);
        if (href) {
            const link = document.createElement("a");
            link.className = "site-added-link";
            link.href = href;
            link.textContent = "Learn more";
            if (/^https?:\/\//i.test(href) && new URL(href, window.location.href).origin !== window.location.origin) {
                link.target = "_blank";
                link.rel = "noopener noreferrer";
            }
            body.appendChild(link);
        }

        card.appendChild(body);
        return card;
    }

    function makeNewsCard(item) {
        const card = document.createElement("article");
        card.className = "news-card";

        const createdAt = item.created_at ? new Date(item.created_at) : null;
        if (createdAt && !Number.isNaN(createdAt.getTime())) {
            card.dataset.createdAt = createdAt.toISOString();
        }

        const imageWrap = document.createElement("div");
        imageWrap.className = "news-image";

        if (item.image_url) {
            imageWrap.classList.add("has-image");
            const image = document.createElement("img");
            image.src = /^https?:\/\//i.test(item.image_url)
                ? item.image_url
                : API_BASE.replace(/\/api$/, "") + item.image_url;
            image.alt = item.title ? String(item.title) : "News image";
            image.loading = "lazy";
            image.addEventListener("error", () => {
                imageWrap.classList.remove("has-image");
                image.remove();
                imageWrap.textContent = "✈";
            }, { once: true });
            imageWrap.appendChild(image);
        } else {
            imageWrap.textContent = "✈";
        }

        const content = document.createElement("div");
        content.className = "news-content";

        const date = document.createElement("div");
        date.className = "news-date";
        date.textContent = createdAt && !Number.isNaN(createdAt.getTime())
            ? createdAt.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })
            : "Latest News";

        const title = document.createElement("h3");
        title.textContent = String(item.title || "Echo Air Group News");

        content.append(date, title);

        if (item.description) {
            const description = document.createElement("p");
            description.textContent = String(item.description);
            content.appendChild(description);
        }

        const href = safeHref(item.link_url);
        if (href) {
            const link = document.createElement("a");
            link.className = "news-link";
            link.href = href;
            link.textContent = "Read More →";

            if (/^https?:\/\//i.test(href) && new URL(href, window.location.href).origin !== window.location.origin) {
                link.target = "_blank";
                link.rel = "noopener noreferrer";
            }
            content.appendChild(link);
        }

        card.append(imageWrap, content);
        return card;
    }

    function newsCardTimestamp(card) {
        const storedDate = card.dataset.createdAt;
        if (storedDate) {
            const timestamp = Date.parse(storedDate);
            if (Number.isFinite(timestamp)) return timestamp;
        }

        const visibleDate = card.querySelector(".news-date")?.textContent?.trim();
        const timestamp = visibleDate ? Date.parse(visibleDate) : NaN;
        return Number.isFinite(timestamp) ? timestamp : 0;
    }

    function sortAndLimitNewsGrid(grid, maxItems = 3) {
        const cards = Array.from(grid.querySelectorAll(":scope > .news-card"));

        // Sort the combined managed and built-in news cards, newest first.
        cards.sort((a, b) => newsCardTimestamp(b) - newsCardTimestamp(a));
        cards.forEach((card) => grid.appendChild(card));

        // Keep only the three latest items visible on the homepage.
        cards.slice(maxItems).forEach((card) => card.remove());
    }

    async function loadPublicSettings() {
        try {
            const response = await fetch(API_BASE + "/site/settings", { cache: "no-store" });
            if (!response.ok) return;
            const settings = await response.json();
            currentInvite = settings && settings.discordInvite ? settings.discordInvite : null;
            if (currentInvite) updateDiscordLinks(currentInvite);
        } catch {
            // Keep existing invite links if the API is temporarily unavailable.
        }
    }

    async function loadPublicItems() {
        // Route Centre is an operational workspace; do not inject admin-managed image/content cards into its map layout.
        if (pageName === "admin.html" || pageName === "route-centre.html") return;

        try {
            const response = await fetch(
                API_BASE + "/site/items?page=" + encodeURIComponent(pageName),
                { cache: "no-store" }
            );
            if (!response.ok) return;

            const payload = await response.json();
            const items = Array.isArray(payload.items) ? payload.items : [];
            const newsItems = items.filter((item) =>
                String(item.category || "").toLowerCase() === "news"
            );
            const regularItems = items.filter((item) =>
                String(item.category || "").toLowerCase() !== "news"
            );

            // News belongs in the homepage's existing News section, sorted newest first, with a maximum of three cards.
            if (pageName === "index.html") {
                const newsGrid = document.querySelector("#news .news-grid");
                if (newsGrid) {
                    newsItems.forEach((item) => newsGrid.appendChild(makeNewsCard(item)));
                    sortAndLimitNewsGrid(newsGrid, 3);
                }
            }

            // News is shown in the homepage News section only. Other item types use the general managed-content section.
            if (!regularItems.length) {
                if (currentInvite) updateDiscordLinks(currentInvite);
                return;
            }

            const section = document.createElement("section");
            section.className = "site-added-items";
            section.setAttribute("aria-label", "Website updates");

            const container = document.createElement("div");
            container.className = "site-added-container";

            const heading = document.createElement("div");
            heading.className = "site-added-heading";

            const eyebrow = document.createElement("span");
            eyebrow.className = "site-added-eyebrow";
            eyebrow.textContent = "ECHO AIR GROUP";

            const title = document.createElement("h2");
            title.textContent = "More to discover";

            const subtitle = document.createElement("p");
            subtitle.textContent = "Updates, highlights and additions from our team.";

            heading.append(eyebrow, title, subtitle);

            const grid = document.createElement("div");
            grid.className = "site-added-grid";
            regularItems.forEach((item) => grid.appendChild(makeItemCard(item)));

            container.append(heading, grid);
            section.appendChild(container);

            const footer = document.querySelector("footer");
            if (footer && footer.parentNode) {
                footer.parentNode.insertBefore(section, footer);
            } else {
                document.body.appendChild(section);
            }

            if (currentInvite) updateDiscordLinks(currentInvite);
        } catch {
            // The original website remains usable when no items are configured.
        }
    }

    let currentInvite = null;
    loadPublicSettings().finally(loadPublicItems);
})();
