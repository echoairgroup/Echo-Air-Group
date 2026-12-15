"use strict";

const DEFAULT_ALLOWED_ORIGINS = Object.freeze([
    "https://echoairgroup.github.io"
]);

function parseAllowedOrigins(value, defaults = DEFAULT_ALLOWED_ORIGINS) {
    const configured = String(value || "")
        .split(",")
        .map(origin => origin.trim())
        .filter(Boolean);
    const origins = configured.length ? configured : defaults;
    return new Set(origins);
}

function applySecurityHeaders(req, res, next) {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=(self)");
    res.setHeader("Cross-Origin-Opener-Policy", "same-origin-allow-popups");

    const forwardedProto = String(req.headers && req.headers["x-forwarded-proto"] || "")
        .split(",")[0]
        .trim()
        .toLowerCase();
    if (req.secure || forwardedProto === "https") {
        res.setHeader("Strict-Transport-Security", "max-age=31536000");
    }

    next();
}

function createFixedWindowRateLimiter(options = {}) {
    const windowMs = Number.isFinite(options.windowMs) && options.windowMs > 0
        ? options.windowMs
        : 15 * 60 * 1000;
    const maxRequests = Number.isInteger(options.maxRequests) && options.maxRequests > 0
        ? options.maxRequests
        : 15;
    const message = String(options.message || "Too many requests. Please try again later.");
    const now = typeof options.now === "function" ? options.now : Date.now;
    const maxEntries = Number.isInteger(options.maxEntries) && options.maxEntries > 0
        ? options.maxEntries
        : 5000;
    const buckets = new Map();

    return function rateLimit(req, res, next) {
        const clientIp = String(
            req.ip ||
            (req.socket && req.socket.remoteAddress) ||
            "unknown"
        );
        const timestamp = now();
        let bucket = buckets.get(clientIp);

        if (!bucket || timestamp - bucket.startedAt >= windowMs || timestamp < bucket.startedAt) {
            bucket = { startedAt: timestamp, count: 0 };
        }

        if (bucket.count >= maxRequests) {
            const retryAfterSeconds = Math.max(
                1,
                Math.ceil((bucket.startedAt + windowMs - timestamp) / 1000)
            );
            res.setHeader("Retry-After", String(retryAfterSeconds));
            res.setHeader("Cache-Control", "no-store");
            return res.status(429).json({ error: message, retryAfterSeconds });
        }

        bucket.count += 1;
        buckets.delete(clientIp);
        buckets.set(clientIp, bucket);

        if (buckets.size > maxEntries) {
            for (const [ip, entry] of buckets) {
                if (timestamp - entry.startedAt >= windowMs || timestamp < entry.startedAt) {
                    buckets.delete(ip);
                }
                if (buckets.size <= maxEntries) break;
            }
            while (buckets.size > maxEntries) {
                const oldestIp = buckets.keys().next().value;
                if (oldestIp === undefined) break;
                buckets.delete(oldestIp);
            }
        }

        return next();
    };
}

module.exports = {
    DEFAULT_ALLOWED_ORIGINS,
    parseAllowedOrigins,
    applySecurityHeaders,
    createFixedWindowRateLimiter
};
