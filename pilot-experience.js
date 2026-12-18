"use strict";

const crypto = require("node:crypto");

function clean(value, maxLength = 120) {
    return String(value == null ? "" : value)
        .replace(/\u0000/g, "")
        .trim()
        .replace(/\s+/g, " ")
        .slice(0, maxLength);
}

function positiveInteger(value, fallback, maximum) {
    const number = Number(value);
    return Number.isInteger(number) && number >= 0
        ? Math.min(number, maximum)
        : fallback;
}

function normalizeRegistration(value) {
    const registration = clean(value, 16).toUpperCase();
    return /^[A-Z0-9][A-Z0-9-]{2,14}$/.test(registration) ? registration : null;
}

function normalizeIcao(value) {
    const raw = String(value == null ? "" : value).trim().toUpperCase();
    if (raw.length !== 4) return null;
    return /^[A-Z0-9]{4}$/.test(raw) ? raw : null;
}

function normalizeSavedRoute(value) {
    if (!value || typeof value !== "object" || !Array.isArray(value.legs) ||
        value.legs.length < 1 || value.legs.length > 3) {
        return null;
    }

    const legs = [];
    for (const raw of value.legs) {
        const departure = normalizeIcao(raw && raw.departure);
        const arrival = normalizeIcao(raw && raw.arrival);
        if (!departure || !arrival || departure === arrival) return null;
        if (legs.length && legs[legs.length - 1].arrival !== departure) return null;

        const durationMinutes = Number(raw.durationMinutes);
        const distanceNm = Number(raw.distanceNm);
        const flownCount = Number(raw.flownCount);

        legs.push({
            departure,
            arrival,
            durationMinutes: Number.isFinite(durationMinutes) && durationMinutes >= 0
                ? Math.min(Math.round(durationMinutes), 1800) : null,
            distanceNm: Number.isFinite(distanceNm) && distanceNm >= 0
                ? Math.min(Math.round(distanceNm), 15000) : null,
            flownCount: Number.isFinite(flownCount) && flownCount >= 0
                ? Math.min(Math.round(flownCount), 1000000) : 0
        });
    }

    const routeCode = [legs[0].departure].concat(legs.map(leg => leg.arrival)).join("-");
    const rawAircraft = value.assignedAircraft && typeof value.assignedAircraft === "object"
        ? value.assignedAircraft : null;
    const assignedAircraft = rawAircraft ? {
        registration: normalizeRegistration(rawAircraft.registration),
        aircraftType: clean(rawAircraft.aircraftType, 80) || null,
        aircraftTypeCode: clean(rawAircraft.aircraftTypeCode, 8).toUpperCase() || null,
        currentAirport: normalizeIcao(rawAircraft.currentAirport),
        positionAt: rawAircraft.positionAt && !Number.isNaN(Date.parse(rawAircraft.positionAt))
            ? new Date(rawAircraft.positionAt).toISOString() : null,
        positionAgeMinutes: Number.isFinite(Number(rawAircraft.positionAgeMinutes))
            ? Math.max(0, Math.min(Math.round(Number(rawAircraft.positionAgeMinutes)), 10000000)) : null,
        locationSource: clean(rawAircraft.locationSource, 80) || null
    } : null;

    const totalDurationMinutes = Number(value.totalDurationMinutes);
    const totalDistanceNm = Number(value.totalDistanceNm);
    const historicalFlightCount = Number(value.historicalFlightCount);

    return {
        routeCode,
        legs,
        totalDurationMinutes: Number.isFinite(totalDurationMinutes) && totalDurationMinutes >= 0
            ? Math.min(Math.round(totalDurationMinutes), 5400) : null,
        totalDistanceNm: Number.isFinite(totalDistanceNm) && totalDistanceNm >= 0
            ? Math.min(Math.round(totalDistanceNm), 45000) : null,
        historicalFlightCount: Number.isFinite(historicalFlightCount) && historicalFlightCount >= 0
            ? Math.min(Math.round(historicalFlightCount), 3000000) : 0,
        aircraftType: clean(value.aircraftType, 80) || null,
        aircraftTypeCode: clean(value.aircraftTypeCode, 8).toUpperCase() || null,
        assignedAircraft
    };
}

function validCollectionName(value) {
    const name = clean(value, 48);
    return name.length >= 2 ? name : null;
}

