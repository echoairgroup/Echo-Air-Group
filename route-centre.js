"use strict";
const crypto = require("node:crypto");

const MIN_TURNAROUND_MINUTES = 45;
const MAX_TURNAROUND_MINUTES = 360;
const MAX_POSITION_AGE_MS = 24 * 60 * 60 * 1000;
const MAX_AUTOMATIC_POSITION_AGE_MS = 72 * 60 * 60 * 1000;

// Keep this list aligned with the published aircraft in fleet.html.
const EAG_FLEET_AIRCRAFT = Object.freeze([
    Object.freeze({ name: "Airbus A321neo", icaoType: "A21N" }),
    Object.freeze({ name: "Airbus A320", icaoType: "A320" }),
    Object.freeze({ name: "Airbus A319", icaoType: "A319" }),
    Object.freeze({ name: "Boeing 737-700", icaoType: "B737" }),
    Object.freeze({ name: "Boeing 737-800", icaoType: "B738" }),
    Object.freeze({ name: "Boeing 737 MAX 8", icaoType: "B38M" }),
    Object.freeze({ name: "Boeing 787-8", icaoType: "B788" }),
    Object.freeze({ name: "Airbus A320neo", icaoType: "A20N" }),
    Object.freeze({ name: "Boeing 777-300ER", icaoType: "B77W" }),
    Object.freeze({ name: "Airbus A380-800", icaoType: "A388" }),
    Object.freeze({ name: "Boeing 777-200", icaoType: "B772" }),
    Object.freeze({ name: "Boeing 777-200LR", icaoType: "B77L" }),
    Object.freeze({ name: "Airbus A350-900", icaoType: "A359" })
]);

async function initializeRouteCentreSchema(query) {
    const statements = [
        "ALTER TABLE operations_flight_plans ADD COLUMN IF NOT EXISTS aircraft_registration TEXT",
        "CREATE INDEX IF NOT EXISTS operations_flight_plans_aircraft_schedule_idx ON operations_flight_plans (aircraft_registration, scheduled_departure) WHERE published=TRUE AND status='planned'",
        "CREATE TABLE IF NOT EXISTS operations_aircraft_state (" +
            "registration TEXT PRIMARY KEY, aircraft_type TEXT NOT NULL DEFAULT '', current_icao TEXT, " +
            "status TEXT NOT NULL DEFAULT 'unverified' CHECK (status IN ('unverified','available','maintenance','unavailable','reserved')), " +
            "verified_at TIMESTAMPTZ, location_source TEXT NOT NULL DEFAULT 'operations_verified', reservation_id BIGINT, " +
            "updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL, notes TEXT NOT NULL DEFAULT '', " +
            "created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP)",
        "CREATE INDEX IF NOT EXISTS operations_aircraft_state_available_idx ON operations_aircraft_state (status, verified_at)",
        "CREATE TABLE IF NOT EXISTS operations_route_assignments (" +
            "id BIGSERIAL PRIMARY KEY, pilot_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, registration TEXT NOT NULL, " +
            "status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','released','completed')), filters JSONB NOT NULL DEFAULT '{}'::jsonb, " +
            "created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP)",
        "CREATE UNIQUE INDEX IF NOT EXISTS operations_route_assignments_one_active_aircraft_idx ON operations_route_assignments(registration) WHERE status='active'",
        "CREATE INDEX IF NOT EXISTS operations_route_assignments_pilot_idx ON operations_route_assignments(pilot_user_id, created_at DESC)",
        "CREATE TABLE IF NOT EXISTS operations_route_assignment_legs (" +
            "id BIGSERIAL PRIMARY KEY, assignment_id BIGINT NOT NULL REFERENCES operations_route_assignments(id) ON DELETE CASCADE, " +
            "plan_id BIGINT NOT NULL REFERENCES operations_flight_plans(id) ON DELETE RESTRICT, leg_order INTEGER NOT NULL CHECK (leg_order BETWEEN 1 AND 3), " +
            "pilot_assignment_added BOOLEAN NOT NULL DEFAULT TRUE, created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP, " +
            "UNIQUE(assignment_id,leg_order), UNIQUE(assignment_id,plan_id))",
        "ALTER TABLE operations_route_assignment_legs ADD COLUMN IF NOT EXISTS pilot_assignment_added BOOLEAN NOT NULL DEFAULT TRUE",
        "CREATE INDEX IF NOT EXISTS operations_route_assignment_legs_plan_idx ON operations_route_assignment_legs(plan_id)"
    ];
    for (const statement of statements) await query(statement);
}

function clean(value, max=120) {
    return String(value == null ? "" : value).replace(/\u0000/g, "").trim().slice(0,max);
}
function registration(value) {
    const v=clean(value,16).toUpperCase();
    return /^[A-Z0-9][A-Z0-9-]{2,14}$/.test(v) ? v : null;
}
function icao(value) {
    const v=clean(value,4).toUpperCase();
    return /^[A-Z0-9]{4}$/.test(v) ? v : null;
}

const OBSERVED_AIRCRAFT_TYPE_LABELS = Object.freeze({
    A20N:"Airbus A320neo", A319:"Airbus A319", A320:"Airbus A320", A321:"Airbus A321",
    A21N:"Airbus A321neo", A333:"Airbus A330-300", A339:"Airbus A330-900neo", A359:"Airbus A350-900",
    A388:"Airbus A380-800", B737:"Boeing 737-700", B738:"Boeing 737-800", B38M:"Boeing 737 MAX 8",
    B752:"Boeing 757-200", B772:"Boeing 777-200", B77L:"Boeing 777-200LR", B77W:"Boeing 777-300ER",
    B788:"Boeing 787-8", B789:"Boeing 787-9", CRJ7:"Bombardier CRJ-700", E190:"Embraer E190", SF34:"Saab 340B"
});

function getFleetAircraftType(value) {
    const requested=clean(value,80).toUpperCase();
    if(!requested)return null;
    const published=EAG_FLEET_AIRCRAFT.find(aircraft=>
        aircraft.icaoType===requested || aircraft.name.toUpperCase()===requested
    );
    if(published)return published;

    const observedName=Object.entries(OBSERVED_AIRCRAFT_TYPE_LABELS)
        .find(([code,name])=>code===requested||name.toUpperCase()===requested);
    const code=observedName?observedName[0]:(/^[A-Z0-9]{2,4}$/.test(requested)?requested:null);
    if(!code)return null;
    return Object.freeze({name:OBSERVED_AIRCRAFT_TYPE_LABELS[code]||code,icaoType:code});
}

function buildAircraftTypeChoices(observedRows=[]) {
    const byCode=new Map(EAG_FLEET_AIRCRAFT.map(item=>[item.icaoType,item]));
    for(const row of observedRows||[]) {
        const raw=typeof row==="string"?row:(row&&(
            row.icao_type||row.icaoType||row.aircraft_type||row.aircraftType
        ));
        const type=getFleetAircraftType(raw);
        if(type)byCode.set(type.icaoType,type);
    }
    return Array.from(byCode.values()).sort((a,b)=>a.name.localeCompare(b.name));
}
function fresh(position, now=Date.now()) {
    const t=new Date(position.verified_at || position.verifiedAt || 0).getTime();
    return Number.isFinite(t) && t>0 && t<=now && now-t<=MAX_POSITION_AGE_MS;
}
function buildVerifiedAircraftPositions(rows, options={}, now=Date.now()) {
    const requestedType=options.aircraftType?getFleetAircraftType(options.aircraftType):null;
    if(options.aircraftType&&!requestedType) return [];
    return (rows||[]).map(raw=>{
        const reg=registration(raw.registration);
        const airport=icao(raw.current_icao||raw.currentIcao);
        const type=getFleetAircraftType(raw.aircraft_type||raw.aircraftType);
        if(!reg||!airport||!type||raw.status!=="available"||!fresh(raw,now)) return null;
        if(requestedType&&type.icaoType!==requestedType.icaoType) return null;
        return {
            registration:reg,
            aircraftType:type.name,
            aircraftTypeCode:type.icaoType,
            currentAirport:airport,
            verifiedAt:new Date(raw.verified_at||raw.verifiedAt).toISOString(),
            locationSource:clean(raw.location_source||raw.locationSource||"operations_verified",80)
        };
    }).filter(Boolean);
}
function buildAutomaticAircraftPositions(rows, options={}, now=Date.now()) {
    const requestedType=options.aircraftType?getFleetAircraftType(options.aircraftType):null;
    if(options.aircraftType&&!requestedType) return [];
    return (rows||[]).map(raw=>{
        const reg=registration(raw.registration);
        const airport=icao(raw.arrival_airport||raw.arrivalAirport);
        const type=getFleetAircraftType(raw.aircraft_type||raw.aircraftType);
        const arrivalAt=new Date(raw.arrival_at||raw.arrivalAt||0).getTime();
        if(!reg||!airport||!type||!Number.isFinite(arrivalAt)||arrivalAt<=0||arrivalAt>now||
            now-arrivalAt>MAX_AUTOMATIC_POSITION_AGE_MS) return null;
        if(requestedType&&type.icaoType!==requestedType.icaoType) return null;
        return {
            registration:reg,
            aircraftType:type.name,
            aircraftTypeCode:type.icaoType,
            currentAirport:airport,
            lastFlightArrivalAt:new Date(arrivalAt).toISOString(),
            positionAgeMinutes:Math.floor((now-arrivalAt)/60000),
            locationSource:"newsky_completed_flight"
        };
    }).filter(Boolean);
}

function buildAircraftFleet(rows, now=Date.now()) {
    const blockedStatuses=new Set(["maintenance","unavailable","reserved"]);
    return (rows||[]).map(raw=>{
        const reg=registration(raw.registration);
        if(!reg)return null;
        const operationsType=getFleetAircraftType(raw.ops_aircraft_type||raw.opsAircraftType);
        const historyType=getFleetAircraftType(raw.aircraft_type||raw.aircraftType);
        const type=operationsType||historyType;
        const arrivalAirport=icao(raw.arrival_airport||raw.arrivalAirport);
        const arrivalAt=new Date(raw.arrival_at||raw.arrivalAt||0).getTime();
        const verifiedAirport=icao(raw.current_icao||raw.currentIcao);
        const verifiedAt=new Date(raw.verified_at||raw.verifiedAt||0).getTime();
        const hasArrival=Boolean(arrivalAirport&&Number.isFinite(arrivalAt)&&arrivalAt>0&&arrivalAt<=now);
        const hasVerification=Boolean(verifiedAirport&&Number.isFinite(verifiedAt)&&verifiedAt>0&&verifiedAt<=now);
        const useOperationsPosition=hasVerification&&(!hasArrival||verifiedAt>=arrivalAt);
        const currentAirport=useOperationsPosition?verifiedAirport:(hasArrival?arrivalAirport:null);
        const positionAt=useOperationsPosition?verifiedAt:(hasArrival?arrivalAt:null);
        const locationSource=useOperationsPosition
            ?clean(raw.location_source||raw.locationSource||"operations_verified",80)
            :(hasArrival?"newsky_completed_flight":null);
        const rawStatus=clean(raw.ops_status||raw.status||"",24).toLowerCase();
        const status=raw.active_assignment===true||raw.active_assignment==="true"||raw.active_assignment===1
            ?"reserved"
            :(blockedStatuses.has(rawStatus)||rawStatus==="available"?rawStatus:(currentAirport?"last-known":"unknown"));
        const positionAgeMinutes=positionAt===null?null:Math.max(0,Math.floor((now-positionAt)/60000));
        const positionAgeMs=positionAgeMinutes===null?null:positionAgeMinutes*60000;
        const positionFreshness=positionAgeMs===null?"unknown"
            :(positionAgeMs<=72*60*60*1000?"recent"
                :(positionAgeMs<=7*24*60*60*1000?"aging"
                    :(positionAgeMs<=30*24*60*60*1000?"stale":"very-stale")));
        const arrivalDate=hasArrival?new Date(arrivalAt).toISOString():null;
        const verifiedDate=hasVerification?new Date(verifiedAt).toISOString():null;
        const positionDate=positionAt===null?null:new Date(positionAt).toISOString();
        const routeEligible=Boolean(currentAirport&&type&&!blockedStatuses.has(status));
        return {
            registration:reg,
            name:clean(raw.aircraft_name||raw.aircraftName||raw.name||reg,120)||reg,
            aircraftType:type?type.name:(clean(raw.aircraft_type||raw.ops_aircraft_type,80)||null),
            aircraftTypeCode:type?type.icaoType:null,
            totalFlights:Math.max(0,Number(raw.total_flights||raw.totalFlights||0)),
            currentAirport,
            lastRecordedDepartureAirport:icao(raw.departure_airport||raw.departureAirport),
            lastRecordedArrivalAirport:arrivalAirport,
            lastFlightDepartureAt:raw.departure_at||raw.departureAt||null,
            lastFlightArrivalAt:arrivalDate,
            lastRecordedDeparture:raw.departure_at||raw.departureAt||null,
            lastRecordedDurationMinutes:Number(raw.duration_minutes||raw.durationMinutes||0)||0,
            lastRecordedAircraft:clean(raw.aircraft_name||raw.aircraftName||'',120),
            positionAt:positionDate,
            positionAgeMinutes,
            positionFreshness,
            positionSource:locationSource,
            locationSource,
            positionStatus:rawStatus||"unverified",
            status,
            verifiedAt,
            positionVerifiedAt:verifiedDate,
            positionFresh:Boolean(useOperationsPosition&&positionAgeMs!==null&&positionAgeMs<=MAX_POSITION_AGE_MS),
            routeEligible,
            notes:clean(raw.notes||"",500)
        };
    }).filter(Boolean).sort((a,b)=>{
        const airportA=a.currentAirport?0:1,airportB=b.currentAirport?0:1;
        return airportA-airportB||a.registration.localeCompare(b.registration);
    });
}

function buildAircraftBasedRouteCandidates(routeRows, fleetRows, options={}) {
    const selectedType=options.aircraftType?getFleetAircraftType(options.aircraftType):null;
    if(options.aircraftType&&!selectedType)return [];
    const eligible=(fleetRows||[]).filter(aircraft=>
        aircraft&&aircraft.routeEligible!==false&&icao(aircraft.currentAirport)&&
        /^[A-Z0-9]{2,4}$/.test(String(aircraft.aircraftTypeCode||""))&&
        (!selectedType||aircraft.aircraftTypeCode===selectedType.icaoType)
    );
    const typeCodes=selectedType?[selectedType.icaoType]:Array.from(new Set(eligible.map(item=>item.aircraftTypeCode)));
    const candidates=[];
    for(const typeCode of typeCodes){
        const type=getFleetAircraftType(typeCode);
        const stationed=eligible.filter(item=>item.aircraftTypeCode===typeCode);
        if(!stationed.length||!type)continue;
        const airports=Array.from(new Set(stationed.map(item=>item.currentAirport)));
        const matchingRows=(routeRows||[]).filter(row=>
            String(row.aircraft_type||row.aircraftType||"").trim().toUpperCase()===typeCode
        );
        const routes=buildHistoricalRouteCandidates(matchingRows,{
            ...options,
            aircraftType:typeCode,
            startAirports:airports
        });
        for(const route of routes){
            const aircraftOptions=stationed.filter(item=>item.currentAirport===route.legs[0].departure)
                .sort((a,b)=>(a.positionAgeMinutes??Number.MAX_SAFE_INTEGER)-(b.positionAgeMinutes??Number.MAX_SAFE_INTEGER));
            if(!aircraftOptions.length)continue;
            route.aircraftTypeCode=typeCode;
            route.aircraftType=type.name;
            route.assignedAircraft=aircraftOptions[0];
            route.matchingAircraftCount=aircraftOptions.length;
            candidates.push(route);
        }
    }
    return candidates;
}

function durationFits(minutes, filter) {
    if(filter==="short") return minutes<=180;
    if(filter==="medium") return minutes>180 && minutes<=300;
    if(filter==="long") return minutes>300;
    return true;
}
function isEurope(code) { return /^[EL]/.test(String(code||"").toUpperCase()); }

function buildHistoricalRouteCandidates(routeRows, options={}) {
    const region=options.region==="europe"?"europe":"all";
    const requestedAircraftType=options.aircraftType?getFleetAircraftType(options.aircraftType):null;
    if(options.aircraftType&&!requestedAircraftType) return [];
    const requestedLegs=Number.isInteger(Number(options.legs))&&Number(options.legs)>=1&&Number(options.legs)<=3?Number(options.legs):1;
    const maxValue=Number(options.maxDurationMinutes);
    const maxDurationMinutes=Number.isInteger(maxValue)&&maxValue>=60&&maxValue<=720?maxValue:360;
    const outgoing=new Map();

    for(const raw of routeRows||[]) {
        const routeAircraftType=clean(raw.aircraft_type||raw.aircraftType,80).toUpperCase();
        if(requestedAircraftType&&routeAircraftType!==requestedAircraftType.icaoType) continue;
        const departure=icao(raw.departure||raw.dep_icao);
        const arrival=icao(raw.arrival||raw.arr_icao);
        const durationMinutes=Math.round(Number(raw.duration_minutes??raw.durationMinutes));
        const distanceNm=Math.round(Number(raw.distance_nm??raw.distanceNm??0));
        const flownCount=Math.max(1,Math.round(Number(raw.flown_count??raw.flownCount??1)));
        if(!departure||!arrival||departure===arrival||!Number.isFinite(durationMinutes)||durationMinutes<10||durationMinutes>900) continue;
        if(region==="europe"&&(!isEurope(departure)||!isEurope(arrival))) continue;
        const edge={departure,arrival,durationMinutes,distanceNm:Number.isFinite(distanceNm)&&distanceNm>0?distanceNm:0,flownCount};
        if(!outgoing.has(departure)) outgoing.set(departure,[]);
        outgoing.get(departure).push(edge);
    }

    const candidates=[];
    function walk(startAirport,currentAirport,legs,visitedAirports,totalDuration,totalDistance,totalHistoricalFlights) {
        if(legs.length===requestedLegs) {
            const routeCodes=[startAirport,...legs.map(leg=>leg.arrival)];
            candidates.push({
                routeCode:routeCodes.join("-"),
                legs,
                totalDurationMinutes:totalDuration,
                totalDistanceNm:totalDistance,
                distanceAvailable:legs.every(leg=>leg.distanceNm>0),
                historicalFlightCount:totalHistoricalFlights
            });
            return;
        }

        for(const edge of outgoing.get(currentAirport)||[]) {
            const nextDuration=totalDuration+edge.durationMinutes;
            if(nextDuration>maxDurationMinutes) continue;
            const finalLeg=legs.length+1===requestedLegs;
            const closesLoop=edge.arrival===startAirport;
            if(visitedAirports.has(edge.arrival)&&!(finalLeg&&closesLoop)) continue;
            if(closesLoop&&!finalLeg) continue;

            const nextVisited=new Set(visitedAirports);
            nextVisited.add(edge.arrival);
            walk(startAirport,edge.arrival,legs.concat(edge),nextVisited,nextDuration,
                totalDistance+edge.distanceNm,totalHistoricalFlights+edge.flownCount);
        }
    }

    const eligibleStartAirports=Array.isArray(options.startAirports)
        ? new Set(options.startAirports.map(icao).filter(Boolean))
        : null;
    for(const startAirport of outgoing.keys()) {
        if(eligibleStartAirports&&!eligibleStartAirports.has(startAirport)) continue;
        walk(startAirport,startAirport,[],new Set([startAirport]),0,0,0);
    }
    return candidates;
}

