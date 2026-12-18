"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
    normalizeSavedRoute,
    validCollectionName,
    normalizeRegistration,
    normalizeIcao
} = require("../pilot-experience");

test("normalizes a valid generated route without retaining arbitrary fields", () => {
    const result = normalizeSavedRoute({
        routeCode: "wrong",
        legs: [
            { departure: "eddl", arrival: "eham", durationMinutes: 62.5, distanceNm: 180, flownCount: 3, injected: true },
            { departure: "eham", arrival: "egkk", durationMinutes: 55, distanceNm: 210, flownCount: 2 }
        ],
        totalDurationMinutes: 117,
        totalDistanceNm: 390,
        historicalFlightCount: 5,
        assignedAircraft: { registration: "9h-eag", currentAirport: "EDDL", aircraftTypeCode: "A320", extra: "discard" },
        injected: "discard"
    });
    assert.equal(result.routeCode, "EDDL-EHAM-EGKK");
    assert.equal(result.legs.length, 2);
    assert.equal(result.legs[0].departure, "EDDL");
    assert.equal(result.assignedAircraft.registration, "9H-EAG");
    assert.equal(Object.hasOwn(result, "injected"), false);
    assert.equal(Object.hasOwn(result.legs[0], "injected"), false);
});

test("rejects malformed or disconnected routes", () => {
    assert.equal(normalizeSavedRoute(null), null);
    assert.equal(normalizeSavedRoute({ legs: [] }), null);
    assert.equal(normalizeSavedRoute({ legs: [{ departure: "EDDL", arrival: "EDDL" }] }), null);
    assert.equal(normalizeSavedRoute({ legs: [{ departure: "EDDL", arrival: "EHAM" }, { departure: "EGKK", arrival: "LFPG" }] }), null);
    assert.equal(normalizeSavedRoute({ legs: [{ departure: "EDDL", arrival: "EHAM" }, { departure: "EHAM", arrival: "LFPG" }] }).routeCode, "EDDL-EHAM-LFPG");
    assert.equal(normalizeSavedRoute({ legs: new Array(4).fill({ departure: "EDDL", arrival: "EHAM" }) }), null);
});

test("normalizes collection names and validates aircraft and airport identifiers", () => {
    assert.equal(validCollectionName("  Europe   routes "), "Europe routes");
    assert.equal(validCollectionName(" A "), null);
    assert.equal(validCollectionName("x".repeat(80)).length, 48);
    assert.equal(normalizeRegistration("9h-eag"), "9H-EAG");
    assert.equal(normalizeRegistration("bad value"), null);
    assert.equal(normalizeIcao("eddl"), "EDDL");
    assert.equal(normalizeIcao("12345"), null);
});