function routeRecord(row) {
    return {
        id: Number(row.id),
        title: row.title,
        notes: row.notes || "",
        routeCode: row.route_code,
        route: row.route_data,
        collectionId: row.collection_id === null ? null : Number(row.collection_id),
        collectionName: row.collection_name || null,
        isPublic: Boolean(row.is_public),
        shareToken: row.is_public ? row.share_token : null,
        createdAt: row.created_at,
        updatedAt: row.updated_at
    };
}

async function initializePilotExperienceSchema(query) {
    const statements = [
        "ALTER TABLE users ADD COLUMN IF NOT EXISTS flight_passport_public BOOLEAN NOT NULL DEFAULT FALSE",
        "CREATE TABLE IF NOT EXISTS pilot_route_collections (" +
            "id BIGSERIAL PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, " +
            "name TEXT NOT NULL CHECK (char_length(name) BETWEEN 2 AND 48), " +
            "description TEXT NOT NULL DEFAULT '' CHECK (char_length(description) <= 180), " +
            "created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP)",
        "CREATE UNIQUE INDEX IF NOT EXISTS pilot_route_collections_user_name_idx ON pilot_route_collections (user_id, LOWER(name))",
        "CREATE INDEX IF NOT EXISTS pilot_route_collections_user_idx ON pilot_route_collections (user_id, created_at DESC)",
        "CREATE TABLE IF NOT EXISTS pilot_saved_routes (" +
            "id BIGSERIAL PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, " +
            "collection_id BIGINT REFERENCES pilot_route_collections(id) ON DELETE SET NULL, " +
            "title TEXT NOT NULL CHECK (char_length(title) BETWEEN 2 AND 80), " +
            "notes TEXT NOT NULL DEFAULT '' CHECK (char_length(notes) <= 300), " +
            "route_code TEXT NOT NULL CHECK (char_length(route_code) BETWEEN 9 AND 19), " +
            "route_data JSONB NOT NULL, share_token TEXT UNIQUE, is_public BOOLEAN NOT NULL DEFAULT FALSE, " +
            "created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP)",
        "CREATE INDEX IF NOT EXISTS pilot_saved_routes_user_idx ON pilot_saved_routes (user_id, created_at DESC)",
        "CREATE INDEX IF NOT EXISTS pilot_saved_routes_collection_idx ON pilot_saved_routes (collection_id, created_at DESC)"
    ];
    for (const statement of statements) await query(statement);
}