function buildHistoricalRouteCandidatesWithAircraftPreference(routeRows,options={},recentAircraftRows=[]) {
    const historicalOptions={...options};
    delete historicalOptions.startAirports;
    const historicalCandidates=buildHistoricalRouteCandidates(routeRows,historicalOptions);
    if(options.preferRecentAircraft!==true) {
        return {candidates:historicalCandidates,usedRecentAircraft:false,fellBackToHistory:false};
    }

    const recentAirports=Array.from(new Set((recentAircraftRows||[])
        .map(item=>icao(item&&(
            item.currentAirport||item.current_airport||item.arrival_airport
        )))
        .filter(Boolean)));
    const recentCandidates=recentAirports.length
        ?buildHistoricalRouteCandidates(routeRows,{...historicalOptions,startAirports:recentAirports})
        :[];

    if(recentCandidates.length) {
        return {candidates:recentCandidates,usedRecentAircraft:true,fellBackToHistory:false};
    }

    // Recent aircraft data is a preference, never a reason to hide otherwise
    // valid historical routes. Return the real historical candidates and let
    // the UI make clear that no recent airframe could be matched.
    return {candidates:historicalCandidates,usedRecentAircraft:false,fellBackToHistory:true};
}

function explainNoRouteCandidates(fleetRows,planRows,now=Date.now()) {
    const eligibleAircraftCount=(fleetRows||[]).filter(p=>registration(p.registration)&&p.status==="available"&&
        icao(p.current_icao)&&clean(p.aircraft_type,80)&&fresh(p,now)).length;
    const publishedPlansInRange=(planRows||[]).length;
    let message;
    if(!eligibleAircraftCount&&!publishedPlansInRange) {
        message="No aircraft is currently verified and available, and no future published flight plans exist for the selected date. Operations staff must verify a real aircraft's current airport and type, then publish future scheduled legs.";
    } else if(!eligibleAircraftCount) {
        message="There are "+publishedPlansInRange+" published plan(s) in the selected date range, but no aircraft has a current operations-verified airport and type. Operations staff must verify at least one real aircraft.";
    } else if(!publishedPlansInRange) {
        message="There are "+eligibleAircraftCount+" verified aircraft available, but no future published flight plans exist in the selected date range. Add and publish real scheduled legs in Operations Center.";
    } else {
        message="There are "+eligibleAircraftCount+" verified aircraft and "+publishedPlansInRange+" published plan(s) in the selected date range, but none match the chosen area, duration and leg count. Try adjusting the sliders or ask Operations to publish more flights.";
    }
    return {ready:eligibleAircraftCount>0&&publishedPlansInRange>0,eligibleAircraftCount,publishedPlansInRange,message};
}

function buildRouteCandidates(plansInput, fleetInput, options={}, now=Date.now()) {
    const from=new Date(options.from).getTime(), to=new Date(options.to).getTime();
    if(!Number.isFinite(from)||!Number.isFinite(to)||to<=from||to-from>8*86400000) throw new Error("Choose a valid date window of no more than seven days.");
    const region=options.region==="europe"?"europe":"all";
    const style=["any","one-way","round-trip","multi-leg"].includes(options.style)?options.style:"any";
    const length=["any","short","medium","long"].includes(options.length)?options.length:"any";
    const requestedLegs=Number.isInteger(Number(options.legs))&&Number(options.legs)>=1&&Number(options.legs)<=3?Number(options.legs):null;
    const maxDurationValue=Number(options.maxDurationMinutes);
    const maxDurationMinutes=Number.isInteger(maxDurationValue)&&maxDurationValue>=60&&maxDurationValue<=720?maxDurationValue:null;
    const type=clean(options.aircraftType,80).toLowerCase();
    const fleet=(fleetInput||[]).filter(p=>registration(p.registration)&&p.status==="available"&&icao(p.current_icao)&&
        clean(p.aircraft_type,80)&&(!type||clean(p.aircraft_type,80).toLowerCase()===type)&&fresh(p,now));
    const byRegistration=new Map();
    for(const raw of plansInput||[]) {
        const reg=registration(raw.aircraft_registration||raw.aircraftRegistration);
        const dep=icao(raw.departure_icao||raw.departureIcao), arr=icao(raw.arrival_icao||raw.arrivalIcao);
        const time=new Date(raw.scheduled_departure||raw.scheduledDeparture).getTime();
        const mins=Number(raw.estimated_duration_minutes||raw.estimatedDurationMinutes);
        const cap=Number(raw.capacity||1), count=Number(raw.pilot_count||raw.pilotCount||0);
        if(!reg||!dep||!arr||dep===arr||!Number.isFinite(time)||time<now||time<from||time>=to||
            !Number.isInteger(mins)||mins<1||mins>1800||raw.status!=="planned"||raw.published===false||count>=cap) continue;
        if(region==="europe"&&(!isEurope(dep)||!isEurope(arr))) continue;
        if(!byRegistration.has(reg)) byRegistration.set(reg,[]);
        byRegistration.get(reg).push({id:Number(raw.id),flightNumber:clean(raw.flight_number||raw.flightNumber,16),
            departure:dep,arrival:arr,scheduledDeparture:new Date(time).toISOString(),scheduledMs:time,durationMinutes:mins,
            aircraftRegistration:reg,aircraft:clean(raw.aircraft,100)});
    }
    const candidates=[];
    for(const plane of fleet) {
        const reg=registration(plane.registration), startAirport=icao(plane.current_icao);
        const list=(byRegistration.get(reg)||[]).sort((a,b)=>a.scheduledMs-b.scheduledMs);
        const found=new Map();
        function walk(airport,chosen,earliest) {
            const legLimit=requestedLegs||3;
            if(chosen.length>=legLimit) return;
            const prev=chosen[chosen.length-1];
            for(const leg of list) {
                if(leg.departure!==airport||chosen.some(x=>x.id===leg.id)||leg.scheduledMs<earliest) continue;
                if(prev) {
                    const gap=(leg.scheduledMs-(prev.scheduledMs+prev.durationMinutes*60000))/60000;
                    if(gap<MIN_TURNAROUND_MINUTES||gap>MAX_TURNAROUND_MINUTES) continue;
                }
                const next=chosen.concat(leg), total=next.reduce((n,x)=>n+x.durationMinutes,0);
                const returned=next.length>=2&&leg.arrival===startAirport;
                const matches=requestedLegs!==null?next.length===requestedLegs:
                    (style==="any"||(style==="one-way"&&next.length===1)||(style==="round-trip"&&returned)||(style==="multi-leg"&&next.length>=2));
                const withinDuration=maxDurationMinutes!==null?total<=maxDurationMinutes:durationFits(total,length);
                if(matches&&withinDuration) {
                    const key=next.map(x=>x.id).join("-");
                    found.set(key,{registration:reg,aircraftType:clean(plane.aircraft_type,80),currentAirport:startAirport,
                        positionVerifiedAt:plane.verified_at,positionSource:plane.location_source||"operations_verified",
                        totalDurationMinutes:total,legs:next.map(x=>({planId:x.id,flightNumber:x.flightNumber,departure:x.departure,
                            arrival:x.arrival,scheduledDeparture:x.scheduledDeparture,durationMinutes:x.durationMinutes,aircraft:x.aircraft}))});
                }
                if(next.length<legLimit&&!(style==="round-trip"&&returned)) {
                    walk(leg.arrival,next,leg.scheduledMs+(leg.durationMinutes+MIN_TURNAROUND_MINUTES)*60000);
                }
            }
        }
        walk(startAirport,[],from);
        candidates.push(...found.values());
    }
    return candidates;
}

