"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
    parseAllowedOrigins,
    applySecurityHeaders,
    createFixedWindowRateLimiter
} = require("../security");

test("uses the GitHub Pages production origin by default", () => {
    assert.deepEqual(
        [...parseAllowedOrigins(undefined)],
        ["https://echoairgroup.github.io"]
    );
});

test("supports a comma-separated configured origin allowlist", () => {
    const allowed = parseAllowedOrigins(" https://one.example ,https://two.example ");
    assert.equal(allowed.has("https://one.example"), true);
    assert.equal(allowed.has("https://two.example"), true);
    assert.equal(allowed.has("https://other.example"), false);
});

test("sets baseline browser security headers and HSTS only on HTTPS", () => {
    const headers = {};
    let continued = false;
    applySecurityHeaders(
        { secure: false, headers: {} },
        { setHeader: (name, value) => { headers[name] = value; } },
        () => { continued = true; }
    );
    assert.equal(headers["X-Content-Type-Options"], "nosniff");
    assert.equal(headers["X-Frame-Options"], "DENY");
    assert.equal(headers["Referrer-Policy"], "strict-origin-when-cross-origin");
    assert.equal(headers["Strict-Transport-Security"], undefined);
    assert.equal(continued, true);

    applySecurityHeaders(
        { secure: true, headers: {} },
        { setHeader: (name, value) => { headers[name] = value; } },
        () => {}
    );
    assert.equal(headers["Strict-Transport-Security"], "max-age=31536000");
});

test("rate limits requests per client IP and returns a Retry-After value", () => {
    let timestamp = 1000;
    const limiter = createFixedWindowRateLimiter({
        windowMs: 60_000,
        maxRequests: 2,
        now: () => timestamp
    });
    let passed = 0;
    const makeResponse = () => ({
        headers: {},
        statusCode: 200,
        body: null,
        setHeader(name, value) { this.headers[name] = value; },
        status(code) { this.statusCode = code; return this; },
        json(body) { this.body = body; return this; }
    });
    const request = { ip: "203.0.113.10" };

    limiter(request, makeResponse(), () => { passed += 1; });
    limiter(request, makeResponse(), () => { passed += 1; });
    const blocked = makeResponse();
    limiter(request, blocked, () => { passed += 1; });

    assert.equal(passed, 2);
    assert.equal(blocked.statusCode, 429);
    assert.equal(blocked.headers["Retry-After"], "60");
    assert.equal(blocked.body.retryAfterSeconds, 60);

    const otherIp = makeResponse();
    limiter({ ip: "203.0.113.11" }, otherIp, () => { passed += 1; });
    assert.equal(passed, 3);

    timestamp += 60_001;
    limiter(request, makeResponse(), () => { passed += 1; });
    assert.equal(passed, 4);
});