function registerPilotExperienceRoutes(app, { query, authenticate }) {
    function requireUser(req, res, next) {
        return authenticate(req, res, next);
    }

    async function ownedCollection(userId, collectionId) {
        if (collectionId === null || collectionId === undefined || collectionId === "") return true;
        const id = Number(collectionId);
        if (!Number.isSafeInteger(id) || id < 1) return false;
        const result = await query(
            "SELECT 1 FROM pilot_route_collections WHERE id = $1 AND user_id = $2",
            [id, userId]
        );
        return result.rows.length > 0;
    }

    async function routeRows(userId, routeId) {
        return query(
            "SELECT r.*, c.name AS collection_name FROM pilot_saved_routes r " +
            "LEFT JOIN pilot_route_collections c ON c.id = r.collection_id " +
            "WHERE r.user_id = $1 AND r.id = $2 LIMIT 1",
            [userId, routeId]
        );
    }

    async function passportFlights(userId, limit, offset) {
        const result = await query(
            "SELECT id, dep_icao, arr_icao, aircraft, aircraft_registration, aircraft_type, " +
            "duration, distance, rating, dep_time " +
            "FROM flights WHERE user_id = $1 " +
            "AND UPPER(BTRIM(COALESCE(dep_icao,''))) ~ '^[A-Z0-9]{4}$' " +
            "AND UPPER(BTRIM(COALESCE(arr_icao,''))) ~ '^[A-Z0-9]{4}$' " +
            "AND UPPER(BTRIM(dep_icao)) <> UPPER(BTRIM(arr_icao)) " +
            "ORDER BY dep_time DESC NULLS LAST, id DESC LIMIT $2 OFFSET $3",
            [userId, limit, offset]
        );
        return result.rows.map(row => ({
            id: row.id,
            departure: String(row.dep_icao).trim().toUpperCase(),
            arrival: String(row.arr_icao).trim().toUpperCase(),
            aircraft: row.aircraft || "Aircraft not supplied",
            registration: normalizeRegistration(row.aircraft_registration),
            aircraftType: row.aircraft_type || null,
            durationMinutes: row.duration === null ? null : Number(row.duration),
            distanceNm: row.distance === null ? null : Number(row.distance),
            rating: row.rating === null ? null : Number(row.rating),
            date: row.dep_time
        }));
    }

    async function passportResponse(user, limit, offset, includePrivate) {
        const validFlightWhere =
            "user_id = $1 " +
            "AND UPPER(BTRIM(COALESCE(dep_icao,''))) ~ '^[A-Z0-9]{4}$' " +
            "AND UPPER(BTRIM(COALESCE(arr_icao,''))) ~ '^[A-Z0-9]{4}$' " +
            "AND UPPER(BTRIM(dep_icao)) <> UPPER(BTRIM(arr_icao))";

        const [statsResult, flights, airports, routes, aircraft, months] = await Promise.all([
            query(
                "SELECT COUNT(*)::INTEGER AS flight_count, " +
                "COALESCE(SUM(GREATEST(duration,0)),0)::DOUBLE PRECISION AS total_duration_minutes, " +
                "COALESCE(SUM(GREATEST(distance,0)),0)::DOUBLE PRECISION AS total_distance_nm, " +
                "COALESCE(ROUND(AVG(NULLIF(duration,0))::numeric,1),0) AS average_duration_minutes, " +
                "COALESCE(ROUND(AVG(NULLIF(distance,0))::numeric),0) AS average_distance_nm, " +
                "COALESCE(MAX(NULLIF(duration,0)),0)::DOUBLE PRECISION AS longest_duration_minutes, " +
                "COALESCE(MAX(NULLIF(distance,0)),0)::DOUBLE PRECISION AS longest_distance_nm, " +
                "COUNT(DISTINCT NULLIF(UPPER(BTRIM(aircraft_type)),''))::INTEGER AS aircraft_types, " +
                "COUNT(DISTINCT NULLIF(UPPER(BTRIM(aircraft_registration)),''))::INTEGER AS registrations, " +
                "COUNT(DISTINCT (UPPER(BTRIM(dep_icao)) || '>' || UPPER(BTRIM(arr_icao))))::INTEGER AS unique_routes, " +
                "COUNT(DISTINCT LEFT(BTRIM(dep_time),10)) FILTER (WHERE BTRIM(COALESCE(dep_time,'')) ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}')::INTEGER AS active_days, " +
                "COUNT(DISTINCT LEFT(BTRIM(dep_time),7)) FILTER (WHERE BTRIM(COALESCE(dep_time,'')) ~ '^[0-9]{4}-[0-9]{2}')::INTEGER AS active_months, " +
                "MIN(NULLIF(BTRIM(dep_time),'')) AS first_flight, MAX(NULLIF(BTRIM(dep_time),'')) AS last_flight, " +
                "COALESCE(ROUND(AVG(NULLIF(rating,0))::numeric,2),0) AS average_rating " +
                "FROM flights WHERE " + validFlightWhere,
                [user.id]
            ),
            passportFlights(user.id, limit, offset),
            query(
                "SELECT airport, SUM(departures)::INTEGER AS departures, SUM(arrivals)::INTEGER AS arrivals, " +
                "COUNT(*)::INTEGER AS movements FROM (" +
                "SELECT UPPER(BTRIM(dep_icao)) AS airport, 1 AS departures, 0 AS arrivals FROM flights WHERE " + validFlightWhere +
                " UNION ALL SELECT UPPER(BTRIM(arr_icao)) AS airport, 0 AS departures, 1 AS arrivals FROM flights WHERE " + validFlightWhere +
                ") AS airport_visits GROUP BY airport ORDER BY movements DESC, airport ASC",
                [user.id, user.id]
            ),
            query(
                "SELECT UPPER(BTRIM(dep_icao)) AS departure, UPPER(BTRIM(arr_icao)) AS arrival, " +
                "COUNT(*)::INTEGER AS flights, COALESCE(SUM(GREATEST(duration,0)),0)::DOUBLE PRECISION AS duration_minutes, " +
                "COALESCE(SUM(GREATEST(distance,0)),0)::DOUBLE PRECISION AS distance_nm " +
                "FROM flights WHERE " + validFlightWhere +
                " GROUP BY UPPER(BTRIM(dep_icao)), UPPER(BTRIM(arr_icao)) " +
                "ORDER BY flights DESC, departure ASC, arrival ASC LIMIT 350",
                [user.id]
            ),
            query(
                "SELECT COALESCE(NULLIF(BTRIM(aircraft_type),''), NULLIF(BTRIM(aircraft),''), 'Aircraft not supplied') AS name, " +
                "COUNT(*)::INTEGER AS flights, " +
                "COUNT(DISTINCT NULLIF(UPPER(BTRIM(aircraft_registration)),''))::INTEGER AS registrations, " +
                "COALESCE(SUM(GREATEST(duration,0)),0)::DOUBLE PRECISION AS duration_minutes " +
                "FROM flights WHERE " + validFlightWhere +
                " GROUP BY 1 ORDER BY flights DESC, name ASC LIMIT 12",
                [user.id]
            ),
            query(
                "SELECT LEFT(BTRIM(dep_time),7) AS month, COUNT(*)::INTEGER AS flights " +
                "FROM flights WHERE " + validFlightWhere +
                " AND BTRIM(COALESCE(dep_time,'')) ~ '^[0-9]{4}-[0-9]{2}' " +
                "GROUP BY LEFT(BTRIM(dep_time),7) ORDER BY month ASC",
                [user.id]
            )
        ]);

        const totals = statsResult.rows[0] || {};
        const flightCount = Number(totals.flight_count || 0);
        const airportRows = airports.rows.map(row => ({
            code: row.airport,
            departures: Number(row.departures || 0),
            arrivals: Number(row.arrivals || 0),
            movements: Number(row.movements || 0)
        }));

        return {
            pilot: {
                username: user.username,
                displayName: user.display_name || user.username,
                bio: includePrivate ? (user.profile_bio || "") : undefined,
                createdAt: user.created_at
            },
            isPublic: Boolean(user.flight_passport_public),
            count: flightCount,
            limit,
            offset,
            hasMore: offset + flights.length < flightCount,
            flights,
            stats: {
                flights: flightCount,
                flightHours: Math.round(Number(totals.total_duration_minutes || 0) / 60 * 10) / 10,
                durationMinutes: Math.round(Number(totals.total_duration_minutes || 0)),
                distanceNm: Math.round(Number(totals.total_distance_nm || 0)),
                distanceKm: Math.round(Number(totals.total_distance_nm || 0) * 1.852),
                averageDurationMinutes: Number(totals.average_duration_minutes || 0),
                averageDistanceNm: Number(totals.average_distance_nm || 0),
                longestDurationMinutes: Number(totals.longest_duration_minutes || 0),
                longestDistanceNm: Number(totals.longest_distance_nm || 0),
                airports: airportRows.length,
                routes: Number(totals.unique_routes || 0),
                aircraftTypes: Number(totals.aircraft_types || 0),
                registrations: Number(totals.registrations || 0),
                activeDays: Number(totals.active_days || 0),
                activeMonths: Number(totals.active_months || 0),
                averageRating: Number(totals.average_rating || 0),
                firstFlight: totals.first_flight || null,
                lastFlight: totals.last_flight || null
            },
            airports: airportRows,
            routes: routes.rows.map(row => ({
                departure: row.departure,
                arrival: row.arrival,
                flights: Number(row.flights || 0),
                durationMinutes: Math.round(Number(row.duration_minutes || 0)),
                distanceNm: Math.round(Number(row.distance_nm || 0))
            })),
            aircraft: aircraft.rows.map(row => ({
                name: row.name,
                flights: Number(row.flights || 0),
                registrations: Number(row.registrations || 0),
                durationMinutes: Math.round(Number(row.duration_minutes || 0))
            })),
            months: months.rows.map(row => ({
                month: row.month,
                flights: Number(row.flights || 0)
            }))
        };
    }

    // Private pilot overview: every displayed figure is calculated from this
    // account's imported, completed NewSky flights in the staging database.
    app.get("/api/pilot/dashboard", requireUser, async (req, res) => {
        try {
            const [stats, airports, recent, profile] = await Promise.all([
                query(
                    "SELECT COUNT(*)::INTEGER AS flight_count, COALESCE(SUM(duration),0)::DOUBLE PRECISION AS duration_minutes, " +
                    "COALESCE(SUM(distance),0)::DOUBLE PRECISION AS distance_nm, " +
                    "COUNT(DISTINCT NULLIF(UPPER(BTRIM(aircraft_registration)),''))::INTEGER AS registrations, " +
                    "COUNT(DISTINCT CASE WHEN dep_icao IS NOT NULL AND arr_icao IS NOT NULL THEN " +
                    "UPPER(BTRIM(dep_icao)) || '-' || UPPER(BTRIM(arr_icao)) END)::INTEGER AS unique_routes " +
                    "FROM flights WHERE user_id = $1",
                    [req.user.id]
                ),
                query(
                    "SELECT COUNT(*)::INTEGER AS airport_count FROM (" +
                    "SELECT UPPER(BTRIM(dep_icao)) AS airport FROM flights WHERE user_id=$1 AND dep_icao IS NOT NULL " +
                    "UNION SELECT UPPER(BTRIM(arr_icao)) AS airport FROM flights WHERE user_id=$1 AND arr_icao IS NOT NULL" +
                    ") AS airports WHERE airport ~ '^[A-Z0-9]{4}$'",
                    [req.user.id]
                ),
                query(
                    "SELECT id, dep_icao, arr_icao, aircraft, aircraft_registration, aircraft_type, " +
                    "duration, distance, rating, dep_time FROM flights WHERE user_id = $1 " +
                    "ORDER BY dep_time DESC NULLS LAST, id DESC LIMIT 8",
                    [req.user.id]
                ),
                query(
                    "SELECT username, display_name, profile_bio, flight_passport_public, created_at " +
                    "FROM users WHERE id = $1",
                    [req.user.id]
                )
            ]);
            const totals = stats.rows[0] || {};
            const pilot = profile.rows[0] || {};
            return res.json({
                pilot: {
                    username: req.user.username,
                    displayName: pilot.display_name || req.user.username,
                    bio: pilot.profile_bio || "",
                    passportPublic: Boolean(pilot.flight_passport_public),
                    createdAt: pilot.created_at
                },
                stats: {
                    flights: Number(totals.flight_count || 0),
                    flightHours: Math.round(Number(totals.duration_minutes || 0) / 60 * 10) / 10,
                    distanceNm: Math.round(Number(totals.distance_nm || 0)),
                    airports: Number(airports.rows[0] && airports.rows[0].airport_count || 0),
                    routes: Number(totals.unique_routes || 0),
                    registrations: Number(totals.registrations || 0)
                },
                recentFlights: recent.rows.map(row => ({
                    id: row.id,
                    departure: row.dep_icao || null,
                    arrival: row.arr_icao || null,
                    aircraft: row.aircraft || "Aircraft not supplied",
                    registration: normalizeRegistration(row.aircraft_registration),
                    aircraftType: row.aircraft_type || null,
                    durationMinutes: row.duration === null ? null : Number(row.duration),
                    distanceNm: row.distance === null ? null : Number(row.distance),
                    rating: row.rating === null ? null : Number(row.rating),
                    date: row.dep_time
                }))
            });
        } catch (error) {
            console.error("Pilot dashboard load failed:", error.message);
            return res.status(500).json({ error: "Unable to load your pilot dashboard." });
        }
    });

    app.get("/api/pilot/passport", requireUser, async (req, res) => {
        try {
            const limit = positiveInteger(req.query.limit, 250, 500);
            const offset = positiveInteger(req.query.offset, 0, 100000);
            const result = await query(
                "SELECT id, username, display_name, profile_bio, flight_passport_public, created_at " +
                "FROM users WHERE id = $1",
                [req.user.id]
            );
            if (!result.rows.length) return res.status(404).json({ error: "Pilot account not found." });
            return res.json(await passportResponse(result.rows[0], limit || 1, offset, true));
        } catch (error) {
            console.error("Private Flight Passport load failed:", error.message);
            return res.status(500).json({ error: "Unable to load your Flight Passport." });
        }
    });

    app.patch("/api/pilot/passport/visibility", requireUser, async (req, res) => {
        if (!req.body || typeof req.body.isPublic !== "boolean") {
            return res.status(400).json({ error: "Choose whether your Flight Passport should be public." });
        }
        try {
            const result = await query(
                "UPDATE users SET flight_passport_public = $1 WHERE id = $2 " +
                "RETURNING flight_passport_public",
                [req.body.isPublic, req.user.id]
            );
            if (!result.rows.length) return res.status(404).json({ error: "Pilot account not found." });
            return res.json({ isPublic: Boolean(result.rows[0].flight_passport_public) });
        } catch (error) {
            console.error("Flight Passport visibility update failed:", error.message);
            return res.status(500).json({ error: "Unable to update Flight Passport privacy." });
        }
    });

    app.get("/api/pilots/:username/passport", async (req, res) => {
        const username = clean(req.params.username, 40);
        if (!/^[a-z0-9_.-]{2,40}$/i.test(username)) {
            return res.status(400).json({ error: "Invalid pilot username." });
        }
        try {
            const result = await query(
                "SELECT id, username, display_name, profile_bio, flight_passport_public, created_at " +
                "FROM users WHERE LOWER(username) = LOWER($1) AND flight_passport_public = TRUE LIMIT 1",
                [username]
            );
            if (!result.rows.length) {
                return res.status(404).json({ error: "This pilot has not made their Flight Passport public." });
            }
            const limit = positiveInteger(req.query.limit, 250, 500) || 1;
            const offset = positiveInteger(req.query.offset, 0, 100000);
            return res.json(await passportResponse(result.rows[0], limit, offset, false));
        } catch (error) {
            console.error("Public Flight Passport load failed:", error.message);
            return res.status(500).json({ error: "Unable to load this public Flight Passport." });
        }
    });

    // Detailed aircraft records are based only on imported completed flights.
    // The latest arrival is historical evidence, never live telemetry.
    app.get("/api/platform/fleet/:registration", async (req, res) => {
        const registration = normalizeRegistration(req.params.registration);
        if (!registration) return res.status(400).json({ error: "Invalid aircraft registration." });
        try {
            const result = await query(
                "SELECT newsky_id, aircraft, aircraft_registration, aircraft_type, dep_icao, arr_icao, " +
                "dep_time, duration, distance FROM newsky_airline_flights " +
                "WHERE UPPER(BTRIM(COALESCE(aircraft_registration,''))) = $1 " +
                "OR (aircraft_registration IS NULL AND LEFT(UPPER(BTRIM(COALESCE(aircraft,''))), LENGTH($1)) = $1) " +
                "ORDER BY dep_time DESC NULLS LAST, newsky_id DESC LIMIT 100",
                [registration]
            );
            if (!result.rows.length) return res.status(404).json({ error: "No imported NewSky flights were found for this registration." });
            const rows = result.rows;
            const first = rows[0];
            const validArrivals = rows.filter(row => normalizeIcao(row.arr_icao));
            const totalMinutes = rows.reduce((sum, row) => sum + (Number(row.duration) || 0), 0);
            const totalDistanceNm = rows.reduce((sum, row) => sum + (Number(row.distance) || 0), 0);
            return res.json({
                aircraft: {
                    registration,
                    name: first.aircraft || registration,
                    aircraftType: first.aircraft_type || null,
                    totalFlights: rows.length,
                    totalDurationMinutes: Math.round(totalMinutes),
                    totalDistanceNm: Math.round(totalDistanceNm),
                    lastFlight: {
                        departure: normalizeIcao(first.dep_icao),
                        arrival: normalizeIcao(first.arr_icao),
                        date: first.dep_time,
                        aircraft: first.aircraft || null,
                        durationMinutes: first.duration === null ? null : Number(first.duration),
                        distanceNm: first.distance === null ? null : Number(first.distance)
                    },
                    lastRecordedArrival: validArrivals.length ? {
                        airport: normalizeIcao(validArrivals[0].arr_icao),
                        flightDate: validArrivals[0].dep_time
                    } : null,
                    history: rows.map(row => ({
                        id: row.newsky_id,
                        departure: normalizeIcao(row.dep_icao),
                        arrival: normalizeIcao(row.arr_icao),
                        date: row.dep_time,
                        aircraft: row.aircraft || null,
                        durationMinutes: row.duration === null ? null : Number(row.duration),
                        distanceNm: row.distance === null ? null : Number(row.distance)
                    }))
                },
                source: "Imported completed NewSky flight records",
                positionNotice: "The last recorded arrival is historical data. It is not a live aircraft position or proof of current availability."
            });
        } catch (error) {
            console.error("Aircraft detail lookup failed:", registration, error.message);
            return res.status(500).json({ error: "Unable to load this aircraft's flight history." });
        }
    });

    app.get("/api/pilot/route-library", requireUser, async (req, res) => {
        try {
            const [collections, routes] = await Promise.all([
                query(
                    "SELECT id, name, description, created_at, updated_at FROM pilot_route_collections " +
                    "WHERE user_id = $1 ORDER BY LOWER(name), id",
                    [req.user.id]
                ),
                query(
                    "SELECT r.*, c.name AS collection_name FROM pilot_saved_routes r " +
                    "LEFT JOIN pilot_route_collections c ON c.id = r.collection_id " +
                    "WHERE r.user_id = $1 ORDER BY r.updated_at DESC, r.id DESC LIMIT 100",
                    [req.user.id]
                )
            ]);
            return res.json({
                collections: collections.rows.map(row => ({
                    id: Number(row.id), name: row.name, description: row.description,
                    createdAt: row.created_at, updatedAt: row.updated_at
                })),
                routes: routes.rows.map(routeRecord)
            });
        } catch (error) {
            console.error("Pilot route library load failed:", error.message);
            return res.status(500).json({ error: "Unable to load your saved route library." });
        }
    });

    app.post("/api/pilot/route-collections", requireUser, async (req, res) => {
        const name = validCollectionName(req.body && req.body.name);
        const description = clean(req.body && req.body.description, 180);
        if (!name) return res.status(400).json({ error: "Collection names must contain 2–48 characters." });
        try {
            const result = await query(
                "INSERT INTO pilot_route_collections (user_id, name, description) VALUES ($1,$2,$3) " +
                "RETURNING id, name, description, created_at, updated_at",
                [req.user.id, name, description]
            );
            const row = result.rows[0];
            return res.status(201).json({
                collection: {
                    id: Number(row.id), name: row.name, description: row.description,
                    createdAt: row.created_at, updatedAt: row.updated_at
                }
            });
        } catch (error) {
            if (error.code === "23505") return res.status(409).json({ error: "You already have a collection with that name." });
            console.error("Pilot collection create failed:", error.message);
            return res.status(500).json({ error: "Unable to create this collection." });
        }
    });

    app.patch("/api/pilot/route-collections/:id", requireUser, async (req, res) => {
        const id = Number(req.params.id);
        const name = validCollectionName(req.body && req.body.name);
        const description = clean(req.body && req.body.description, 180);
        if (!Number.isSafeInteger(id) || id < 1 || !name) {
            return res.status(400).json({ error: "Enter a valid collection and a name between 2 and 48 characters." });
        }
        try {
            const result = await query(
                "UPDATE pilot_route_collections SET name=$1, description=$2, updated_at=CURRENT_TIMESTAMP " +
                "WHERE id=$3 AND user_id=$4 RETURNING id,name,description,created_at,updated_at",
                [name, description, id, req.user.id]
            );
            if (!result.rows.length) return res.status(404).json({ error: "Collection not found." });
            const row = result.rows[0];
            return res.json({
                collection: {
                    id: Number(row.id), name: row.name, description: row.description,
                    createdAt: row.created_at, updatedAt: row.updated_at
                }
            });
        } catch (error) {
            if (error.code === "23505") return res.status(409).json({ error: "You already have a collection with that name." });
            console.error("Pilot collection update failed:", error.message);
            return res.status(500).json({ error: "Unable to update this collection." });
        }
    });

    app.delete("/api/pilot/route-collections/:id", requireUser, async (req, res) => {
        const id = Number(req.params.id);
        if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: "Invalid collection." });
        try {
            const result = await query(
                "DELETE FROM pilot_route_collections WHERE id=$1 AND user_id=$2 RETURNING id",
                [id, req.user.id]
            );
            if (!result.rows.length) return res.status(404).json({ error: "Collection not found." });
            return res.json({ deleted: true });
        } catch (error) {
            console.error("Pilot collection delete failed:", error.message);
            return res.status(500).json({ error: "Unable to delete this collection." });
        }
    });

    app.post("/api/pilot/saved-routes", requireUser, async (req, res) => {
        const route = normalizeSavedRoute(req.body && req.body.route);
        const title = clean(req.body && req.body.title, 80) || (route && route.routeCode);
        const notes = clean(req.body && req.body.notes, 300);
        const collectionId = req.body && req.body.collectionId !== undefined && req.body.collectionId !== null
            ? Number(req.body.collectionId) : null;
        if (!route) return res.status(400).json({ error: "The route must contain 1–3 valid, connected ICAO legs." });
        if (title.length < 2) return res.status(400).json({ error: "Route titles must contain at least 2 characters." });
        if (collectionId !== null && (!Number.isSafeInteger(collectionId) || collectionId < 1)) {
            return res.status(400).json({ error: "Choose a valid collection." });
        }
        try {
            if (!await ownedCollection(req.user.id, collectionId)) {
                return res.status(404).json({ error: "Collection not found." });
            }
            const duplicate = await query(
                "SELECT id FROM pilot_saved_routes WHERE user_id=$1 AND route_code=$2 LIMIT 1",
                [req.user.id, route.routeCode]
            );
            if (duplicate.rows.length) return res.status(409).json({ error: "You have already saved this route." });
            const result = await query(
                "INSERT INTO pilot_saved_routes (user_id,collection_id,title,notes,route_code,route_data) " +
                "VALUES ($1,$2,$3,$4,$5,$6::jsonb) RETURNING *",
                [req.user.id, collectionId, title, notes, route.routeCode, JSON.stringify(route)]
            );
            return res.status(201).json({ route: routeRecord({ ...result.rows[0], collection_name: null }) });
        } catch (error) {
            console.error("Pilot route save failed:", error.message);
            return res.status(500).json({ error: "Unable to save this route." });
        }
    });

    app.patch("/api/pilot/saved-routes/:id", requireUser, async (req, res) => {
        const id = Number(req.params.id);
        if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: "Invalid saved route." });
        const body = req.body || {};
        try {
            const current = await routeRows(req.user.id, id);
            if (!current.rows.length) return res.status(404).json({ error: "Saved route not found." });
            const row = current.rows[0];
            const title = body.title === undefined ? row.title : clean(body.title, 80);
            const notes = body.notes === undefined ? row.notes : clean(body.notes, 300);
            const collectionId = body.collectionId === undefined
                ? row.collection_id
                : (body.collectionId === null || body.collectionId === "" ? null : Number(body.collectionId));
            const isPublic = body.isPublic === undefined ? Boolean(row.is_public) : body.isPublic;
            if (title.length < 2 || title.length > 80 || typeof isPublic !== "boolean") {
                return res.status(400).json({ error: "Check the route title and sharing setting." });
            }
            if (collectionId !== null && (!Number.isSafeInteger(Number(collectionId)) ||
                !await ownedCollection(req.user.id, collectionId))) {
                return res.status(404).json({ error: "Collection not found." });
            }
            const shareToken = isPublic
                ? (row.share_token || crypto.randomBytes(24).toString("hex"))
                : null;
            const result = await query(
                "UPDATE pilot_saved_routes SET title=$1,notes=$2,collection_id=$3,is_public=$4,share_token=$5," +
                "updated_at=CURRENT_TIMESTAMP WHERE id=$6 AND user_id=$7 RETURNING *",
                [title, notes, collectionId, isPublic, shareToken, id, req.user.id]
            );
            return res.json({ route: routeRecord({ ...result.rows[0], collection_name: null }) });
        } catch (error) {
            console.error("Pilot saved route update failed:", error.message);
            return res.status(500).json({ error: "Unable to update this saved route." });
        }
    });

    app.delete("/api/pilot/saved-routes/:id", requireUser, async (req, res) => {
        const id = Number(req.params.id);
        if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: "Invalid saved route." });
        try {
            const result = await query(
                "DELETE FROM pilot_saved_routes WHERE id=$1 AND user_id=$2 RETURNING id",
                [id, req.user.id]
            );
            if (!result.rows.length) return res.status(404).json({ error: "Saved route not found." });
            return res.json({ deleted: true });
        } catch (error) {
            console.error("Pilot saved route delete failed:", error.message);
            return res.status(500).json({ error: "Unable to remove this saved route." });
        }
    });

    app.get("/api/shared/routes/:token", async (req, res) => {
        const token = clean(req.params.token, 64);
        if (!/^[a-f0-9]{48}$/i.test(token)) return res.status(404).json({ error: "Shared route not found." });
        try {
            const result = await query(
                "SELECT r.title,r.notes,r.route_code,r.route_data,r.created_at,u.username,u.display_name " +
                "FROM pilot_saved_routes r JOIN users u ON u.id=r.user_id " +
                "WHERE r.share_token=$1 AND r.is_public=TRUE LIMIT 1",
                [token]
            );
            if (!result.rows.length) return res.status(404).json({ error: "This shared route is no longer available." });
            const row = result.rows[0];
            return res.json({
                route: {
                    title: row.title,
                    notes: row.notes,
                    routeCode: row.route_code,
                    route: row.route_data,
                    createdAt: row.created_at,
                    pilot: row.display_name || row.username
                }
            });
        } catch (error) {
            console.error("Shared route load failed:", error.message);
            return res.status(500).json({ error: "Unable to load this shared route." });
        }
    });
}

module.exports = {
    initializePilotExperienceSchema,
    registerPilotExperienceRoutes,
    normalizeSavedRoute,
    validCollectionName,
    normalizeRegistration,
    normalizeIcao
};