function registerRouteCentreRoutes(app,{query,pool,authenticate}) {
    function requirePermission(permission) {
        const permissions={super_admin:["*"],admin:["operations.read","operations.write"],
            operations_manager:["operations.read","operations.write"],analyst:["operations.read"],viewer:["operations.read"]};
        return (req,res,next)=>authenticate(req,res,async()=>{
            try {
                const username=String(req.user&&req.user.username||"").trim().toLowerCase();
                const roots=String(process.env.ADMIN_USERNAMES||"").split(",").map(x=>x.trim().toLowerCase()).filter(Boolean);
                if(username&&roots.includes(username)) return next();
                const roleResult=await query("SELECT role FROM platform_admin_roles WHERE user_id=$1",[req.user.id]);
                const allowed=permissions[roleResult.rows[0]&&roleResult.rows[0].role]||[];
                if(!allowed.includes("*")&&!allowed.includes(permission)) return res.status(403).json({error:"You do not have permission to manage Route Centre data."});
                next();
            } catch(error) {
                console.error("Route Centre permission check failed:",error.message);
                res.status(500).json({error:"Unable to verify Route Centre permissions."});
            }
        });
    }
    async function fleet(db={query}) {
        const result=await db.query(
            "WITH registrations AS ("+
                "SELECT UPPER(BTRIM(aircraft_registration)) AS registration,"+
                "MAX(NULLIF(BTRIM(aircraft),'')) AS aircraft_name,COUNT(*)::INTEGER AS total_flights "+
                "FROM newsky_airline_flights WHERE aircraft_registration IS NOT NULL AND BTRIM(aircraft_registration)<>'' "+
                "GROUP BY UPPER(BTRIM(aircraft_registration)) "+
                "UNION ALL SELECT UPPER(BTRIM(s.registration)) AS registration,NULL::text AS aircraft_name,0::INTEGER AS total_flights "+
                "FROM operations_aircraft_state s WHERE s.registration IS NOT NULL AND BTRIM(s.registration)<>'' "+
                "AND NOT EXISTS (SELECT 1 FROM newsky_airline_flights f WHERE UPPER(BTRIM(f.aircraft_registration))=UPPER(BTRIM(s.registration)))"+
            ") "+
            "SELECT r.registration,r.aircraft_name,r.total_flights,"+
                "latest.aircraft_type,latest.dep_icao AS departure_airport,latest.arr_icao AS arrival_airport,"+
                "latest.dep_time AS departure_at,latest.duration AS duration_minutes,latest.arrival_at,"+
                "s.aircraft_type AS ops_aircraft_type,s.current_icao,s.status AS ops_status,"+
                "s.verified_at,s.location_source,s.notes,"+
                "EXISTS(SELECT 1 FROM operations_route_assignments a WHERE UPPER(BTRIM(a.registration))=r.registration AND a.status='active') AS active_assignment "+
            "FROM registrations r "+
            "LEFT JOIN LATERAL ("+
                "SELECT f.aircraft_type,f.dep_icao,f.arr_icao,f.dep_time,f.duration,"+
                    "(f.dep_time::timestamptz+f.duration*INTERVAL '1 minute') AS arrival_at "+
                "FROM newsky_airline_flights f "+
                "WHERE UPPER(BTRIM(f.aircraft_registration))=r.registration "+
                    "AND f.dep_time ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T' "+
                    "AND pg_input_is_valid(f.dep_time,'timestamptz') "+
                    "AND f.duration BETWEEN 10 AND 1800 "+
                    "AND BTRIM(f.arr_icao) ~ '^[A-Za-z0-9]{4}$' "+
                    "AND (f.dep_time::timestamptz+f.duration*INTERVAL '1 minute')<=CURRENT_TIMESTAMP "+
                "ORDER BY (f.dep_time::timestamptz+f.duration*INTERVAL '1 minute') DESC,f.synced_at DESC "+
                "LIMIT 1"+
            ") latest ON TRUE "+
            "LEFT JOIN operations_aircraft_state s ON UPPER(BTRIM(s.registration))=r.registration "+
            "ORDER BY r.registration"
        );
        return buildAircraftFleet(result.rows);
    }
    async function airports() {
        // A station must be a possible departure point, not merely an airport
        // that appears as an arrival somewhere in historical flight records.
        const r=await query("SELECT DISTINCT UPPER(BTRIM(dep_icao)) AS airport FROM newsky_airline_flights "+
            "WHERE BTRIM(dep_icao) ~ '^[A-Za-z0-9]{4}$' AND BTRIM(arr_icao) ~ '^[A-Za-z0-9]{4}$' "+
            "AND UPPER(BTRIM(dep_icao))<>UPPER(BTRIM(arr_icao)) AND duration BETWEEN 10 AND 900 ORDER BY airport");
        return r.rows.map(x=>x.airport);
    }
    async function audit(req,action,id,details) {
        try { await query("INSERT INTO platform_audit_log(actor_id,actor_username,action,target_type,target_id,details) VALUES($1,$2,$3,'route_centre',$4,$5::jsonb)",
            [req.user.id,req.user.username||"unknown",action,String(id||""),JSON.stringify(details||{})]); }
        catch(error) { console.warn("Route Centre audit entry failed:",error.message); }
    }

    app.get("/api/operations/route-centre",async(req,res)=>{
        try {
            const [summary,sync,typeRows]=await Promise.all([
                query("WITH valid AS (SELECT UPPER(BTRIM(dep_icao)) dep,UPPER(BTRIM(arr_icao)) arr FROM newsky_airline_flights "+
                    "WHERE dep_icao ~ '^[A-Za-z0-9]{4}$' AND arr_icao ~ '^[A-Za-z0-9]{4}$' AND dep_icao<>arr_icao AND duration>0), "+
                    "airports AS (SELECT dep airport FROM valid UNION SELECT arr airport FROM valid), "+
                    "pairs AS (SELECT dep,arr FROM valid GROUP BY dep,arr) "+
                    "SELECT (SELECT COUNT(*)::INTEGER FROM valid) AS imported_flights,"+
                    "(SELECT COUNT(*)::INTEGER FROM pairs) AS route_pairs,(SELECT COUNT(*)::INTEGER FROM airports) AS airports"),
                query("SELECT status,last_completed_at,last_error FROM flight_sync_state WHERE sync_key='global' LIMIT 1"),
                query("SELECT DISTINCT UPPER(BTRIM(aircraft_type)) AS icao_type FROM newsky_airline_flights "+
                    "WHERE aircraft_type IS NOT NULL AND BTRIM(aircraft_type)<>'' ORDER BY icao_type")
            ]);
            const counts=summary.rows[0]||{};
            const aircraftTypes=buildAircraftTypeChoices(typeRows.rows);
            res.set("Cache-Control","no-store");
            return res.json({
                importedFlights:Number(counts.imported_flights||0),
                routePairCount:Number(counts.route_pairs||0),
                airportCount:Number(counts.airports||0),
                observedAircraftTypeCount:typeRows.rows.length,
                sync:sync.rows[0]||null,
                aircraftTypes,
                newSkySyncConfigured:Boolean(process.env.NEWSKY_API_KEY),
                newSkyLiveMapUrl:"https://newsky.app/map/ecv"
            });
        } catch(error) {
            console.error("Route Centre public data failed:",error.message);
            return res.status(500).json({error:"Unable to load imported route history."});
        }
    });

    app.get("/api/operations/route-centre/aircraft",async(req,res)=>{
        try {
            const aircraft=await fleet();
            const publicAircraft=aircraft.map(({notes,...item})=>item);
            const aircraftTypes=buildAircraftTypeChoices(publicAircraft.map(item=>item.aircraftTypeCode).filter(Boolean));
            const positions=publicAircraft.filter(item=>item.currentAirport);
            const sync=await query("SELECT last_completed_at,airline_flights_full_synced_at,status,last_error FROM flight_sync_state WHERE sync_key='global' LIMIT 1");
            res.set("Cache-Control","no-store");
            return res.json({
                aircraft:publicAircraft,
                aircraftCount:publicAircraft.length,
                locatedAircraftCount:positions.length,
                recentPositionCount:positions.filter(item=>item.positionFreshness==="recent").length,
                olderPositionCount:positions.filter(item=>["aging","stale","very-stale"].includes(item.positionFreshness)).length,
                aircraftTypes,
                sync:sync.rows[0]||null,
                liveMapUrl:"https://newsky.app/map/ecv"
            });
        } catch(error) {
            console.error("Route Centre public fleet failed:",error.message);
            return res.status(500).json({error:"Unable to load the aircraft position register."});
        }
    });

    app.get("/api/platform/route-centre/fleet",requirePermission("operations.read"),async(req,res)=>{
        try {
            const aircraft=await fleet();
            const aircraftTypes=buildAircraftTypeChoices(aircraft.map(item=>item.aircraftTypeCode).filter(Boolean));
            res.set("Cache-Control","no-store");
            return res.json({fleet:aircraft,airports:await airports(),aircraftTypes});
        } catch(error) {
            console.error("Route Centre fleet failed:",error.message);
            return res.status(500).json({error:"Unable to load the observed aircraft fleet."});
        }
    });

    app.put("/api/platform/route-centre/fleet/:registration",requirePermission("operations.write"),async(req,res)=>{
        const reg=registration(req.params.registration),requestedType=clean(req.body&&req.body.aircraftType,80),
            selectedType=requestedType?getFleetAircraftType(requestedType):null,type=selectedType?selectedType.icaoType:"",
            airport=icao(req.body&&req.body.currentIcao),status=clean(req.body&&req.body.status,20),notes=clean(req.body&&req.body.notes,500);
        if(!reg)return res.status(400).json({error:"Enter a valid aircraft registration."});
        if(!["available","maintenance","unavailable","unverified"].includes(status))return res.status(400).json({error:"Choose an available, maintenance, unavailable or unverified status."});
        try {
            const known=await query("SELECT 1 FROM newsky_airline_flights WHERE UPPER(BTRIM(aircraft_registration))=$1 LIMIT 1",[reg]);
            if(!known.rows.length)return res.status(404).json({error:"This registration has not been observed in imported NewSky flight history."});
            const active=await query("SELECT id FROM operations_route_assignments WHERE registration=$1 AND status='active' LIMIT 1",[reg]);
            if(active.rows.length)return res.status(409).json({error:"This aircraft is reserved in an active Route Centre assignment. The pilot must release or reconcile it first."});
            if(status==="available") {
                if(!selectedType||!airport)return res.status(400).json({error:"An available aircraft needs a published Echo Air Group aircraft type and a verified airport."});
                const exists=await query("SELECT 1 FROM newsky_airline_flights WHERE UPPER(BTRIM(dep_icao))=$1 "+
                    "AND BTRIM(dep_icao) ~ '^[A-Za-z0-9]{4}$' AND BTRIM(arr_icao) ~ '^[A-Za-z0-9]{4}$' "+
                    "AND UPPER(BTRIM(arr_icao))<>$1 AND duration BETWEEN 10 AND 900 LIMIT 1",[airport]);
                if(!exists.rows.length)return res.status(400).json({error:"Choose a departure airport with at least one valid completed Echo Air Group route in imported NewSky history."});
            }
            const saved=await query("INSERT INTO operations_aircraft_state(registration,aircraft_type,current_icao,status,verified_at,location_source,updated_by,notes,updated_at) "+
                "VALUES($1,$2,$3,$4,CASE WHEN $4='available' THEN CURRENT_TIMESTAMP ELSE NULL END,'operations_verified',$5,$6,CURRENT_TIMESTAMP) "+
                "ON CONFLICT(registration) DO UPDATE SET aircraft_type=EXCLUDED.aircraft_type,current_icao=EXCLUDED.current_icao,status=EXCLUDED.status,verified_at=EXCLUDED.verified_at,"+
                "location_source='operations_verified',reservation_id=NULL,updated_by=EXCLUDED.updated_by,notes=EXCLUDED.notes,updated_at=CURRENT_TIMESTAMP "+
                "RETURNING registration,aircraft_type,current_icao,status,verified_at,location_source,updated_at",
                [reg,type,airport,status,req.user.id,notes]);
            await audit(req,"aircraft.position.update",reg,{status,currentAirport:airport,aircraftType:selectedType?selectedType.name:null,aircraftTypeCode:type});
            return res.json({aircraft:saved.rows[0],message:status==="available"?"Aircraft station verified and saved.":"Aircraft status updated."});
        } catch(error) { console.error("Route Centre aircraft update failed:",error.message);return res.status(500).json({error:"Unable to update aircraft status."}); }
    });

    app.post("/api/operations/route-centre/generate",async(req,res)=>{
        try {
            res.set("Cache-Control","no-store");
            const legs=Number(req.body&&req.body.legs);
            const maxDurationMinutes=Number(req.body&&req.body.maxDurationMinutes);
            const region=req.body&&req.body.region==="europe"?"europe":"all";
            const requestedAircraftType=String(req.body&&req.body.aircraftType||"").trim().toUpperCase();
            const selectedAircraft=requestedAircraftType?getFleetAircraftType(requestedAircraftType):null;
            if(!Number.isInteger(legs)||legs<1||legs>3)
                return res.status(400).json({error:"Choose between 1 and 3 route legs."});
            if(!Number.isInteger(maxDurationMinutes)||maxDurationMinutes<60||maxDurationMinutes>720)
                return res.status(400).json({error:"Choose a maximum route duration between 1 and 12 hours."});
            if(requestedAircraftType&&!selectedAircraft)
                return res.status(400).json({error:"Choose an aircraft from the observed Echo Air Group fleet."});

            const [aircraft,routeResult]=await Promise.all([
                fleet(),
                query(
                    "SELECT UPPER(BTRIM(dep_icao)) AS departure,UPPER(BTRIM(arr_icao)) AS arrival,"+
                    "UPPER(BTRIM(aircraft_type)) AS aircraft_type,"+
                    "ROUND(AVG(duration)::numeric)::INTEGER AS duration_minutes,"+
                    "ROUND(AVG(NULLIF(distance,0))::numeric)::INTEGER AS distance_nm,"+
                    "COUNT(*)::INTEGER AS flown_count "+
                    "FROM newsky_airline_flights "+
                    "WHERE LENGTH(BTRIM(dep_icao))=4 AND BTRIM(dep_icao) ~ '^[A-Za-z0-9]{4}$' "+
                    "AND LENGTH(BTRIM(arr_icao))=4 AND BTRIM(arr_icao) ~ '^[A-Za-z0-9]{4}$' "+
                    "AND UPPER(BTRIM(dep_icao))<>UPPER(BTRIM(arr_icao)) "+
                    "AND aircraft_type IS NOT NULL AND BTRIM(aircraft_type)<>'' "+
                    "AND duration BETWEEN 10 AND 900 "+
                    "AND dep_time ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T' "+
                    "AND pg_input_is_valid(dep_time,'timestamptz') "+
                    "AND (dep_time::timestamptz+duration*INTERVAL '1 minute')<=CURRENT_TIMESTAMP "+
                    (selectedAircraft?"AND UPPER(BTRIM(aircraft_type))=$1 ":"")+
                    "GROUP BY UPPER(BTRIM(dep_icao)),UPPER(BTRIM(arr_icao)),UPPER(BTRIM(aircraft_type)) "+
                    "ORDER BY departure,arrival,aircraft_type",
                    selectedAircraft?[selectedAircraft.icaoType]:[]
                )
            ]);

            const locatedAircraft=aircraft.filter(item=>item.currentAirport);
            const eligibleAircraft=aircraft.filter(item=>item.routeEligible&&item.currentAirport&&item.aircraftTypeCode);
            const candidates=buildAircraftBasedRouteCandidates(routeResult.rows,aircraft,{
                region,legs,maxDurationMinutes,aircraftType:selectedAircraft?selectedAircraft.icaoType:""
            });
            if(!candidates.length) {
                const typeAircraft=eligibleAircraft.filter(item=>!selectedAircraft||item.aircraftTypeCode===selectedAircraft.icaoType);
                const regionLabel=region==="europe"?"Europe":"worldwide";
                let message;
                if(!typeAircraft.length) {
                    message=selectedAircraft
                        ?"No "+selectedAircraft.name+" has a usable last-known airport in the imported airline register. The aircraft is still listed in the fleet when a registration exists, but a route cannot start without a recorded airport."
                        :"No aircraft currently has a usable recorded airport and aircraft type. Check the imported NewSky flight history and the aircraft position register.";
                } else {
                    const stations=Array.from(new Set(typeAircraft.map(item=>item.currentAirport))).sort();
                    message="There are "+typeAircraft.length+" eligible aircraft with recorded stations"+
                        (stations.length?": "+stations.join(", "):"")+
                        ", but no completed "+regionLabel+" route of "+legs+" leg(s) from those stations matches the selected maximum of "+maxDurationMinutes+
                        " airborne minutes. Route Centre will not invent a route or start it at an airport without a matching aircraft.";
                }
                return res.json({
                    route:null,candidateCount:0,routePairCount:routeResult.rows.length,
                    aircraftCount:aircraft.length,locatedAircraftCount:locatedAircraft.length,
                    eligibleAircraftCount:eligibleAircraft.length,
                    aircraftType:selectedAircraft?selectedAircraft.icaoType:null,
                    message
                });
            }

            const requestedExclusions=Array.isArray(req.body&&req.body.excludeRoutes)
                ?req.body.excludeRoutes.slice(0,30)
                :[req.body&&req.body.excludeRoute];
            const excluded=new Set(requestedExclusions.map(value=>clean(value,32))
                .filter(value=>/^[A-Z0-9]{4}(?:-[A-Z0-9]{4}){1,3}$/.test(value)));
            const alternatives=excluded.size?candidates.filter(route=>!excluded.has(route.routeCode)):candidates;
            const available=alternatives.length?alternatives:candidates;
            const route=available[crypto.randomInt(available.length)];
            const plane=route.assignedAircraft;
            const ageText=plane.positionAgeMinutes===null
                ?"position age unknown"
                :(plane.positionAgeMinutes<60?plane.positionAgeMinutes+" minutes ago":
                    (plane.positionAgeMinutes<1440?Math.floor(plane.positionAgeMinutes/60)+" hours ago":
                        Math.floor(plane.positionAgeMinutes/1440)+" days ago"));
            const sourceText=plane.locationSource==="operations_verified"
                ?"last Operations-verified station"
                :"last completed NewSky arrival";
            return res.json({
                route,candidateCount:available.length,routePairCount:routeResult.rows.length,
                aircraftCount:aircraft.length,locatedAircraftCount:locatedAircraft.length,
                eligibleAircraftCount:eligibleAircraft.length,
                aircraftType:plane.aircraftTypeCode,
                message:"Route matched to "+plane.registration+" ("+plane.aircraftType+") at "+plane.currentAirport+", based on its "+sourceText+" "+ageText+
                    ". This is the best recorded station, not live parking telemetry. Confirm the aircraft in NewSky/Operations before departure."
            });
        } catch(error) {
            console.error("Route Centre aircraft-based generation failed:",error.message);
            return res.status(500).json({error:"The aircraft-based route generator could not complete."});
        }
    });

    app.post("/api/operations/route-centre/assignments",authenticate,async(req,res)=>{
        const reg=registration(req.body&&req.body.registration),ids=Array.isArray(req.body&&req.body.planIds)?req.body.planIds.map(Number):[];
        if(!reg||ids.length<1||ids.length>3||ids.some(x=>!Number.isSafeInteger(x)||x<1)||new Set(ids).size!==ids.length)
            return res.status(400).json({error:"The generated assignment is invalid. Generate a new assignment and try again."});
        const client=await pool.connect();
        try {
            await client.query("BEGIN");
            const stateResult=await client.query("SELECT * FROM operations_aircraft_state WHERE registration=$1 FOR UPDATE",[reg]);
            const state=stateResult.rows[0];
            if(!state||state.status!=="available"||!fresh(state)||!icao(state.current_icao)) {
                await client.query("ROLLBACK");return res.status(409).json({error:"This aircraft's station is no longer verified and available. Generate a new assignment."});
            }
            const active=await client.query("SELECT id FROM operations_route_assignments WHERE registration=$1 AND status='active' LIMIT 1",[reg]);
            if(active.rows.length) { await client.query("ROLLBACK");return res.status(409).json({error:"This aircraft is already reserved for another assignment."}); }
            const rows=await client.query("SELECT p.id,p.departure_icao,p.arrival_icao,p.scheduled_departure,p.estimated_duration_minutes,p.aircraft_registration,p.status,p.published,p.capacity,"+
                "(SELECT COUNT(*)::INTEGER FROM operations_flight_plan_pilots pp WHERE pp.plan_id=p.id) pilot_count,"+
                "EXISTS(SELECT 1 FROM operations_flight_plan_pilots pp WHERE pp.plan_id=p.id AND pp.user_id=$2) already_assigned "+
                "FROM operations_flight_plans p WHERE p.id=ANY($1::bigint[]) ORDER BY p.scheduled_departure FOR UPDATE OF p",[ids,req.user.id]);
            const plans=rows.rows;
            if(plans.length!==ids.length||plans.some((p,i)=>Number(p.id)!==ids[i])) {
                await client.query("ROLLBACK");return res.status(409).json({error:"One or more scheduled legs have changed. Generate a new assignment."});
            }
            let airport=state.current_icao,arrivalTime=null;
            for(const p of plans) {
                if(p.aircraft_registration!==reg||p.status!=="planned"||p.published!==true||new Date(p.scheduled_departure).getTime()<=Date.now()||
                    (!p.already_assigned&&Number(p.pilot_count)>=Number(p.capacity))||icao(p.departure_icao)!==airport) {
                    await client.query("ROLLBACK");return res.status(409).json({error:"The schedule, aircraft, route sequence or pilot capacity changed. Generate a new assignment."});
                }
                const departureTime=new Date(p.scheduled_departure).getTime();
                if(arrivalTime!==null) {
                    const gap=(departureTime-arrivalTime)/60000;
                    if(gap<MIN_TURNAROUND_MINUTES||gap>MAX_TURNAROUND_MINUTES) {
                        await client.query("ROLLBACK");return res.status(409).json({error:"The connection between scheduled legs is no longer valid. Generate a new assignment."});
                    }
                }
                airport=icao(p.arrival_icao);
                arrivalTime=departureTime+Number(p.estimated_duration_minutes)*60000;
            }
            const inserted=await client.query("INSERT INTO operations_route_assignments(pilot_user_id,registration,status,filters) VALUES($1,$2,'active',$3::jsonb) RETURNING id",
                [req.user.id,reg,JSON.stringify({source:"route-centre-generator"})]);
            const assignmentId=Number(inserted.rows[0].id);
            for(let i=0;i<plans.length;i++) {
                const planId=Number(plans[i].id);
                await client.query("INSERT INTO operations_route_assignment_legs(assignment_id,plan_id,leg_order,pilot_assignment_added) VALUES($1,$2,$3,$4)",[assignmentId,planId,i+1,!plans[i].already_assigned]);
                if (!plans[i].already_assigned) {
                    await client.query("INSERT INTO operations_flight_plan_pilots(plan_id,user_id) VALUES($1,$2)",[planId,req.user.id]);
                }
                await client.query("UPDATE operations_flight_plans SET pilot_user_id=COALESCE(pilot_user_id,$1),updated_at=CURRENT_TIMESTAMP WHERE id=$2",[req.user.id,planId]);
            }
            await client.query("UPDATE operations_aircraft_state SET status='reserved',reservation_id=$1,updated_at=CURRENT_TIMESTAMP WHERE registration=$2",[assignmentId,reg]);
            await client.query("COMMIT");
            await audit(req,"assignment.claim",assignmentId,{registration:reg,planIds:ids});
            return res.status(201).json({id:assignmentId,assigned:true,registration:reg,message:"The aircraft and scheduled legs have been reserved for your account."});
        } catch(error) {
            await client.query("ROLLBACK").catch(()=>{});
            if(error.code==="23505")return res.status(409).json({error:"This aircraft has just been assigned to another pilot. Generate a new assignment."});
            console.error("Route Centre assignment failed:",error.message);
            return res.status(500).json({error:"Unable to reserve this assignment."});
        } finally { client.release(); }
    });

    app.get("/api/operations/route-centre/assignments",authenticate,async(req,res)=>{
        try {
            const rows=await query("SELECT a.id,a.registration,a.status,a.created_at,a.updated_at,json_agg(json_build_object('planId',p.id,'flightNumber',p.flight_number,"+
                "'departure',p.departure_icao,'arrival',p.arrival_icao,'scheduledDeparture',p.scheduled_departure,'durationMinutes',p.estimated_duration_minutes) ORDER BY l.leg_order) legs "+
                "FROM operations_route_assignments a JOIN operations_route_assignment_legs l ON l.assignment_id=a.id JOIN operations_flight_plans p ON p.id=l.plan_id "+
                "WHERE a.pilot_user_id=$1 GROUP BY a.id ORDER BY a.created_at DESC LIMIT 50",[req.user.id]);
            return res.json({assignments:rows.rows});
        } catch(error) { console.error("Route Centre assignments failed:",error.message);return res.status(500).json({error:"Unable to load your assignments."}); }
    });

    app.post("/api/operations/route-centre/assignments/:id/release",authenticate,async(req,res)=>{
        const id=Number.parseInt(req.params.id,10);if(!Number.isSafeInteger(id)||id<1)return res.status(400).json({error:"Invalid assignment ID."});
        const client=await pool.connect();
        try {
            await client.query("BEGIN");
            const found=await client.query("SELECT * FROM operations_route_assignments WHERE id=$1 AND pilot_user_id=$2 FOR UPDATE",[id,req.user.id]);
            const assignment=found.rows[0];
            if(!assignment||assignment.status!=="active"){await client.query("ROLLBACK");return res.status(409).json({error:"This assignment is no longer active."});}
            const legs=await client.query("SELECT plan_id,pilot_assignment_added FROM operations_route_assignment_legs WHERE assignment_id=$1 ORDER BY leg_order",[id]);
            for(const leg of legs.rows) {
                if (leg.pilot_assignment_added) {
                    await client.query("DELETE FROM operations_flight_plan_pilots WHERE plan_id=$1 AND user_id=$2",[leg.plan_id,req.user.id]);
                    await client.query("UPDATE operations_flight_plans SET pilot_user_id=(SELECT user_id FROM operations_flight_plan_pilots WHERE plan_id=$1 ORDER BY created_at ASC LIMIT 1),updated_at=CURRENT_TIMESTAMP WHERE id=$1",[leg.plan_id]);
                }
            }
            await client.query("UPDATE operations_route_assignments SET status='released',updated_at=CURRENT_TIMESTAMP WHERE id=$1",[id]);
            await client.query("UPDATE operations_aircraft_state SET status='unverified',current_icao=NULL,verified_at=NULL,location_source='unverified_after_release',reservation_id=NULL,updated_at=CURRENT_TIMESTAMP WHERE registration=$1 AND reservation_id=$2",[assignment.registration,id]);
            await client.query("COMMIT");await audit(req,"assignment.release",id,{registration:assignment.registration});
            return res.json({released:true,message:"Assignment released. Operations must verify the aircraft station again before another assignment."});
        } catch(error) {
            await client.query("ROLLBACK").catch(()=>{});console.error("Route Centre release failed:",error.message);
            return res.status(500).json({error:"Unable to release this assignment."});
        } finally { client.release(); }
    });

    app.post("/api/operations/route-centre/assignments/:id/reconcile",authenticate,async(req,res)=>{
        const id=Number.parseInt(req.params.id,10);if(!Number.isSafeInteger(id)||id<1)return res.status(400).json({error:"Invalid assignment ID."});
        const client=await pool.connect();
        try {
            await client.query("BEGIN");
            const found=await client.query("SELECT * FROM operations_route_assignments WHERE id=$1 AND pilot_user_id=$2 FOR UPDATE",[id,req.user.id]);
            const assignment=found.rows[0];
            if(!assignment||assignment.status!=="active"){await client.query("ROLLBACK");return res.status(409).json({error:"This assignment is not active."});}
            const legs=await client.query("SELECT p.id,p.departure_icao,p.arrival_icao,p.scheduled_departure FROM operations_route_assignment_legs l "+
                "JOIN operations_flight_plans p ON p.id=l.plan_id WHERE l.assignment_id=$1 ORDER BY l.leg_order",[id]);
            const matched=[];
            for(const leg of legs.rows) {
                const foundFlight=await client.query("SELECT f.newsky_id AS id,f.dep_icao,f.arr_icao,f.synced_at FROM newsky_airline_flights f "+
                    "JOIN users u ON UPPER(BTRIM(u.newsky_pilot_id))=UPPER(BTRIM(f.pilot_newsky_id)) "+
                    "WHERE UPPER(BTRIM(f.aircraft_registration))=$1 AND UPPER(BTRIM(f.dep_icao))=$2 AND UPPER(BTRIM(f.arr_icao))=$3 "+
                    "AND f.dep_time ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T' AND u.id=$5 "+
                    "AND f.dep_time::timestamptz BETWEEN $4::timestamptz-INTERVAL '4 hours' AND $4::timestamptz+INTERVAL '12 hours' "+
                    "ORDER BY ABS(EXTRACT(EPOCH FROM(f.dep_time::timestamptz-$4::timestamptz))) LIMIT 1",
                    [assignment.registration,leg.departure_icao,leg.arrival_icao,leg.scheduled_departure,assignment.pilot_user_id]);
                matched.push({found:Boolean(foundFlight.rows[0]),flight:foundFlight.rows[0]||null});
                if(!foundFlight.rows[0])break;
            }
            const complete=matched.length===legs.rows.length&&matched.every(x=>x.found);
            if(complete) {
                const last=matched[matched.length-1].flight;
                await client.query("UPDATE operations_aircraft_state SET current_icao=$1,status='available',verified_at=$2,location_source='newsky_completed_flight',reservation_id=NULL,updated_at=CURRENT_TIMESTAMP "+
                    "WHERE registration=$3 AND reservation_id=$4",[last.arr_icao,last.synced_at,assignment.registration,id]);
                await client.query("UPDATE operations_route_assignments SET status='completed',updated_at=CURRENT_TIMESTAMP WHERE id=$1",[id]);
                await client.query("COMMIT");await audit(req,"assignment.reconciled",id,{registration:assignment.registration,matchedLegs:matched.length});
                return res.json({complete:true,matchedLegs:matched.length,totalLegs:legs.rows.length,lastConfirmedAirport:last.arr_icao,
                    message:"Every leg matched a completed NewSky flight record. The last confirmed airport is not live telemetry."});
            }
            await client.query("COMMIT");
            return res.json({complete:false,matchedLegs:matched.filter(x=>x.found).length,totalLegs:legs.rows.length,
                message:"The remaining legs are not yet present as matching completed NewSky flight records. The aircraft remains reserved."});
        } catch(error) {
            await client.query("ROLLBACK").catch(()=>{});console.error("Route Centre reconciliation failed:",error.message);
            return res.status(500).json({error:"Unable to reconcile this assignment against imported NewSky flights."});
        } finally { client.release(); }
    });
}

module.exports={initializeRouteCentreSchema,registerRouteCentreRoutes,buildRouteCandidates,buildHistoricalRouteCandidates,buildHistoricalRouteCandidatesWithAircraftPreference,buildVerifiedAircraftPositions,buildAutomaticAircraftPositions,buildAircraftFleet,buildAircraftBasedRouteCandidates,buildAircraftTypeChoices,explainNoRouteCandidates,positionIsFresh:fresh,isEuropeAirport:isEurope,normalizeRegistration:registration,EAG_FLEET_AIRCRAFT,OBSERVED_AIRCRAFT_TYPE_LABELS,getFleetAircraftType};
 "+
                    // An in-progress/future flight is not a completed airport position.
                    // Exclude it here so the query falls back to the previous confirmed arrival.
                    "AND (f.dep_time::timestamptz+f.duration*INTERVAL '1 minute')<=CURRENT_TIMESTAMP "+
                "ORDER BY (f.dep_time::timestamptz+f.duration*INTERVAL '1 minute') DESC,f.synced_at DESC "+
                "LIMIT 1"+
            ") latest ON TRUE "+
            "LEFT JOIN operations_aircraft_state s ON UPPER(BTRIM(s.registration))=r.registration "+
            "ORDER BY r.registration"
        );
        return buildAircraftFleet(result.rows);
    }
    async function airports() {
        // A station must be a possible departure point, not merely an airport
        // that appears as an arrival somewhere in historical flight records.
        const r=await query("SELECT DISTINCT UPPER(BTRIM(dep_icao)) AS airport FROM newsky_airline_flights "+
            "WHERE BTRIM(dep_icao) ~ '^[A-Za-z0-9]{4}$' AND BTRIM(arr_icao) ~ '^[A-Za-z0-9]{4}$' "+
            "AND UPPER(BTRIM(dep_icao))<>UPPER(BTRIM(arr_icao)) AND duration BETWEEN 10 AND 900 ORDER BY airport");
        return r.rows.map(x=>x.airport);
    }
    async function audit(req,action,id,details) {
        try { await query("INSERT INTO platform_audit_log(actor_id,actor_username,action,target_type,target_id,details) VALUES($1,$2,$3,'route_centre',$4,$5::jsonb)",
            [req.user.id,req.user.username||"unknown",action,String(id||""),JSON.stringify(details||{})]); }
        catch(error) { console.warn("Route Centre audit entry failed:",error.message); }
    }

    app.get("/api/operations/route-centre",async(req,res)=>{
        try {
            const [summary,sync,typeRows]=await Promise.all([
                query("WITH valid AS (SELECT UPPER(BTRIM(dep_icao)) dep,UPPER(BTRIM(arr_icao)) arr FROM newsky_airline_flights "+
                    "WHERE dep_icao ~ '^[A-Za-z0-9]{4}$' AND arr_icao ~ '^[A-Za-z0-9]{4}$' AND dep_icao<>arr_icao AND duration>0), "+
                    "airports AS (SELECT dep airport FROM valid UNION SELECT arr airport FROM valid), "+
                    "pairs AS (SELECT dep,arr FROM valid GROUP BY dep,arr) "+
                    "SELECT (SELECT COUNT(*)::INTEGER FROM valid) AS imported_flights,"+
                    "(SELECT COUNT(*)::INTEGER FROM pairs) AS route_pairs,(SELECT COUNT(*)::INTEGER FROM airports) AS airports"),
                query("SELECT status,last_completed_at,last_error FROM flight_sync_state WHERE sync_key='global' LIMIT 1"),
                query("SELECT DISTINCT UPPER(BTRIM(aircraft_type)) AS icao_type FROM newsky_airline_flights "+
                    "WHERE aircraft_type IS NOT NULL AND BTRIM(aircraft_type)<>'' ORDER BY icao_type")
            ]);
            const counts=summary.rows[0]||{};
            const aircraftTypes=buildAircraftTypeChoices(typeRows.rows);
            res.set("Cache-Control","no-store");
            return res.json({
                importedFlights:Number(counts.imported_flights||0),
                routePairCount:Number(counts.route_pairs||0),
                airportCount:Number(counts.airports||0),
                observedAircraftTypeCount:typeRows.rows.length,
                sync:sync.rows[0]||null,
                aircraftTypes,
                newSkySyncConfigured:Boolean(process.env.NEWSKY_API_KEY),
                newSkyLiveMapUrl:"https://newsky.app/map/ecv"
            });
        } catch(error) {
            console.error("Route Centre public data failed:",error.message);
            return res.status(500).json({error:"Unable to load imported route history."});
        }
    });

    app.get("/api/operations/route-centre/aircraft",async(req,res)=>{
        try {
            const aircraft=await fleet();
            const publicAircraft=aircraft.map(({notes,...item})=>item);
            const aircraftTypes=buildAircraftTypeChoices(publicAircraft.map(item=>item.aircraftTypeCode).filter(Boolean));
            const positions=publicAircraft.filter(item=>item.currentAirport);
            const sync=await query("SELECT last_completed_at,airline_flights_full_synced_at,status,last_error FROM flight_sync_state WHERE sync_key='global' LIMIT 1");
            res.set("Cache-Control","no-store");
            return res.json({
                aircraft:publicAircraft,
                aircraftCount:publicAircraft.length,
                locatedAircraftCount:positions.length,
                recentPositionCount:positions.filter(item=>item.positionFreshness==="recent").length,
                olderPositionCount:positions.filter(item=>["stale","very-stale"].includes(item.positionFreshness)).length,
                aircraftTypes,
                sync:sync.rows[0]||null,
                liveMapUrl:"https://newsky.app/map/ecv"
            });
        } catch(error) {
            console.error("Route Centre public fleet failed:",error.message);
            return res.status(500).json({error:"Unable to load the aircraft position register."});
        }
    });

    app.get("/api/platform/route-centre/fleet",requirePermission("operations.read"),async(req,res)=>{
        try {
            const aircraft=await fleet();
            const aircraftTypes=buildAircraftTypeChoices(aircraft.map(item=>item.aircraftTypeCode).filter(Boolean));
            res.set("Cache-Control","no-store");
            return res.json({fleet:aircraft,airports:await airports(),aircraftTypes});
        } catch(error) {
            console.error("Route Centre fleet failed:",error.message);
            return res.status(500).json({error:"Unable to load the observed aircraft fleet."});
        }
    });

    app.put("/api/platform/route-centre/fleet/:registration",requirePermission("operations.write"),async(req,res)=>{
        const reg=registration(req.params.registration),requestedType=clean(req.body&&req.body.aircraftType,80),
            selectedType=requestedType?getFleetAircraftType(requestedType):null,type=selectedType?selectedType.icaoType:"",
            airport=icao(req.body&&req.body.currentIcao),status=clean(req.body&&req.body.status,20),notes=clean(req.body&&req.body.notes,500);
        if(!reg)return res.status(400).json({error:"Enter a valid aircraft registration."});
        if(!["available","maintenance","unavailable","unverified"].includes(status))return res.status(400).json({error:"Choose an available, maintenance, unavailable or unverified status."});
        try {
            const known=await query("SELECT 1 FROM newsky_airline_flights WHERE UPPER(BTRIM(aircraft_registration))=$1 LIMIT 1",[reg]);
            if(!known.rows.length)return res.status(404).json({error:"This registration has not been observed in imported NewSky flight history."});
            const active=await query("SELECT id FROM operations_route_assignments WHERE registration=$1 AND status='active' LIMIT 1",[reg]);
            if(active.rows.length)return res.status(409).json({error:"This aircraft is reserved in an active Route Centre assignment. The pilot must release or reconcile it first."});
            if(status==="available") {
                if(!selectedType||!airport)return res.status(400).json({error:"An available aircraft needs a published Echo Air Group aircraft type and a verified airport."});
                const exists=await query("SELECT 1 FROM newsky_airline_flights WHERE UPPER(BTRIM(dep_icao))=$1 "+
                    "AND BTRIM(dep_icao) ~ '^[A-Za-z0-9]{4}$' AND BTRIM(arr_icao) ~ '^[A-Za-z0-9]{4}$' "+
                    "AND UPPER(BTRIM(arr_icao))<>$1 AND duration BETWEEN 10 AND 900 LIMIT 1",[airport]);
                if(!exists.rows.length)return res.status(400).json({error:"Choose a departure airport with at least one valid completed Echo Air Group route in imported NewSky history."});
            }
            const saved=await query("INSERT INTO operations_aircraft_state(registration,aircraft_type,current_icao,status,verified_at,location_source,updated_by,notes,updated_at) "+
                "VALUES($1,$2,$3,$4,CASE WHEN $4='available' THEN CURRENT_TIMESTAMP ELSE NULL END,'operations_verified',$5,$6,CURRENT_TIMESTAMP) "+
                "ON CONFLICT(registration) DO UPDATE SET aircraft_type=EXCLUDED.aircraft_type,current_icao=EXCLUDED.current_icao,status=EXCLUDED.status,verified_at=EXCLUDED.verified_at,"+
                "location_source='operations_verified',reservation_id=NULL,updated_by=EXCLUDED.updated_by,notes=EXCLUDED.notes,updated_at=CURRENT_TIMESTAMP "+
                "RETURNING registration,aircraft_type,current_icao,status,verified_at,location_source,updated_at",
                [reg,type,airport,status,req.user.id,notes]);
            await audit(req,"aircraft.position.update",reg,{status,currentAirport:airport,aircraftType:selectedType?selectedType.name:null,aircraftTypeCode:type});
            return res.json({aircraft:saved.rows[0],message:status==="available"?"Aircraft station verified and saved.":"Aircraft status updated."});
        } catch(error) { console.error("Route Centre aircraft update failed:",error.message);return res.status(500).json({error:"Unable to update aircraft status."}); }
    });

    app.post("/api/operations/route-centre/generate",async(req,res)=>{
        try {
            res.set("Cache-Control","no-store");
            const legs=Number(req.body&&req.body.legs);
            const maxDurationMinutes=Number(req.body&&req.body.maxDurationMinutes);
            const region=req.body&&req.body.region==="europe"?"europe":"all";
            const requestedAircraftType=String(req.body&&req.body.aircraftType||"").trim().toUpperCase();
            const selectedAircraft=requestedAircraftType?getFleetAircraftType(requestedAircraftType):null;
            if(!Number.isInteger(legs)||legs<1||legs>3)
                return res.status(400).json({error:"Choose between 1 and 3 route legs."});
            if(!Number.isInteger(maxDurationMinutes)||maxDurationMinutes<60||maxDurationMinutes>720)
                return res.status(400).json({error:"Choose a maximum route duration between 1 and 12 hours."});
            if(requestedAircraftType&&!selectedAircraft)
                return res.status(400).json({error:"Choose an aircraft from the observed Echo Air Group fleet."});

            const [aircraft,routeResult]=await Promise.all([
                fleet(),
                query(
                    "SELECT UPPER(BTRIM(dep_icao)) AS departure,UPPER(BTRIM(arr_icao)) AS arrival,"+
                    "UPPER(BTRIM(aircraft_type)) AS aircraft_type,"+
                    "ROUND(AVG(duration)::numeric)::INTEGER AS duration_minutes,"+
                    "ROUND(AVG(NULLIF(distance,0))::numeric)::INTEGER AS distance_nm,"+
                    "COUNT(*)::INTEGER AS flown_count "+
                    "FROM newsky_airline_flights "+
                    "WHERE LENGTH(BTRIM(dep_icao))=4 AND BTRIM(dep_icao) ~ '^[A-Za-z0-9]{4}$' "+
                    "AND LENGTH(BTRIM(arr_icao))=4 AND BTRIM(arr_icao) ~ '^[A-Za-z0-9]{4}$' "+
                    "AND UPPER(BTRIM(dep_icao))<>UPPER(BTRIM(arr_icao)) "+
                    "AND aircraft_type IS NOT NULL AND BTRIM(aircraft_type)<>'' "+
                    "AND duration BETWEEN 10 AND 900 "+
                    (selectedAircraft?"AND UPPER(BTRIM(aircraft_type))=$1 ":"")+
                    "GROUP BY UPPER(BTRIM(dep_icao)),UPPER(BTRIM(arr_icao)),UPPER(BTRIM(aircraft_type)) "+
                    "ORDER BY departure,arrival,aircraft_type",
                    selectedAircraft?[selectedAircraft.icaoType]:[]
                )
            ]);

            const locatedAircraft=aircraft.filter(item=>item.currentAirport);
            const eligibleAircraft=aircraft.filter(item=>item.routeEligible&&item.currentAirport&&item.aircraftTypeCode);
            const candidates=buildAircraftBasedRouteCandidates(routeResult.rows,aircraft,{
                region,legs,maxDurationMinutes,aircraftType:selectedAircraft?selectedAircraft.icaoType:""
            });
            if(!candidates.length) {
                const typeAircraft=eligibleAircraft.filter(item=>!selectedAircraft||item.aircraftTypeCode===selectedAircraft.icaoType);
                const regionLabel=region==="europe"?"Europe":"worldwide";
                let message;
                if(!typeAircraft.length) {
                    message=selectedAircraft
                        ?"No "+selectedAircraft.name+" has a usable last-known airport in the imported airline register. The aircraft is still listed in the fleet when a registration exists, but a route cannot start without a recorded airport."
                        :"No aircraft currently has a usable recorded airport and aircraft type. Check the imported NewSky flight history and the aircraft position register.";
                } else {
                    const stations=Array.from(new Set(typeAircraft.map(item=>item.currentAirport))).sort();
                    message="There are "+typeAircraft.length+" eligible aircraft with recorded stations"+
                        (stations.length?": "+stations.join(", "):"")+
                        ", but no completed "+regionLabel+" route of "+legs+" leg(s) from those stations matches the selected maximum of "+maxDurationMinutes+
                        " airborne minutes. Route Centre will not invent a route or start it at an airport without a matching aircraft.";
                }
                return res.json({
                    route:null,candidateCount:0,routePairCount:routeResult.rows.length,
                    aircraftCount:aircraft.length,locatedAircraftCount:locatedAircraft.length,
                    eligibleAircraftCount:eligibleAircraft.length,
                    aircraftType:selectedAircraft?selectedAircraft.icaoType:null,
                    message
                });
            }

            const requestedExclusions=Array.isArray(req.body&&req.body.excludeRoutes)
                ?req.body.excludeRoutes.slice(0,30)
                :[req.body&&req.body.excludeRoute];
            const excluded=new Set(requestedExclusions.map(value=>clean(value,32))
                .filter(value=>/^[A-Z0-9]{4}(?:-[A-Z0-9]{4}){1,3}$/.test(value)));
            const alternatives=excluded.size?candidates.filter(route=>!excluded.has(route.routeCode)):candidates;
            const available=alternatives.length?alternatives:candidates;
            const route=available[crypto.randomInt(available.length)];
            const plane=route.assignedAircraft;
            const ageText=plane.positionAgeMinutes===null
                ?"position age unknown"
                :(plane.positionAgeMinutes<60?plane.positionAgeMinutes+" minutes ago":
                    (plane.positionAgeMinutes<1440?Math.floor(plane.positionAgeMinutes/60)+" hours ago":
                        Math.floor(plane.positionAgeMinutes/1440)+" days ago"));
            const sourceText=plane.locationSource==="operations_verified"
                ?"last Operations-verified station"
                :"last completed NewSky arrival";
            return res.json({
                route,candidateCount:available.length,routePairCount:routeResult.rows.length,
                aircraftCount:aircraft.length,locatedAircraftCount:locatedAircraft.length,
                eligibleAircraftCount:eligibleAircraft.length,
                aircraftType:plane.aircraftTypeCode,
                message:"Route matched to "+plane.registration+" ("+plane.aircraftType+") at "+plane.currentAirport+", based on its "+sourceText+" "+ageText+
                    ". This is the best recorded station, not live parking telemetry. Confirm the aircraft in NewSky/Operations before departure."
            });
        } catch(error) {
            console.error("Route Centre aircraft-based generation failed:",error.message);
            return res.status(500).json({error:"The aircraft-based route generator could not complete."});
        }
    });

    app.post("/api/operations/route-centre/assignments",authenticate,async(req,res)=>{
        const reg=registration(req.body&&req.body.registration),ids=Array.isArray(req.body&&req.body.planIds)?req.body.planIds.map(Number):[];
        if(!reg||ids.length<1||ids.length>3||ids.some(x=>!Number.isSafeInteger(x)||x<1)||new Set(ids).size!==ids.length)
            return res.status(400).json({error:"The generated assignment is invalid. Generate a new assignment and try again."});
        const client=await pool.connect();
        try {
            await client.query("BEGIN");
            const stateResult=await client.query("SELECT * FROM operations_aircraft_state WHERE registration=$1 FOR UPDATE",[reg]);
            const state=stateResult.rows[0];
            if(!state||state.status!=="available"||!fresh(state)||!icao(state.current_icao)) {
                await client.query("ROLLBACK");return res.status(409).json({error:"This aircraft's station is no longer verified and available. Generate a new assignment."});
            }
            const active=await client.query("SELECT id FROM operations_route_assignments WHERE registration=$1 AND status='active' LIMIT 1",[reg]);
            if(active.rows.length) { await client.query("ROLLBACK");return res.status(409).json({error:"This aircraft is already reserved for another assignment."}); }
            const rows=await client.query("SELECT p.id,p.departure_icao,p.arrival_icao,p.scheduled_departure,p.estimated_duration_minutes,p.aircraft_registration,p.status,p.published,p.capacity,"+
                "(SELECT COUNT(*)::INTEGER FROM operations_flight_plan_pilots pp WHERE pp.plan_id=p.id) pilot_count,"+
                "EXISTS(SELECT 1 FROM operations_flight_plan_pilots pp WHERE pp.plan_id=p.id AND pp.user_id=$2) already_assigned "+
                "FROM operations_flight_plans p WHERE p.id=ANY($1::bigint[]) ORDER BY p.scheduled_departure FOR UPDATE OF p",[ids,req.user.id]);
            const plans=rows.rows;
            if(plans.length!==ids.length||plans.some((p,i)=>Number(p.id)!==ids[i])) {
                await client.query("ROLLBACK");return res.status(409).json({error:"One or more scheduled legs have changed. Generate a new assignment."});
            }
            let airport=state.current_icao,arrivalTime=null;
            for(const p of plans) {
                if(p.aircraft_registration!==reg||p.status!=="planned"||p.published!==true||new Date(p.scheduled_departure).getTime()<=Date.now()||
                    (!p.already_assigned&&Number(p.pilot_count)>=Number(p.capacity))||icao(p.departure_icao)!==airport) {
                    await client.query("ROLLBACK");return res.status(409).json({error:"The schedule, aircraft, route sequence or pilot capacity changed. Generate a new assignment."});
                }
                const departureTime=new Date(p.scheduled_departure).getTime();
                if(arrivalTime!==null) {
                    const gap=(departureTime-arrivalTime)/60000;
                    if(gap<MIN_TURNAROUND_MINUTES||gap>MAX_TURNAROUND_MINUTES) {
                        await client.query("ROLLBACK");return res.status(409).json({error:"The connection between scheduled legs is no longer valid. Generate a new assignment."});
                    }
                }
                airport=icao(p.arrival_icao);
                arrivalTime=departureTime+Number(p.estimated_duration_minutes)*60000;
            }
            const inserted=await client.query("INSERT INTO operations_route_assignments(pilot_user_id,registration,status,filters) VALUES($1,$2,'active',$3::jsonb) RETURNING id",
                [req.user.id,reg,JSON.stringify({source:"route-centre-generator"})]);
            const assignmentId=Number(inserted.rows[0].id);
            for(let i=0;i<plans.length;i++) {
                const planId=Number(plans[i].id);
                await client.query("INSERT INTO operations_route_assignment_legs(assignment_id,plan_id,leg_order,pilot_assignment_added) VALUES($1,$2,$3,$4)",[assignmentId,planId,i+1,!plans[i].already_assigned]);
                if (!plans[i].already_assigned) {
                    await client.query("INSERT INTO operations_flight_plan_pilots(plan_id,user_id) VALUES($1,$2)",[planId,req.user.id]);
                }
                await client.query("UPDATE operations_flight_plans SET pilot_user_id=COALESCE(pilot_user_id,$1),updated_at=CURRENT_TIMESTAMP WHERE id=$2",[req.user.id,planId]);
            }
            await client.query("UPDATE operations_aircraft_state SET status='reserved',reservation_id=$1,updated_at=CURRENT_TIMESTAMP WHERE registration=$2",[assignmentId,reg]);
            await client.query("COMMIT");
            await audit(req,"assignment.claim",assignmentId,{registration:reg,planIds:ids});
            return res.status(201).json({id:assignmentId,assigned:true,registration:reg,message:"The aircraft and scheduled legs have been reserved for your account."});
        } catch(error) {
            await client.query("ROLLBACK").catch(()=>{});
            if(error.code==="23505")return res.status(409).json({error:"This aircraft has just been assigned to another pilot. Generate a new assignment."});
            console.error("Route Centre assignment failed:",error.message);
            return res.status(500).json({error:"Unable to reserve this assignment."});
        } finally { client.release(); }
    });

    app.get("/api/operations/route-centre/assignments",authenticate,async(req,res)=>{
        try {
            const rows=await query("SELECT a.id,a.registration,a.status,a.created_at,a.updated_at,json_agg(json_build_object('planId',p.id,'flightNumber',p.flight_number,"+
                "'departure',p.departure_icao,'arrival',p.arrival_icao,'scheduledDeparture',p.scheduled_departure,'durationMinutes',p.estimated_duration_minutes) ORDER BY l.leg_order) legs "+
                "FROM operations_route_assignments a JOIN operations_route_assignment_legs l ON l.assignment_id=a.id JOIN operations_flight_plans p ON p.id=l.plan_id "+
                "WHERE a.pilot_user_id=$1 GROUP BY a.id ORDER BY a.created_at DESC LIMIT 50",[req.user.id]);
            return res.json({assignments:rows.rows});
        } catch(error) { console.error("Route Centre assignments failed:",error.message);return res.status(500).json({error:"Unable to load your assignments."}); }
    });

    app.post("/api/operations/route-centre/assignments/:id/release",authenticate,async(req,res)=>{
        const id=Number.parseInt(req.params.id,10);if(!Number.isSafeInteger(id)||id<1)return res.status(400).json({error:"Invalid assignment ID."});
        const client=await pool.connect();
        try {
            await client.query("BEGIN");
            const found=await client.query("SELECT * FROM operations_route_assignments WHERE id=$1 AND pilot_user_id=$2 FOR UPDATE",[id,req.user.id]);
            const assignment=found.rows[0];
            if(!assignment||assignment.status!=="active"){await client.query("ROLLBACK");return res.status(409).json({error:"This assignment is no longer active."});}
            const legs=await client.query("SELECT plan_id,pilot_assignment_added FROM operations_route_assignment_legs WHERE assignment_id=$1 ORDER BY leg_order",[id]);
            for(const leg of legs.rows) {
                if (leg.pilot_assignment_added) {
                    await client.query("DELETE FROM operations_flight_plan_pilots WHERE plan_id=$1 AND user_id=$2",[leg.plan_id,req.user.id]);
                    await client.query("UPDATE operations_flight_plans SET pilot_user_id=(SELECT user_id FROM operations_flight_plan_pilots WHERE plan_id=$1 ORDER BY created_at ASC LIMIT 1),updated_at=CURRENT_TIMESTAMP WHERE id=$1",[leg.plan_id]);
                }
            }
            await client.query("UPDATE operations_route_assignments SET status='released',updated_at=CURRENT_TIMESTAMP WHERE id=$1",[id]);
            await client.query("UPDATE operations_aircraft_state SET status='unverified',current_icao=NULL,verified_at=NULL,location_source='unverified_after_release',reservation_id=NULL,updated_at=CURRENT_TIMESTAMP WHERE registration=$1 AND reservation_id=$2",[assignment.registration,id]);
            await client.query("COMMIT");await audit(req,"assignment.release",id,{registration:assignment.registration});
            return res.json({released:true,message:"Assignment released. Operations must verify the aircraft station again before another assignment."});
        } catch(error) {
            await client.query("ROLLBACK").catch(()=>{});console.error("Route Centre release failed:",error.message);
            return res.status(500).json({error:"Unable to release this assignment."});
        } finally { client.release(); }
    });

    app.post("/api/operations/route-centre/assignments/:id/reconcile",authenticate,async(req,res)=>{
        const id=Number.parseInt(req.params.id,10);if(!Number.isSafeInteger(id)||id<1)return res.status(400).json({error:"Invalid assignment ID."});
        const client=await pool.connect();
        try {
            await client.query("BEGIN");
            const found=await client.query("SELECT * FROM operations_route_assignments WHERE id=$1 AND pilot_user_id=$2 FOR UPDATE",[id,req.user.id]);
            const assignment=found.rows[0];
            if(!assignment||assignment.status!=="active"){await client.query("ROLLBACK");return res.status(409).json({error:"This assignment is not active."});}
            const legs=await client.query("SELECT p.id,p.departure_icao,p.arrival_icao,p.scheduled_departure FROM operations_route_assignment_legs l "+
                "JOIN operations_flight_plans p ON p.id=l.plan_id WHERE l.assignment_id=$1 ORDER BY l.leg_order",[id]);
            const matched=[];
            for(const leg of legs.rows) {
                const foundFlight=await client.query("SELECT f.newsky_id AS id,f.dep_icao,f.arr_icao,f.synced_at FROM newsky_airline_flights f "+
                    "JOIN users u ON UPPER(BTRIM(u.newsky_pilot_id))=UPPER(BTRIM(f.pilot_newsky_id)) "+
                    "WHERE UPPER(BTRIM(f.aircraft_registration))=$1 AND UPPER(BTRIM(f.dep_icao))=$2 AND UPPER(BTRIM(f.arr_icao))=$3 "+
                    "AND f.dep_time ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T' AND u.id=$5 "+
                    "AND f.dep_time::timestamptz BETWEEN $4::timestamptz-INTERVAL '4 hours' AND $4::timestamptz+INTERVAL '12 hours' "+
                    "ORDER BY ABS(EXTRACT(EPOCH FROM(f.dep_time::timestamptz-$4::timestamptz))) LIMIT 1",
                    [assignment.registration,leg.departure_icao,leg.arrival_icao,leg.scheduled_departure,assignment.pilot_user_id]);
                matched.push({found:Boolean(foundFlight.rows[0]),flight:foundFlight.rows[0]||null});
                if(!foundFlight.rows[0])break;
            }
            const complete=matched.length===legs.rows.length&&matched.every(x=>x.found);
            if(complete) {
                const last=matched[matched.length-1].flight;
                await client.query("UPDATE operations_aircraft_state SET current_icao=$1,status='available',verified_at=$2,location_source='newsky_completed_flight',reservation_id=NULL,updated_at=CURRENT_TIMESTAMP "+
                    "WHERE registration=$3 AND reservation_id=$4",[last.arr_icao,last.synced_at,assignment.registration,id]);
                await client.query("UPDATE operations_route_assignments SET status='completed',updated_at=CURRENT_TIMESTAMP WHERE id=$1",[id]);
                await client.query("COMMIT");await audit(req,"assignment.reconciled",id,{registration:assignment.registration,matchedLegs:matched.length});
                return res.json({complete:true,matchedLegs:matched.length,totalLegs:legs.rows.length,lastConfirmedAirport:last.arr_icao,
                    message:"Every leg matched a completed NewSky flight record. The last confirmed airport is not live telemetry."});
            }
            await client.query("COMMIT");
            return res.json({complete:false,matchedLegs:matched.filter(x=>x.found).length,totalLegs:legs.rows.length,
                message:"The remaining legs are not yet present as matching completed NewSky flight records. The aircraft remains reserved."});
        } catch(error) {
            await client.query("ROLLBACK").catch(()=>{});console.error("Route Centre reconciliation failed:",error.message);
            return res.status(500).json({error:"Unable to reconcile this assignment against imported NewSky flights."});
        } finally { client.release(); }
    });
}

module.exports={initializeRouteCentreSchema,registerRouteCentreRoutes,buildRouteCandidates,buildHistoricalRouteCandidates,buildHistoricalRouteCandidatesWithAircraftPreference,buildVerifiedAircraftPositions,buildAutomaticAircraftPositions,buildAircraftFleet,buildAircraftBasedRouteCandidates,buildAircraftTypeChoices,explainNoRouteCandidates,positionIsFresh:fresh,isEuropeAirport:isEurope,normalizeRegistration:registration,EAG_FLEET_AIRCRAFT,OBSERVED_AIRCRAFT_TYPE_LABELS,getFleetAircraftType};
 "+
                    // An in-progress/future flight is not a completed airport position.
                    "AND (f.dep_time::timestamptz+f.duration*INTERVAL '1 minute')<=CURRENT_TIMESTAMP "+
                "ORDER BY (f.dep_time::timestamptz+f.duration*INTERVAL '1 minute') DESC,f.synced_at DESC "+
                "LIMIT 1"+
            ") latest ON TRUE "+
            "LEFT JOIN operations_aircraft_state s ON UPPER(BTRIM(s.registration))=r.registration "+
            "ORDER BY r.registration"
        );
        return buildAircraftFleet(result.rows);
    }
    async function airports() {
        // A station must be a possible departure point, not merely an airport
        // that appears as an arrival somewhere in historical flight records.
        const r=await query("SELECT DISTINCT UPPER(BTRIM(dep_icao)) AS airport FROM newsky_airline_flights "+
            "WHERE BTRIM(dep_icao) ~ '^[A-Za-z0-9]{4}$' AND BTRIM(arr_icao) ~ '^[A-Za-z0-9]{4}$' "+
            "AND UPPER(BTRIM(dep_icao))<>UPPER(BTRIM(arr_icao)) AND duration BETWEEN 10 AND 900 ORDER BY airport");
        return r.rows.map(x=>x.airport);
    }
    async function audit(req,action,id,details) {
        try { await query("INSERT INTO platform_audit_log(actor_id,actor_username,action,target_type,target_id,details) VALUES($1,$2,$3,'route_centre',$4,$5::jsonb)",
            [req.user.id,req.user.username||"unknown",action,String(id||""),JSON.stringify(details||{})]); }
        catch(error) { console.warn("Route Centre audit entry failed:",error.message); }
    }

    app.get("/api/operations/route-centre",async(req,res)=>{
        try {
            const [summary,sync,typeRows]=await Promise.all([
                query("WITH valid AS (SELECT UPPER(BTRIM(dep_icao)) dep,UPPER(BTRIM(arr_icao)) arr FROM newsky_airline_flights "+
                    "WHERE dep_icao ~ '^[A-Za-z0-9]{4}$' AND arr_icao ~ '^[A-Za-z0-9]{4}$' AND dep_icao<>arr_icao AND duration>0), "+
                    "airports AS (SELECT dep airport FROM valid UNION SELECT arr airport FROM valid), "+
                    "pairs AS (SELECT dep,arr FROM valid GROUP BY dep,arr) "+
                    "SELECT (SELECT COUNT(*)::INTEGER FROM valid) AS imported_flights,"+
                    "(SELECT COUNT(*)::INTEGER FROM pairs) AS route_pairs,(SELECT COUNT(*)::INTEGER FROM airports) AS airports"),
                query("SELECT status,last_completed_at,last_error FROM flight_sync_state WHERE sync_key='global' LIMIT 1"),
                query("SELECT DISTINCT UPPER(BTRIM(aircraft_type)) AS icao_type FROM newsky_airline_flights "+
                    "WHERE aircraft_type IS NOT NULL AND BTRIM(aircraft_type)<>'' ORDER BY icao_type")
            ]);
            const counts=summary.rows[0]||{};
            const aircraftTypes=buildAircraftTypeChoices(typeRows.rows);
            res.set("Cache-Control","no-store");
            return res.json({
                importedFlights:Number(counts.imported_flights||0),
                routePairCount:Number(counts.route_pairs||0),
                airportCount:Number(counts.airports||0),
                observedAircraftTypeCount:typeRows.rows.length,
                sync:sync.rows[0]||null,
                aircraftTypes,
                newSkySyncConfigured:Boolean(process.env.NEWSKY_API_KEY),
                newSkyLiveMapUrl:"https://newsky.app/map/ecv"
            });
        } catch(error) {
            console.error("Route Centre public data failed:",error.message);
            return res.status(500).json({error:"Unable to load imported route history."});
        }
    });

    app.get("/api/operations/route-centre/aircraft",async(req,res)=>{
        try {
            const aircraft=await fleet();
            const publicAircraft=aircraft.map(({notes,...item})=>item);
            const aircraftTypes=buildAircraftTypeChoices(publicAircraft.map(item=>item.aircraftTypeCode).filter(Boolean));
            const positions=publicAircraft.filter(item=>item.currentAirport);
            const sync=await query("SELECT last_completed_at,airline_flights_full_synced_at,status,last_error FROM flight_sync_state WHERE sync_key='global' LIMIT 1");
            res.set("Cache-Control","no-store");
            return res.json({
                aircraft:publicAircraft,
                aircraftCount:publicAircraft.length,
                locatedAircraftCount:positions.length,
                recentPositionCount:positions.filter(item=>item.positionFreshness==="recent").length,
                olderPositionCount:positions.filter(item=>["aging","stale","very-stale"].includes(item.positionFreshness)).length,
                aircraftTypes,
                sync:sync.rows[0]||null,
                liveMapUrl:"https://newsky.app/map/ecv"
            });
        } catch(error) {
            console.error("Route Centre public fleet failed:",error.message);
            return res.status(500).json({error:"Unable to load the aircraft position register."});
        }
    });

    app.get("/api/platform/route-centre/fleet",requirePermission("operations.read"),async(req,res)=>{
        try {
            const aircraft=await fleet();
            const aircraftTypes=buildAircraftTypeChoices(aircraft.map(item=>item.aircraftTypeCode).filter(Boolean));
            res.set("Cache-Control","no-store");
            return res.json({fleet:aircraft,airports:await airports(),aircraftTypes});
        } catch(error) {
            console.error("Route Centre fleet failed:",error.message);
            return res.status(500).json({error:"Unable to load the observed aircraft fleet."});
        }
    });

    app.put("/api/platform/route-centre/fleet/:registration",requirePermission("operations.write"),async(req,res)=>{
        const reg=registration(req.params.registration),requestedType=clean(req.body&&req.body.aircraftType,80),
            selectedType=requestedType?getFleetAircraftType(requestedType):null,type=selectedType?selectedType.icaoType:"",
            airport=icao(req.body&&req.body.currentIcao),status=clean(req.body&&req.body.status,20),notes=clean(req.body&&req.body.notes,500);
        if(!reg)return res.status(400).json({error:"Enter a valid aircraft registration."});
        if(!["available","maintenance","unavailable","unverified"].includes(status))return res.status(400).json({error:"Choose an available, maintenance, unavailable or unverified status."});
        try {
            const known=await query("SELECT 1 FROM newsky_airline_flights WHERE UPPER(BTRIM(aircraft_registration))=$1 LIMIT 1",[reg]);
            if(!known.rows.length)return res.status(404).json({error:"This registration has not been observed in imported NewSky flight history."});
            const active=await query("SELECT id FROM operations_route_assignments WHERE registration=$1 AND status='active' LIMIT 1",[reg]);
            if(active.rows.length)return res.status(409).json({error:"This aircraft is reserved in an active Route Centre assignment. The pilot must release or reconcile it first."});
            if(status==="available") {
                if(!selectedType||!airport)return res.status(400).json({error:"An available aircraft needs a published Echo Air Group aircraft type and a verified airport."});
                const exists=await query("SELECT 1 FROM newsky_airline_flights WHERE UPPER(BTRIM(dep_icao))=$1 "+
                    "AND BTRIM(dep_icao) ~ '^[A-Za-z0-9]{4}$' AND BTRIM(arr_icao) ~ '^[A-Za-z0-9]{4}$' "+
                    "AND UPPER(BTRIM(arr_icao))<>$1 AND duration BETWEEN 10 AND 900 LIMIT 1",[airport]);
                if(!exists.rows.length)return res.status(400).json({error:"Choose a departure airport with at least one valid completed Echo Air Group route in imported NewSky history."});
            }
            const saved=await query("INSERT INTO operations_aircraft_state(registration,aircraft_type,current_icao,status,verified_at,location_source,updated_by,notes,updated_at) "+
                "VALUES($1,$2,$3,$4,CASE WHEN $4='available' THEN CURRENT_TIMESTAMP ELSE NULL END,'operations_verified',$5,$6,CURRENT_TIMESTAMP) "+
                "ON CONFLICT(registration) DO UPDATE SET aircraft_type=EXCLUDED.aircraft_type,current_icao=EXCLUDED.current_icao,status=EXCLUDED.status,verified_at=EXCLUDED.verified_at,"+
                "location_source='operations_verified',reservation_id=NULL,updated_by=EXCLUDED.updated_by,notes=EXCLUDED.notes,updated_at=CURRENT_TIMESTAMP "+
                "RETURNING registration,aircraft_type,current_icao,status,verified_at,location_source,updated_at",
                [reg,type,airport,status,req.user.id,notes]);
            await audit(req,"aircraft.position.update",reg,{status,currentAirport:airport,aircraftType:selectedType?selectedType.name:null,aircraftTypeCode:type});
            return res.json({aircraft:saved.rows[0],message:status==="available"?"Aircraft station verified and saved.":"Aircraft status updated."});
        } catch(error) { console.error("Route Centre aircraft update failed:",error.message);return res.status(500).json({error:"Unable to update aircraft status."}); }
    });

    app.post("/api/operations/route-centre/generate",async(req,res)=>{
        try {
            res.set("Cache-Control","no-store");
            const legs=Number(req.body&&req.body.legs);
            const maxDurationMinutes=Number(req.body&&req.body.maxDurationMinutes);
            const region=req.body&&req.body.region==="europe"?"europe":"all";
            const requestedAircraftType=String(req.body&&req.body.aircraftType||"").trim().toUpperCase();
            const selectedAircraft=requestedAircraftType?getFleetAircraftType(requestedAircraftType):null;
            if(!Number.isInteger(legs)||legs<1||legs>3)
                return res.status(400).json({error:"Choose between 1 and 3 route legs."});
            if(!Number.isInteger(maxDurationMinutes)||maxDurationMinutes<60||maxDurationMinutes>720)
                return res.status(400).json({error:"Choose a maximum route duration between 1 and 12 hours."});
            if(requestedAircraftType&&!selectedAircraft)
                return res.status(400).json({error:"Choose an aircraft from the observed Echo Air Group fleet."});

            const [aircraft,routeResult]=await Promise.all([
                fleet(),
                query(
                    "SELECT UPPER(BTRIM(dep_icao)) AS departure,UPPER(BTRIM(arr_icao)) AS arrival,"+
                    "UPPER(BTRIM(aircraft_type)) AS aircraft_type,"+
                    "ROUND(AVG(duration)::numeric)::INTEGER AS duration_minutes,"+
                    "ROUND(AVG(NULLIF(distance,0))::numeric)::INTEGER AS distance_nm,"+
                    "COUNT(*)::INTEGER AS flown_count "+
                    "FROM newsky_airline_flights "+
                    "WHERE LENGTH(BTRIM(dep_icao))=4 AND BTRIM(dep_icao) ~ '^[A-Za-z0-9]{4}$' "+
                    "AND LENGTH(BTRIM(arr_icao))=4 AND BTRIM(arr_icao) ~ '^[A-Za-z0-9]{4}$' "+
                    "AND UPPER(BTRIM(dep_icao))<>UPPER(BTRIM(arr_icao)) "+
                    "AND aircraft_type IS NOT NULL AND BTRIM(aircraft_type)<>'' "+
                    "AND duration BETWEEN 10 AND 900 "+
                    "AND dep_time ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T' "+
                    "AND pg_input_is_valid(dep_time,'timestamptz') "+
                    "AND (dep_time::timestamptz+duration*INTERVAL '1 minute')<=CURRENT_TIMESTAMP "+
                    (selectedAircraft?"AND UPPER(BTRIM(aircraft_type))=$1 ":"")+
                    "GROUP BY UPPER(BTRIM(dep_icao)),UPPER(BTRIM(arr_icao)),UPPER(BTRIM(aircraft_type)) "+
                    "ORDER BY departure,arrival,aircraft_type",
                    selectedAircraft?[selectedAircraft.icaoType]:[]
                )
            ]);

            const locatedAircraft=aircraft.filter(item=>item.currentAirport);
            const eligibleAircraft=aircraft.filter(item=>item.routeEligible&&item.currentAirport&&item.aircraftTypeCode);
            const candidates=buildAircraftBasedRouteCandidates(routeResult.rows,aircraft,{
                region,legs,maxDurationMinutes,aircraftType:selectedAircraft?selectedAircraft.icaoType:""
            });
            if(!candidates.length) {
                const typeAircraft=eligibleAircraft.filter(item=>!selectedAircraft||item.aircraftTypeCode===selectedAircraft.icaoType);
                const regionLabel=region==="europe"?"Europe":"worldwide";
                let message;
                if(!typeAircraft.length) {
                    message=selectedAircraft
                        ?"No "+selectedAircraft.name+" has a usable last-known airport in the imported airline register. The aircraft is still listed in the fleet when a registration exists, but a route cannot start without a recorded airport."
                        :"No aircraft currently has a usable recorded airport and aircraft type. Check the imported NewSky flight history and the aircraft position register.";
                } else {
                    const stations=Array.from(new Set(typeAircraft.map(item=>item.currentAirport))).sort();
                    message="There are "+typeAircraft.length+" eligible aircraft with recorded stations"+
                        (stations.length?": "+stations.join(", "):"")+
                        ", but no completed "+regionLabel+" route of "+legs+" leg(s) from those stations matches the selected maximum of "+maxDurationMinutes+
                        " airborne minutes. Route Centre will not invent a route or start it at an airport without a matching aircraft.";
                }
                return res.json({
                    route:null,candidateCount:0,routePairCount:routeResult.rows.length,
                    aircraftCount:aircraft.length,locatedAircraftCount:locatedAircraft.length,
                    eligibleAircraftCount:eligibleAircraft.length,
                    aircraftType:selectedAircraft?selectedAircraft.icaoType:null,
                    message
                });
            }

            const requestedExclusions=Array.isArray(req.body&&req.body.excludeRoutes)
                ?req.body.excludeRoutes.slice(0,30)
                :[req.body&&req.body.excludeRoute];
            const excluded=new Set(requestedExclusions.map(value=>clean(value,32))
                .filter(value=>/^[A-Z0-9]{4}(?:-[A-Z0-9]{4}){1,3}$/.test(value)));
            const alternatives=excluded.size?candidates.filter(route=>!excluded.has(route.routeCode)):candidates;
            const available=alternatives.length?alternatives:candidates;
            const route=available[crypto.randomInt(available.length)];
            const plane=route.assignedAircraft;
            const ageText=plane.positionAgeMinutes===null
                ?"position age unknown"
                :(plane.positionAgeMinutes<60?plane.positionAgeMinutes+" minutes ago":
                    (plane.positionAgeMinutes<1440?Math.floor(plane.positionAgeMinutes/60)+" hours ago":
                        Math.floor(plane.positionAgeMinutes/1440)+" days ago"));
            const sourceText=plane.locationSource==="operations_verified"
                ?"last Operations-verified station"
                :"last completed NewSky arrival";
            return res.json({
                route,candidateCount:available.length,routePairCount:routeResult.rows.length,
                aircraftCount:aircraft.length,locatedAircraftCount:locatedAircraft.length,
                eligibleAircraftCount:eligibleAircraft.length,
                aircraftType:plane.aircraftTypeCode,
                message:"Route matched to "+plane.registration+" ("+plane.aircraftType+") at "+plane.currentAirport+", based on its "+sourceText+" "+ageText+
                    ". This is the best recorded station, not live parking telemetry. Confirm the aircraft in NewSky/Operations before departure."
            });
        } catch(error) {
            console.error("Route Centre aircraft-based generation failed:",error.message);
            return res.status(500).json({error:"The aircraft-based route generator could not complete."});
        }
    });

    app.post("/api/operations/route-centre/assignments",authenticate,async(req,res)=>{
        const reg=registration(req.body&&req.body.registration),ids=Array.isArray(req.body&&req.body.planIds)?req.body.planIds.map(Number):[];
        if(!reg||ids.length<1||ids.length>3||ids.some(x=>!Number.isSafeInteger(x)||x<1)||new Set(ids).size!==ids.length)
            return res.status(400).json({error:"The generated assignment is invalid. Generate a new assignment and try again."});
        const client=await pool.connect();
        try {
            await client.query("BEGIN");
            const stateResult=await client.query("SELECT * FROM operations_aircraft_state WHERE registration=$1 FOR UPDATE",[reg]);
            const state=stateResult.rows[0];
            if(!state||state.status!=="available"||!fresh(state)||!icao(state.current_icao)) {
                await client.query("ROLLBACK");return res.status(409).json({error:"This aircraft's station is no longer verified and available. Generate a new assignment."});
            }
            const active=await client.query("SELECT id FROM operations_route_assignments WHERE registration=$1 AND status='active' LIMIT 1",[reg]);
            if(active.rows.length) { await client.query("ROLLBACK");return res.status(409).json({error:"This aircraft is already reserved for another assignment."}); }
            const rows=await client.query("SELECT p.id,p.departure_icao,p.arrival_icao,p.scheduled_departure,p.estimated_duration_minutes,p.aircraft_registration,p.status,p.published,p.capacity,"+
                "(SELECT COUNT(*)::INTEGER FROM operations_flight_plan_pilots pp WHERE pp.plan_id=p.id) pilot_count,"+
                "EXISTS(SELECT 1 FROM operations_flight_plan_pilots pp WHERE pp.plan_id=p.id AND pp.user_id=$2) already_assigned "+
                "FROM operations_flight_plans p WHERE p.id=ANY($1::bigint[]) ORDER BY p.scheduled_departure FOR UPDATE OF p",[ids,req.user.id]);
            const plans=rows.rows;
            if(plans.length!==ids.length||plans.some((p,i)=>Number(p.id)!==ids[i])) {
                await client.query("ROLLBACK");return res.status(409).json({error:"One or more scheduled legs have changed. Generate a new assignment."});
            }
            let airport=state.current_icao,arrivalTime=null;
            for(const p of plans) {
                if(p.aircraft_registration!==reg||p.status!=="planned"||p.published!==true||new Date(p.scheduled_departure).getTime()<=Date.now()||
                    (!p.already_assigned&&Number(p.pilot_count)>=Number(p.capacity))||icao(p.departure_icao)!==airport) {
                    await client.query("ROLLBACK");return res.status(409).json({error:"The schedule, aircraft, route sequence or pilot capacity changed. Generate a new assignment."});
                }
                const departureTime=new Date(p.scheduled_departure).getTime();
                if(arrivalTime!==null) {
                    const gap=(departureTime-arrivalTime)/60000;
                    if(gap<MIN_TURNAROUND_MINUTES||gap>MAX_TURNAROUND_MINUTES) {
                        await client.query("ROLLBACK");return res.status(409).json({error:"The connection between scheduled legs is no longer valid. Generate a new assignment."});
                    }
                }
                airport=icao(p.arrival_icao);
                arrivalTime=departureTime+Number(p.estimated_duration_minutes)*60000;
            }
            const inserted=await client.query("INSERT INTO operations_route_assignments(pilot_user_id,registration,status,filters) VALUES($1,$2,'active',$3::jsonb) RETURNING id",
                [req.user.id,reg,JSON.stringify({source:"route-centre-generator"})]);
            const assignmentId=Number(inserted.rows[0].id);
            for(let i=0;i<plans.length;i++) {
                const planId=Number(plans[i].id);
                await client.query("INSERT INTO operations_route_assignment_legs(assignment_id,plan_id,leg_order,pilot_assignment_added) VALUES($1,$2,$3,$4)",[assignmentId,planId,i+1,!plans[i].already_assigned]);
                if (!plans[i].already_assigned) {
                    await client.query("INSERT INTO operations_flight_plan_pilots(plan_id,user_id) VALUES($1,$2)",[planId,req.user.id]);
                }
                await client.query("UPDATE operations_flight_plans SET pilot_user_id=COALESCE(pilot_user_id,$1),updated_at=CURRENT_TIMESTAMP WHERE id=$2",[req.user.id,planId]);
            }
            await client.query("UPDATE operations_aircraft_state SET status='reserved',reservation_id=$1,updated_at=CURRENT_TIMESTAMP WHERE registration=$2",[assignmentId,reg]);
            await client.query("COMMIT");
            await audit(req,"assignment.claim",assignmentId,{registration:reg,planIds:ids});
            return res.status(201).json({id:assignmentId,assigned:true,registration:reg,message:"The aircraft and scheduled legs have been reserved for your account."});
        } catch(error) {
            await client.query("ROLLBACK").catch(()=>{});
            if(error.code==="23505")return res.status(409).json({error:"This aircraft has just been assigned to another pilot. Generate a new assignment."});
            console.error("Route Centre assignment failed:",error.message);
            return res.status(500).json({error:"Unable to reserve this assignment."});
        } finally { client.release(); }
    });

    app.get("/api/operations/route-centre/assignments",authenticate,async(req,res)=>{
        try {
            const rows=await query("SELECT a.id,a.registration,a.status,a.created_at,a.updated_at,json_agg(json_build_object('planId',p.id,'flightNumber',p.flight_number,"+
                "'departure',p.departure_icao,'arrival',p.arrival_icao,'scheduledDeparture',p.scheduled_departure,'durationMinutes',p.estimated_duration_minutes) ORDER BY l.leg_order) legs "+
                "FROM operations_route_assignments a JOIN operations_route_assignment_legs l ON l.assignment_id=a.id JOIN operations_flight_plans p ON p.id=l.plan_id "+
                "WHERE a.pilot_user_id=$1 GROUP BY a.id ORDER BY a.created_at DESC LIMIT 50",[req.user.id]);
            return res.json({assignments:rows.rows});
        } catch(error) { console.error("Route Centre assignments failed:",error.message);return res.status(500).json({error:"Unable to load your assignments."}); }
    });

    app.post("/api/operations/route-centre/assignments/:id/release",authenticate,async(req,res)=>{
        const id=Number.parseInt(req.params.id,10);if(!Number.isSafeInteger(id)||id<1)return res.status(400).json({error:"Invalid assignment ID."});
        const client=await pool.connect();
        try {
            await client.query("BEGIN");
            const found=await client.query("SELECT * FROM operations_route_assignments WHERE id=$1 AND pilot_user_id=$2 FOR UPDATE",[id,req.user.id]);
            const assignment=found.rows[0];
            if(!assignment||assignment.status!=="active"){await client.query("ROLLBACK");return res.status(409).json({error:"This assignment is no longer active."});}
            const legs=await client.query("SELECT plan_id,pilot_assignment_added FROM operations_route_assignment_legs WHERE assignment_id=$1 ORDER BY leg_order",[id]);
            for(const leg of legs.rows) {
                if (leg.pilot_assignment_added) {
                    await client.query("DELETE FROM operations_flight_plan_pilots WHERE plan_id=$1 AND user_id=$2",[leg.plan_id,req.user.id]);
                    await client.query("UPDATE operations_flight_plans SET pilot_user_id=(SELECT user_id FROM operations_flight_plan_pilots WHERE plan_id=$1 ORDER BY created_at ASC LIMIT 1),updated_at=CURRENT_TIMESTAMP WHERE id=$1",[leg.plan_id]);
                }
            }
            await client.query("UPDATE operations_route_assignments SET status='released',updated_at=CURRENT_TIMESTAMP WHERE id=$1",[id]);
            await client.query("UPDATE operations_aircraft_state SET status='unverified',current_icao=NULL,verified_at=NULL,location_source='unverified_after_release',reservation_id=NULL,updated_at=CURRENT_TIMESTAMP WHERE registration=$1 AND reservation_id=$2",[assignment.registration,id]);
            await client.query("COMMIT");await audit(req,"assignment.release",id,{registration:assignment.registration});
            return res.json({released:true,message:"Assignment released. Operations must verify the aircraft station again before another assignment."});
        } catch(error) {
            await client.query("ROLLBACK").catch(()=>{});console.error("Route Centre release failed:",error.message);
            return res.status(500).json({error:"Unable to release this assignment."});
        } finally { client.release(); }
    });

    app.post("/api/operations/route-centre/assignments/:id/reconcile",authenticate,async(req,res)=>{
        const id=Number.parseInt(req.params.id,10);if(!Number.isSafeInteger(id)||id<1)return res.status(400).json({error:"Invalid assignment ID."});
        const client=await pool.connect();
        try {
            await client.query("BEGIN");
            const found=await client.query("SELECT * FROM operations_route_assignments WHERE id=$1 AND pilot_user_id=$2 FOR UPDATE",[id,req.user.id]);
            const assignment=found.rows[0];
            if(!assignment||assignment.status!=="active"){await client.query("ROLLBACK");return res.status(409).json({error:"This assignment is not active."});}
            const legs=await client.query("SELECT p.id,p.departure_icao,p.arrival_icao,p.scheduled_departure FROM operations_route_assignment_legs l "+
                "JOIN operations_flight_plans p ON p.id=l.plan_id WHERE l.assignment_id=$1 ORDER BY l.leg_order",[id]);
            const matched=[];
            for(const leg of legs.rows) {
                const foundFlight=await client.query("SELECT f.newsky_id AS id,f.dep_icao,f.arr_icao,f.synced_at FROM newsky_airline_flights f "+
                    "JOIN users u ON UPPER(BTRIM(u.newsky_pilot_id))=UPPER(BTRIM(f.pilot_newsky_id)) "+
                    "WHERE UPPER(BTRIM(f.aircraft_registration))=$1 AND UPPER(BTRIM(f.dep_icao))=$2 AND UPPER(BTRIM(f.arr_icao))=$3 "+
                    "AND f.dep_time ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T' AND u.id=$5 "+
                    "AND f.dep_time::timestamptz BETWEEN $4::timestamptz-INTERVAL '4 hours' AND $4::timestamptz+INTERVAL '12 hours' "+
                    "ORDER BY ABS(EXTRACT(EPOCH FROM(f.dep_time::timestamptz-$4::timestamptz))) LIMIT 1",
                    [assignment.registration,leg.departure_icao,leg.arrival_icao,leg.scheduled_departure,assignment.pilot_user_id]);
                matched.push({found:Boolean(foundFlight.rows[0]),flight:foundFlight.rows[0]||null});
                if(!foundFlight.rows[0])break;
            }
            const complete=matched.length===legs.rows.length&&matched.every(x=>x.found);
            if(complete) {
                const last=matched[matched.length-1].flight;
                await client.query("UPDATE operations_aircraft_state SET current_icao=$1,status='available',verified_at=$2,location_source='newsky_completed_flight',reservation_id=NULL,updated_at=CURRENT_TIMESTAMP "+
                    "WHERE registration=$3 AND reservation_id=$4",[last.arr_icao,last.synced_at,assignment.registration,id]);
                await client.query("UPDATE operations_route_assignments SET status='completed',updated_at=CURRENT_TIMESTAMP WHERE id=$1",[id]);
                await client.query("COMMIT");await audit(req,"assignment.reconciled",id,{registration:assignment.registration,matchedLegs:matched.length});
                return res.json({complete:true,matchedLegs:matched.length,totalLegs:legs.rows.length,lastConfirmedAirport:last.arr_icao,
                    message:"Every leg matched a completed NewSky flight record. The last confirmed airport is not live telemetry."});
            }
            await client.query("COMMIT");
            return res.json({complete:false,matchedLegs:matched.filter(x=>x.found).length,totalLegs:legs.rows.length,
                message:"The remaining legs are not yet present as matching completed NewSky flight records. The aircraft remains reserved."});
        } catch(error) {
            await client.query("ROLLBACK").catch(()=>{});console.error("Route Centre reconciliation failed:",error.message);
            return res.status(500).json({error:"Unable to reconcile this assignment against imported NewSky flights."});
        } finally { client.release(); }
    });
}

module.exports={initializeRouteCentreSchema,registerRouteCentreRoutes,buildRouteCandidates,buildHistoricalRouteCandidates,buildHistoricalRouteCandidatesWithAircraftPreference,buildVerifiedAircraftPositions,buildAutomaticAircraftPositions,buildAircraftFleet,buildAircraftBasedRouteCandidates,buildAircraftTypeChoices,explainNoRouteCandidates,positionIsFresh:fresh,isEuropeAirport:isEurope,normalizeRegistration:registration,EAG_FLEET_AIRCRAFT,OBSERVED_AIRCRAFT_TYPE_LABELS,getFleetAircraftType};
 "+
                    // An in-progress/future flight is not a completed airport position.
                    // Exclude it here so the query falls back to the previous confirmed arrival.
                    "AND (f.dep_time::timestamptz+f.duration*INTERVAL '1 minute')<=CURRENT_TIMESTAMP "+
                "ORDER BY (f.dep_time::timestamptz+f.duration*INTERVAL '1 minute') DESC,f.synced_at DESC "+
                "LIMIT 1"+
            ") latest ON TRUE "+
            "LEFT JOIN operations_aircraft_state s ON UPPER(BTRIM(s.registration))=r.registration "+
            "ORDER BY r.registration"
        );
        return buildAircraftFleet(result.rows);
    }
    async function airports() {
        // A station must be a possible departure point, not merely an airport
        // that appears as an arrival somewhere in historical flight records.
        const r=await query("SELECT DISTINCT UPPER(BTRIM(dep_icao)) AS airport FROM newsky_airline_flights "+
            "WHERE BTRIM(dep_icao) ~ '^[A-Za-z0-9]{4}$' AND BTRIM(arr_icao) ~ '^[A-Za-z0-9]{4}$' "+
            "AND UPPER(BTRIM(dep_icao))<>UPPER(BTRIM(arr_icao)) AND duration BETWEEN 10 AND 900 ORDER BY airport");
        return r.rows.map(x=>x.airport);
    }
    async function audit(req,action,id,details) {
        try { await query("INSERT INTO platform_audit_log(actor_id,actor_username,action,target_type,target_id,details) VALUES($1,$2,$3,'route_centre',$4,$5::jsonb)",
            [req.user.id,req.user.username||"unknown",action,String(id||""),JSON.stringify(details||{})]); }
        catch(error) { console.warn("Route Centre audit entry failed:",error.message); }
    }

    app.get("/api/operations/route-centre",async(req,res)=>{
        try {
            const [summary,sync,typeRows]=await Promise.all([
                query("WITH valid AS (SELECT UPPER(BTRIM(dep_icao)) dep,UPPER(BTRIM(arr_icao)) arr FROM newsky_airline_flights "+
                    "WHERE dep_icao ~ '^[A-Za-z0-9]{4}$' AND arr_icao ~ '^[A-Za-z0-9]{4}$' AND dep_icao<>arr_icao AND duration>0), "+
                    "airports AS (SELECT dep airport FROM valid UNION SELECT arr airport FROM valid), "+
                    "pairs AS (SELECT dep,arr FROM valid GROUP BY dep,arr) "+
                    "SELECT (SELECT COUNT(*)::INTEGER FROM valid) AS imported_flights,"+
                    "(SELECT COUNT(*)::INTEGER FROM pairs) AS route_pairs,(SELECT COUNT(*)::INTEGER FROM airports) AS airports"),
                query("SELECT status,last_completed_at,last_error FROM flight_sync_state WHERE sync_key='global' LIMIT 1"),
                query("SELECT DISTINCT UPPER(BTRIM(aircraft_type)) AS icao_type FROM newsky_airline_flights "+
                    "WHERE aircraft_type IS NOT NULL AND BTRIM(aircraft_type)<>'' ORDER BY icao_type")
            ]);
            const counts=summary.rows[0]||{};
            const aircraftTypes=buildAircraftTypeChoices(typeRows.rows);
            res.set("Cache-Control","no-store");
            return res.json({
                importedFlights:Number(counts.imported_flights||0),
                routePairCount:Number(counts.route_pairs||0),
                airportCount:Number(counts.airports||0),
                observedAircraftTypeCount:typeRows.rows.length,
                sync:sync.rows[0]||null,
                aircraftTypes,
                newSkySyncConfigured:Boolean(process.env.NEWSKY_API_KEY),
                newSkyLiveMapUrl:"https://newsky.app/map/ecv"
            });
        } catch(error) {
            console.error("Route Centre public data failed:",error.message);
            return res.status(500).json({error:"Unable to load imported route history."});
        }
    });

    app.get("/api/operations/route-centre/aircraft",async(req,res)=>{
        try {
            const aircraft=await fleet();
            const publicAircraft=aircraft.map(({notes,...item})=>item);
            const aircraftTypes=buildAircraftTypeChoices(publicAircraft.map(item=>item.aircraftTypeCode).filter(Boolean));
            const positions=publicAircraft.filter(item=>item.currentAirport);
            const sync=await query("SELECT last_completed_at,airline_flights_full_synced_at,status,last_error FROM flight_sync_state WHERE sync_key='global' LIMIT 1");
            res.set("Cache-Control","no-store");
            return res.json({
                aircraft:publicAircraft,
                aircraftCount:publicAircraft.length,
                locatedAircraftCount:positions.length,
                recentPositionCount:positions.filter(item=>item.positionFreshness==="recent").length,
                olderPositionCount:positions.filter(item=>["stale","very-stale"].includes(item.positionFreshness)).length,
                aircraftTypes,
                sync:sync.rows[0]||null,
                liveMapUrl:"https://newsky.app/map/ecv"
            });
        } catch(error) {
            console.error("Route Centre public fleet failed:",error.message);
            return res.status(500).json({error:"Unable to load the aircraft position register."});
        }
    });

    app.get("/api/platform/route-centre/fleet",requirePermission("operations.read"),async(req,res)=>{
        try {
            const aircraft=await fleet();
            const aircraftTypes=buildAircraftTypeChoices(aircraft.map(item=>item.aircraftTypeCode).filter(Boolean));
            res.set("Cache-Control","no-store");
            return res.json({fleet:aircraft,airports:await airports(),aircraftTypes});
        } catch(error) {
            console.error("Route Centre fleet failed:",error.message);
            return res.status(500).json({error:"Unable to load the observed aircraft fleet."});
        }
    });

    app.put("/api/platform/route-centre/fleet/:registration",requirePermission("operations.write"),async(req,res)=>{
        const reg=registration(req.params.registration),requestedType=clean(req.body&&req.body.aircraftType,80),
            selectedType=requestedType?getFleetAircraftType(requestedType):null,type=selectedType?selectedType.icaoType:"",
            airport=icao(req.body&&req.body.currentIcao),status=clean(req.body&&req.body.status,20),notes=clean(req.body&&req.body.notes,500);
        if(!reg)return res.status(400).json({error:"Enter a valid aircraft registration."});
        if(!["available","maintenance","unavailable","unverified"].includes(status))return res.status(400).json({error:"Choose an available, maintenance, unavailable or unverified status."});
        try {
            const known=await query("SELECT 1 FROM newsky_airline_flights WHERE UPPER(BTRIM(aircraft_registration))=$1 LIMIT 1",[reg]);
            if(!known.rows.length)return res.status(404).json({error:"This registration has not been observed in imported NewSky flight history."});
            const active=await query("SELECT id FROM operations_route_assignments WHERE registration=$1 AND status='active' LIMIT 1",[reg]);
            if(active.rows.length)return res.status(409).json({error:"This aircraft is reserved in an active Route Centre assignment. The pilot must release or reconcile it first."});
            if(status==="available") {
                if(!selectedType||!airport)return res.status(400).json({error:"An available aircraft needs a published Echo Air Group aircraft type and a verified airport."});
                const exists=await query("SELECT 1 FROM newsky_airline_flights WHERE UPPER(BTRIM(dep_icao))=$1 "+
                    "AND BTRIM(dep_icao) ~ '^[A-Za-z0-9]{4}$' AND BTRIM(arr_icao) ~ '^[A-Za-z0-9]{4}$' "+
                    "AND UPPER(BTRIM(arr_icao))<>$1 AND duration BETWEEN 10 AND 900 LIMIT 1",[airport]);
                if(!exists.rows.length)return res.status(400).json({error:"Choose a departure airport with at least one valid completed Echo Air Group route in imported NewSky history."});
            }
            const saved=await query("INSERT INTO operations_aircraft_state(registration,aircraft_type,current_icao,status,verified_at,location_source,updated_by,notes,updated_at) "+
                "VALUES($1,$2,$3,$4,CASE WHEN $4='available' THEN CURRENT_TIMESTAMP ELSE NULL END,'operations_verified',$5,$6,CURRENT_TIMESTAMP) "+
                "ON CONFLICT(registration) DO UPDATE SET aircraft_type=EXCLUDED.aircraft_type,current_icao=EXCLUDED.current_icao,status=EXCLUDED.status,verified_at=EXCLUDED.verified_at,"+
                "location_source='operations_verified',reservation_id=NULL,updated_by=EXCLUDED.updated_by,notes=EXCLUDED.notes,updated_at=CURRENT_TIMESTAMP "+
                "RETURNING registration,aircraft_type,current_icao,status,verified_at,location_source,updated_at",
                [reg,type,airport,status,req.user.id,notes]);
            await audit(req,"aircraft.position.update",reg,{status,currentAirport:airport,aircraftType:selectedType?selectedType.name:null,aircraftTypeCode:type});
            return res.json({aircraft:saved.rows[0],message:status==="available"?"Aircraft station verified and saved.":"Aircraft status updated."});
        } catch(error) { console.error("Route Centre aircraft update failed:",error.message);return res.status(500).json({error:"Unable to update aircraft status."}); }
    });

    app.post("/api/operations/route-centre/generate",async(req,res)=>{
        try {
            res.set("Cache-Control","no-store");
            const legs=Number(req.body&&req.body.legs);
            const maxDurationMinutes=Number(req.body&&req.body.maxDurationMinutes);
            const region=req.body&&req.body.region==="europe"?"europe":"all";
            const requestedAircraftType=String(req.body&&req.body.aircraftType||"").trim().toUpperCase();
            const selectedAircraft=requestedAircraftType?getFleetAircraftType(requestedAircraftType):null;
            if(!Number.isInteger(legs)||legs<1||legs>3)
                return res.status(400).json({error:"Choose between 1 and 3 route legs."});
            if(!Number.isInteger(maxDurationMinutes)||maxDurationMinutes<60||maxDurationMinutes>720)
                return res.status(400).json({error:"Choose a maximum route duration between 1 and 12 hours."});
            if(requestedAircraftType&&!selectedAircraft)
                return res.status(400).json({error:"Choose an aircraft from the observed Echo Air Group fleet."});

            const [aircraft,routeResult]=await Promise.all([
                fleet(),
                query(
                    "SELECT UPPER(BTRIM(dep_icao)) AS departure,UPPER(BTRIM(arr_icao)) AS arrival,"+
                    "UPPER(BTRIM(aircraft_type)) AS aircraft_type,"+
                    "ROUND(AVG(duration)::numeric)::INTEGER AS duration_minutes,"+
                    "ROUND(AVG(NULLIF(distance,0))::numeric)::INTEGER AS distance_nm,"+
                    "COUNT(*)::INTEGER AS flown_count "+
                    "FROM newsky_airline_flights "+
                    "WHERE LENGTH(BTRIM(dep_icao))=4 AND BTRIM(dep_icao) ~ '^[A-Za-z0-9]{4}$' "+
                    "AND LENGTH(BTRIM(arr_icao))=4 AND BTRIM(arr_icao) ~ '^[A-Za-z0-9]{4}$' "+
                    "AND UPPER(BTRIM(dep_icao))<>UPPER(BTRIM(arr_icao)) "+
                    "AND aircraft_type IS NOT NULL AND BTRIM(aircraft_type)<>'' "+
                    "AND duration BETWEEN 10 AND 900 "+
                    (selectedAircraft?"AND UPPER(BTRIM(aircraft_type))=$1 ":"")+
                    "GROUP BY UPPER(BTRIM(dep_icao)),UPPER(BTRIM(arr_icao)),UPPER(BTRIM(aircraft_type)) "+
                    "ORDER BY departure,arrival,aircraft_type",
                    selectedAircraft?[selectedAircraft.icaoType]:[]
                )
            ]);

            const locatedAircraft=aircraft.filter(item=>item.currentAirport);
            const eligibleAircraft=aircraft.filter(item=>item.routeEligible&&item.currentAirport&&item.aircraftTypeCode);
            const candidates=buildAircraftBasedRouteCandidates(routeResult.rows,aircraft,{
                region,legs,maxDurationMinutes,aircraftType:selectedAircraft?selectedAircraft.icaoType:""
            });
            if(!candidates.length) {
                const typeAircraft=eligibleAircraft.filter(item=>!selectedAircraft||item.aircraftTypeCode===selectedAircraft.icaoType);
                const regionLabel=region==="europe"?"Europe":"worldwide";
                let message;
                if(!typeAircraft.length) {
                    message=selectedAircraft
                        ?"No "+selectedAircraft.name+" has a usable last-known airport in the imported airline register. The aircraft is still listed in the fleet when a registration exists, but a route cannot start without a recorded airport."
                        :"No aircraft currently has a usable recorded airport and aircraft type. Check the imported NewSky flight history and the aircraft position register.";
                } else {
                    const stations=Array.from(new Set(typeAircraft.map(item=>item.currentAirport))).sort();
                    message="There are "+typeAircraft.length+" eligible aircraft with recorded stations"+
                        (stations.length?": "+stations.join(", "):"")+
                        ", but no completed "+regionLabel+" route of "+legs+" leg(s) from those stations matches the selected maximum of "+maxDurationMinutes+
                        " airborne minutes. Route Centre will not invent a route or start it at an airport without a matching aircraft.";
                }
                return res.json({
                    route:null,candidateCount:0,routePairCount:routeResult.rows.length,
                    aircraftCount:aircraft.length,locatedAircraftCount:locatedAircraft.length,
                    eligibleAircraftCount:eligibleAircraft.length,
                    aircraftType:selectedAircraft?selectedAircraft.icaoType:null,
                    message
                });
            }

            const requestedExclusions=Array.isArray(req.body&&req.body.excludeRoutes)
                ?req.body.excludeRoutes.slice(0,30)
                :[req.body&&req.body.excludeRoute];
            const excluded=new Set(requestedExclusions.map(value=>clean(value,32))
                .filter(value=>/^[A-Z0-9]{4}(?:-[A-Z0-9]{4}){1,3}$/.test(value)));
            const alternatives=excluded.size?candidates.filter(route=>!excluded.has(route.routeCode)):candidates;
            const available=alternatives.length?alternatives:candidates;
            const route=available[crypto.randomInt(available.length)];
            const plane=route.assignedAircraft;
            const ageText=plane.positionAgeMinutes===null
                ?"position age unknown"
                :(plane.positionAgeMinutes<60?plane.positionAgeMinutes+" minutes ago":
                    (plane.positionAgeMinutes<1440?Math.floor(plane.positionAgeMinutes/60)+" hours ago":
                        Math.floor(plane.positionAgeMinutes/1440)+" days ago"));
            const sourceText=plane.locationSource==="operations_verified"
                ?"last Operations-verified station"
                :"last completed NewSky arrival";
            return res.json({
                route,candidateCount:available.length,routePairCount:routeResult.rows.length,
                aircraftCount:aircraft.length,locatedAircraftCount:locatedAircraft.length,
                eligibleAircraftCount:eligibleAircraft.length,
                aircraftType:plane.aircraftTypeCode,
                message:"Route matched to "+plane.registration+" ("+plane.aircraftType+") at "+plane.currentAirport+", based on its "+sourceText+" "+ageText+
                    ". This is the best recorded station, not live parking telemetry. Confirm the aircraft in NewSky/Operations before departure."
            });
        } catch(error) {
            console.error("Route Centre aircraft-based generation failed:",error.message);
            return res.status(500).json({error:"The aircraft-based route generator could not complete."});
        }
    });

    app.post("/api/operations/route-centre/assignments",authenticate,async(req,res)=>{
        const reg=registration(req.body&&req.body.registration),ids=Array.isArray(req.body&&req.body.planIds)?req.body.planIds.map(Number):[];
        if(!reg||ids.length<1||ids.length>3||ids.some(x=>!Number.isSafeInteger(x)||x<1)||new Set(ids).size!==ids.length)
            return res.status(400).json({error:"The generated assignment is invalid. Generate a new assignment and try again."});
        const client=await pool.connect();
        try {
            await client.query("BEGIN");
            const stateResult=await client.query("SELECT * FROM operations_aircraft_state WHERE registration=$1 FOR UPDATE",[reg]);
            const state=stateResult.rows[0];
            if(!state||state.status!=="available"||!fresh(state)||!icao(state.current_icao)) {
                await client.query("ROLLBACK");return res.status(409).json({error:"This aircraft's station is no longer verified and available. Generate a new assignment."});
            }
            const active=await client.query("SELECT id FROM operations_route_assignments WHERE registration=$1 AND status='active' LIMIT 1",[reg]);
            if(active.rows.length) { await client.query("ROLLBACK");return res.status(409).json({error:"This aircraft is already reserved for another assignment."}); }
            const rows=await client.query("SELECT p.id,p.departure_icao,p.arrival_icao,p.scheduled_departure,p.estimated_duration_minutes,p.aircraft_registration,p.status,p.published,p.capacity,"+
                "(SELECT COUNT(*)::INTEGER FROM operations_flight_plan_pilots pp WHERE pp.plan_id=p.id) pilot_count,"+
                "EXISTS(SELECT 1 FROM operations_flight_plan_pilots pp WHERE pp.plan_id=p.id AND pp.user_id=$2) already_assigned "+
                "FROM operations_flight_plans p WHERE p.id=ANY($1::bigint[]) ORDER BY p.scheduled_departure FOR UPDATE OF p",[ids,req.user.id]);
            const plans=rows.rows;
            if(plans.length!==ids.length||plans.some((p,i)=>Number(p.id)!==ids[i])) {
                await client.query("ROLLBACK");return res.status(409).json({error:"One or more scheduled legs have changed. Generate a new assignment."});
            }
            let airport=state.current_icao,arrivalTime=null;
            for(const p of plans) {
                if(p.aircraft_registration!==reg||p.status!=="planned"||p.published!==true||new Date(p.scheduled_departure).getTime()<=Date.now()||
                    (!p.already_assigned&&Number(p.pilot_count)>=Number(p.capacity))||icao(p.departure_icao)!==airport) {
                    await client.query("ROLLBACK");return res.status(409).json({error:"The schedule, aircraft, route sequence or pilot capacity changed. Generate a new assignment."});
                }
                const departureTime=new Date(p.scheduled_departure).getTime();
                if(arrivalTime!==null) {
                    const gap=(departureTime-arrivalTime)/60000;
                    if(gap<MIN_TURNAROUND_MINUTES||gap>MAX_TURNAROUND_MINUTES) {
                        await client.query("ROLLBACK");return res.status(409).json({error:"The connection between scheduled legs is no longer valid. Generate a new assignment."});
                    }
                }
                airport=icao(p.arrival_icao);
                arrivalTime=departureTime+Number(p.estimated_duration_minutes)*60000;
            }
            const inserted=await client.query("INSERT INTO operations_route_assignments(pilot_user_id,registration,status,filters) VALUES($1,$2,'active',$3::jsonb) RETURNING id",
                [req.user.id,reg,JSON.stringify({source:"route-centre-generator"})]);
            const assignmentId=Number(inserted.rows[0].id);
            for(let i=0;i<plans.length;i++) {
                const planId=Number(plans[i].id);
                await client.query("INSERT INTO operations_route_assignment_legs(assignment_id,plan_id,leg_order,pilot_assignment_added) VALUES($1,$2,$3,$4)",[assignmentId,planId,i+1,!plans[i].already_assigned]);
                if (!plans[i].already_assigned) {
                    await client.query("INSERT INTO operations_flight_plan_pilots(plan_id,user_id) VALUES($1,$2)",[planId,req.user.id]);
                }
                await client.query("UPDATE operations_flight_plans SET pilot_user_id=COALESCE(pilot_user_id,$1),updated_at=CURRENT_TIMESTAMP WHERE id=$2",[req.user.id,planId]);
            }
            await client.query("UPDATE operations_aircraft_state SET status='reserved',reservation_id=$1,updated_at=CURRENT_TIMESTAMP WHERE registration=$2",[assignmentId,reg]);
            await client.query("COMMIT");
            await audit(req,"assignment.claim",assignmentId,{registration:reg,planIds:ids});
            return res.status(201).json({id:assignmentId,assigned:true,registration:reg,message:"The aircraft and scheduled legs have been reserved for your account."});
        } catch(error) {
            await client.query("ROLLBACK").catch(()=>{});
            if(error.code==="23505")return res.status(409).json({error:"This aircraft has just been assigned to another pilot. Generate a new assignment."});
            console.error("Route Centre assignment failed:",error.message);
            return res.status(500).json({error:"Unable to reserve this assignment."});
        } finally { client.release(); }
    });

    app.get("/api/operations/route-centre/assignments",authenticate,async(req,res)=>{
        try {
            const rows=await query("SELECT a.id,a.registration,a.status,a.created_at,a.updated_at,json_agg(json_build_object('planId',p.id,'flightNumber',p.flight_number,"+
                "'departure',p.departure_icao,'arrival',p.arrival_icao,'scheduledDeparture',p.scheduled_departure,'durationMinutes',p.estimated_duration_minutes) ORDER BY l.leg_order) legs "+
                "FROM operations_route_assignments a JOIN operations_route_assignment_legs l ON l.assignment_id=a.id JOIN operations_flight_plans p ON p.id=l.plan_id "+
                "WHERE a.pilot_user_id=$1 GROUP BY a.id ORDER BY a.created_at DESC LIMIT 50",[req.user.id]);
            return res.json({assignments:rows.rows});
        } catch(error) { console.error("Route Centre assignments failed:",error.message);return res.status(500).json({error:"Unable to load your assignments."}); }
    });

    app.post("/api/operations/route-centre/assignments/:id/release",authenticate,async(req,res)=>{
        const id=Number.parseInt(req.params.id,10);if(!Number.isSafeInteger(id)||id<1)return res.status(400).json({error:"Invalid assignment ID."});
        const client=await pool.connect();
        try {
            await client.query("BEGIN");
            const found=await client.query("SELECT * FROM operations_route_assignments WHERE id=$1 AND pilot_user_id=$2 FOR UPDATE",[id,req.user.id]);
            const assignment=found.rows[0];
            if(!assignment||assignment.status!=="active"){await client.query("ROLLBACK");return res.status(409).json({error:"This assignment is no longer active."});}
            const legs=await client.query("SELECT plan_id,pilot_assignment_added FROM operations_route_assignment_legs WHERE assignment_id=$1 ORDER BY leg_order",[id]);
            for(const leg of legs.rows) {
                if (leg.pilot_assignment_added) {
                    await client.query("DELETE FROM operations_flight_plan_pilots WHERE plan_id=$1 AND user_id=$2",[leg.plan_id,req.user.id]);
                    await client.query("UPDATE operations_flight_plans SET pilot_user_id=(SELECT user_id FROM operations_flight_plan_pilots WHERE plan_id=$1 ORDER BY created_at ASC LIMIT 1),updated_at=CURRENT_TIMESTAMP WHERE id=$1",[leg.plan_id]);
                }
            }
            await client.query("UPDATE operations_route_assignments SET status='released',updated_at=CURRENT_TIMESTAMP WHERE id=$1",[id]);
            await client.query("UPDATE operations_aircraft_state SET status='unverified',current_icao=NULL,verified_at=NULL,location_source='unverified_after_release',reservation_id=NULL,updated_at=CURRENT_TIMESTAMP WHERE registration=$1 AND reservation_id=$2",[assignment.registration,id]);
            await client.query("COMMIT");await audit(req,"assignment.release",id,{registration:assignment.registration});
            return res.json({released:true,message:"Assignment released. Operations must verify the aircraft station again before another assignment."});
        } catch(error) {
            await client.query("ROLLBACK").catch(()=>{});console.error("Route Centre release failed:",error.message);
            return res.status(500).json({error:"Unable to release this assignment."});
        } finally { client.release(); }
    });

    app.post("/api/operations/route-centre/assignments/:id/reconcile",authenticate,async(req,res)=>{
        const id=Number.parseInt(req.params.id,10);if(!Number.isSafeInteger(id)||id<1)return res.status(400).json({error:"Invalid assignment ID."});
        const client=await pool.connect();
        try {
            await client.query("BEGIN");
            const found=await client.query("SELECT * FROM operations_route_assignments WHERE id=$1 AND pilot_user_id=$2 FOR UPDATE",[id,req.user.id]);
            const assignment=found.rows[0];
            if(!assignment||assignment.status!=="active"){await client.query("ROLLBACK");return res.status(409).json({error:"This assignment is not active."});}
            const legs=await client.query("SELECT p.id,p.departure_icao,p.arrival_icao,p.scheduled_departure FROM operations_route_assignment_legs l "+
                "JOIN operations_flight_plans p ON p.id=l.plan_id WHERE l.assignment_id=$1 ORDER BY l.leg_order",[id]);
            const matched=[];
            for(const leg of legs.rows) {
                const foundFlight=await client.query("SELECT f.newsky_id AS id,f.dep_icao,f.arr_icao,f.synced_at FROM newsky_airline_flights f "+
                    "JOIN users u ON UPPER(BTRIM(u.newsky_pilot_id))=UPPER(BTRIM(f.pilot_newsky_id)) "+
                    "WHERE UPPER(BTRIM(f.aircraft_registration))=$1 AND UPPER(BTRIM(f.dep_icao))=$2 AND UPPER(BTRIM(f.arr_icao))=$3 "+
                    "AND f.dep_time ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T' AND u.id=$5 "+
                    "AND f.dep_time::timestamptz BETWEEN $4::timestamptz-INTERVAL '4 hours' AND $4::timestamptz+INTERVAL '12 hours' "+
                    "ORDER BY ABS(EXTRACT(EPOCH FROM(f.dep_time::timestamptz-$4::timestamptz))) LIMIT 1",
                    [assignment.registration,leg.departure_icao,leg.arrival_icao,leg.scheduled_departure,assignment.pilot_user_id]);
                matched.push({found:Boolean(foundFlight.rows[0]),flight:foundFlight.rows[0]||null});
                if(!foundFlight.rows[0])break;
            }
            const complete=matched.length===legs.rows.length&&matched.every(x=>x.found);
            if(complete) {
                const last=matched[matched.length-1].flight;
                await client.query("UPDATE operations_aircraft_state SET current_icao=$1,status='available',verified_at=$2,location_source='newsky_completed_flight',reservation_id=NULL,updated_at=CURRENT_TIMESTAMP "+
                    "WHERE registration=$3 AND reservation_id=$4",[last.arr_icao,last.synced_at,assignment.registration,id]);
                await client.query("UPDATE operations_route_assignments SET status='completed',updated_at=CURRENT_TIMESTAMP WHERE id=$1",[id]);
                await client.query("COMMIT");await audit(req,"assignment.reconciled",id,{registration:assignment.registration,matchedLegs:matched.length});
                return res.json({complete:true,matchedLegs:matched.length,totalLegs:legs.rows.length,lastConfirmedAirport:last.arr_icao,
                    message:"Every leg matched a completed NewSky flight record. The last confirmed airport is not live telemetry."});
            }
            await client.query("COMMIT");
            return res.json({complete:false,matchedLegs:matched.filter(x=>x.found).length,totalLegs:legs.rows.length,
                message:"The remaining legs are not yet present as matching completed NewSky flight records. The aircraft remains reserved."});
        } catch(error) {
            await client.query("ROLLBACK").catch(()=>{});console.error("Route Centre reconciliation failed:",error.message);
            return res.status(500).json({error:"Unable to reconcile this assignment against imported NewSky flights."});
        } finally { client.release(); }
    });
}

module.exports={initializeRouteCentreSchema,registerRouteCentreRoutes,buildRouteCandidates,buildHistoricalRouteCandidates,buildHistoricalRouteCandidatesWithAircraftPreference,buildVerifiedAircraftPositions,buildAutomaticAircraftPositions,buildAircraftFleet,buildAircraftBasedRouteCandidates,buildAircraftTypeChoices,explainNoRouteCandidates,positionIsFresh:fresh,isEuropeAirport:isEurope,normalizeRegistration:registration,EAG_FLEET_AIRCRAFT,OBSERVED_AIRCRAFT_TYPE_LABELS,getFleetAircraftType};
