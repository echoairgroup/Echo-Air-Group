"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {buildRouteCandidates,buildHistoricalRouteCandidates,buildHistoricalRouteCandidatesWithAircraftPreference,buildVerifiedAircraftPositions,buildAutomaticAircraftPositions,buildAircraftFleet,buildAircraftBasedRouteCandidates,explainNoRouteCandidates,isEuropeAirport,normalizeRegistration,positionIsFresh}=require("../route-centre");
const now=Date.parse("2026-12-10T08:00:00Z");
const from="2026-12-10T00:00:00Z",to="2026-12-11T00:00:00Z";
function plane(overrides={}){return{registration:"9H-EAI",aircraft_type:"Airbus A320",current_icao:"LIRF",status:"available",verified_at:new Date(now-60000),location_source:"operations_verified",...overrides};}
function plan(id,departure,arrival,time,duration=90,overrides={}){return{id,flight_number:"EAG"+id,departure_icao:departure,arrival_icao:arrival,scheduled_departure:time,
 estimated_duration_minutes:duration,aircraft_registration:"9H-EAI",aircraft:"Airbus A320",status:"planned",published:true,capacity:1,pilot_count:0,...overrides};}

test("normalizes aircraft registrations and rejects malformed values",()=>{
 assert.equal(normalizeRegistration(" 9h-eai "),"9H-EAI");
 assert.equal(normalizeRegistration("bad value"),null);
});
test("Europe region uses supported ICAO location prefixes",()=>{
 assert.equal(isEuropeAirport("EHAM"),true);assert.equal(isEuropeAirport("LIRF"),true);assert.equal(isEuropeAirport("KJFK"),false);
});
test("only recently verified aircraft stations are eligible",()=>{
 assert.equal(positionIsFresh(plane(),now),true);
 assert.equal(positionIsFresh(plane({verified_at:new Date(now-25*60*60*1000)}),now),false);
 const found=buildRouteCandidates([plan(1,"LIRF","LEAL","2026-12-10T09:00:00Z")],
 [plane({verified_at:new Date(now-25*60*60*1000)})],{from,to,region:"all"},now);
 assert.equal(found.length,0);
});
test("generates continuous return chains for the same aircraft with turnaround",()=>{
 const plans=[plan(1,"LIRF","LEAL","2026-12-10T09:00:00Z"),plan(2,"LEAL","LOWI","2026-12-10T11:15:00Z"),
  plan(3,"LOWI","LIRF","2026-12-10T13:30:00Z")];
 const found=buildRouteCandidates(plans,[plane()],{from,to,region:"europe",style:"round-trip"},now);
 assert.equal(found.length,1);assert.deepEqual(found[0].legs.map(x=>x.planId),[1,2,3]);assert.equal(found[0].legs.at(-1).arrival,"LIRF");
});
test("rejects disconnected routes, short turnaround and mixed registrations",()=>{
 const plans=[plan(1,"LIRF","LEAL","2026-12-10T09:00:00Z"),plan(2,"LOWI","LIRF","2026-12-10T11:00:00Z"),
  plan(3,"LEAL","LIRF","2026-12-10T10:50:00Z"),plan(4,"LEAL","LIRF","2026-12-10T11:00:00Z",90,{aircraft_registration:"9H-XYZ"})];
 const found=buildRouteCandidates(plans,[plane()],{from,to,region:"europe",style:"multi-leg"},now);assert.equal(found.length,0);
});
test("uses distinct total-flight-time bands",()=>{
 const short=buildRouteCandidates([plan(1,"LIRF","LEAL","2026-12-10T09:00:00Z",180)],[plane()],{from,to,region:"all",style:"one-way",length:"short"},now);
 const medium=buildRouteCandidates([plan(2,"LIRF","LEAL","2026-12-10T09:00:00Z",181)],[plane()],{from,to,region:"all",style:"one-way",length:"medium"},now);
 const long=buildRouteCandidates([plan(3,"LIRF","LEAL","2026-12-10T09:00:00Z",301)],[plane()],{from,to,region:"all",style:"one-way",length:"long"},now);
 assert.equal(short.length,1);assert.equal(medium.length,1);assert.equal(long.length,1);
});
test("excludes full and unregistered schedule entries",()=>{
 const plans=[plan(1,"LIRF","LEAL","2026-12-10T09:00:00Z",90,{pilot_count:1,capacity:1}),
  plan(2,"LIRF","LEAL","2026-12-10T09:30:00Z",90,{aircraft_registration:null})];
 assert.equal(buildRouteCandidates(plans,[plane()],{from,to,region:"all",style:"one-way"},now).length,0);
});

test("starts only at the aircraft's verified station",()=>{
 const matching=buildRouteCandidates([plan(1,"LIRF","LEAL","2026-12-10T09:00:00Z")],[plane()],{from,to,region:"all",style:"one-way"},now);
 const mismatched=buildRouteCandidates([plan(1,"LEAL","LIRF","2026-12-10T09:00:00Z")],[plane()],{from,to,region:"all",style:"one-way"},now);
 assert.equal(matching.length,1);assert.equal(mismatched.length,0);
});
test("filters by verified aircraft type and route shape",()=>{
 const plans=[plan(1,"LIRF","LEAL","2026-12-10T09:00:00Z"),plan(2,"LEAL","LIRF","2026-12-10T11:15:00Z")];
 const oneWay=buildRouteCandidates(plans,[plane()],{from,to,region:"all",style:"one-way",aircraftType:"Airbus A320"},now);
 const roundTrip=buildRouteCandidates(plans,[plane()],{from,to,region:"all",style:"round-trip",aircraftType:"Airbus A320"},now);
 const wrongType=buildRouteCandidates(plans,[plane()],{from,to,region:"all",style:"any",aircraftType:"Boeing 737"},now);
 assert.equal(oneWay.length,1);assert.equal(oneWay[0].legs.length,1);
 assert.equal(roundTrip.length,1);assert.equal(roundTrip[0].legs.length,2);
 assert.equal(wrongType.length,0);
});
test("rejects future-dated station verification and plans outside the selected date",()=>{
 const futureStation=plane({verified_at:new Date(now+60000)});
 const futurePlan=plan(1,"LIRF","LEAL","2026-12-11T09:00:00Z");
 const found=buildRouteCandidates([futurePlan],[futureStation],{from,to,region:"all",style:"any"},now);
 assert.equal(found.length,0);
});
test("rejects invalid date windows longer than seven days",()=>{
 assert.throws(()=>buildRouteCandidates([],[],{from,to:"2026-12-20T00:00:00Z"} ,now),/seven days/);
});

test("range controls constrain the exact number of legs and maximum total duration",()=>{
 const plans=[plan(1,"LIRF","LEAL","2026-12-10T09:00:00Z",90),
  plan(2,"LEAL","LIRF","2026-12-10T11:15:00Z",90),
  plan(3,"LIRF","LOWI","2026-12-10T13:30:00Z",90)];
 const twoLegs=buildRouteCandidates(plans,[plane()],{from,to,region:"all",legs:2,maxDurationMinutes:180},now);
 assert.ok(twoLegs.length>0);assert.ok(twoLegs.every(candidate=>candidate.legs.length===2));
 assert.ok(twoLegs.some(candidate=>candidate.legs.map(x=>x.planId).join(",")==="1,2"));
 const durationTooShort=buildRouteCandidates(plans,[plane()],{from,to,region:"all",legs:2,maxDurationMinutes:179},now);
 assert.equal(durationTooShort.length,0);
 const oneLeg=buildRouteCandidates(plans,[plane()],{from,to,region:"all",legs:1,maxDurationMinutes:90},now);
 assert.ok(oneLeg.length>0);assert.ok(oneLeg.every(candidate=>candidate.legs.length===1));
 assert.ok(oneLeg.some(candidate=>candidate.legs[0].planId===1));
});
test("maximum duration slider excludes schedules longer than the selected duration",()=>{
 const candidates=buildRouteCandidates([plan(1,"LIRF","LEAL","2026-12-10T09:00:00Z",90)],[plane()],
  {from,to,region:"all",legs:1,maxDurationMinutes:60},now);
 assert.equal(candidates.length,0);
});

test("explains exactly which live operations data is missing",()=>{
 const empty=explainNoRouteCandidates([],[]);
 assert.equal(empty.ready,false);
 assert.equal(empty.eligibleAircraftCount,0);
 assert.equal(empty.publishedPlansInRange,0);
 assert.match(empty.message,/verify a real aircraft/i);
 assert.match(empty.message,/publish future scheduled legs/i);
 const aircraftOnly=explainNoRouteCandidates([plane()],[]);
 assert.equal(aircraftOnly.ready,false);
 assert.match(aircraftOnly.message,/no future published flight plans/i);
 const plansOnly=explainNoRouteCandidates([],[plan(1,"LIRF","LEAL","2026-12-10T09:00:00Z")]);
 assert.equal(plansOnly.ready,false);
 assert.match(plansOnly.message,/no aircraft has a current operations-verified/i);
 const ready=explainNoRouteCandidates([plane()],[plan(1,"LIRF","LEAL","2026-12-10T09:00:00Z")],now);
 assert.equal(ready.ready,true);
});


function flownRoute(departure,arrival,durationMinutes=75,distanceNm=420,flownCount=3,overrides={}) {
 return {departure,arrival,duration_minutes:durationMinutes,distance_nm:distanceNm,flown_count:flownCount,...overrides};
}
test("automatically generates a route from a real historical airport pair",()=>{
 const found=buildHistoricalRouteCandidates([flownRoute("EHAM","EDDL",48,155,12)],{region:"europe",legs:1,maxDurationMinutes:60});
 assert.equal(found.length,1);
 assert.equal(found[0].routeCode,"EHAM-EDDL");
 assert.equal(found[0].totalDurationMinutes,48);
 assert.equal(found[0].totalDistanceNm,155);
 assert.equal(found[0].historicalFlightCount,12);
});
test("selected aircraft type filters historical route choices to matching aircraft records",()=>{
 const rows=[
  flownRoute("EHAM","EDDL",40,150,7,{aircraft_type:"A320"}),
  flownRoute("EDDL","EHAM",42,150,5,{aircraft_type:"A320"}),
  flownRoute("EHAM","LOWI",55,300,3,{aircraft_type:"B738"})
 ];
 const selected=buildHistoricalRouteCandidates(rows,{region:"europe",legs:1,maxDurationMinutes:60,aircraftType:"A320"});
 assert.deepEqual(selected.map(route=>route.routeCode).sort(),["EDDL-EHAM","EHAM-EDDL"]);
 const noMatchingType=buildHistoricalRouteCandidates(rows,{region:"europe",legs:1,maxDurationMinutes:60,aircraftType:"A319"});
 assert.deepEqual(noMatchingType,[]);
 const allTypes=buildHistoricalRouteCandidates(rows,{region:"europe",legs:1,maxDurationMinutes:60});
 assert.equal(allTypes.length,3);
});

test("falls back to a real historical A320 route when no A320 arrived in the last 72 hours",()=>{
 const rows=[
  flownRoute("EDDL","EHAM",40,145,7,{aircraft_type:"A320"}),
  flownRoute("EDDL","LFPG",55,267,3,{aircraft_type:"A320"}),
  flownRoute("EDDL","LOWI",65,290,2,{aircraft_type:"B738"})
 ];
 const result=buildHistoricalRouteCandidatesWithAircraftPreference(rows,{
  region:"europe",legs:1,maxDurationMinutes:60,aircraftType:"A320",preferRecentAircraft:true
 },[]);
 assert.equal(result.fellBackToHistory,true);
 assert.equal(result.usedRecentAircraft,false);
 assert.ok(result.candidates.length>0);
 assert.ok(result.candidates.every(route=>route.legs.every(leg=>leg.durationMinutes<=60)));
 assert.ok(result.candidates.every(route=>route.legs[0].departure==="EDDL"));
 assert.ok(result.candidates.every(route=>route.legs.every(leg=>rows.some(row=>
  row.aircraft_type==="A320"&&row.departure===leg.departure&&row.arrival===leg.arrival
 ))));
});

test("prefers recent A320 stations when compatible routes exist and falls back when they do not",()=>{
 const rows=[
  flownRoute("EDDL","EHAM",40,145,7,{aircraft_type:"A320"}),
  flownRoute("LIRF","LIPE",55,267,3,{aircraft_type:"A320"})
 ];
 const recent=[{registration:"9H-EAI",aircraftTypeCode:"A320",currentAirport:"LIRF"}];
 const preferred=buildHistoricalRouteCandidatesWithAircraftPreference(rows,{
  region:"europe",legs:1,maxDurationMinutes:60,aircraftType:"A320",preferRecentAircraft:true
 },recent);
 assert.equal(preferred.usedRecentAircraft,true);
 assert.equal(preferred.fellBackToHistory,false);
 assert.deepEqual(preferred.candidates.map(route=>route.routeCode),["LIRF-LIPE"]);

 const fallback=buildHistoricalRouteCandidatesWithAircraftPreference(rows,{
  region:"europe",legs:1,maxDurationMinutes:60,aircraftType:"A320",preferRecentAircraft:true
 },[{registration:"9H-EAI",aircraftTypeCode:"A320",currentAirport:"EGLL"}]);
 assert.equal(fallback.usedRecentAircraft,false);
 assert.equal(fallback.fellBackToHistory,true);
 assert.deepEqual(fallback.candidates.map(route=>route.routeCode).sort(),["EDDL-EHAM","LIRF-LIPE"]);
});

test("automatically chains two or three continuous historical legs",()=>{
 const rows=[
  flownRoute("EHAM","EDDL",45,150,8),
  flownRoute("EDDL","LIRF",110,630,6),
  flownRoute("LIRF","EHAM",125,700,5)
 ];
 const two=buildHistoricalRouteCandidates(rows,{region:"europe",legs:2,maxDurationMinutes:180});
 const three=buildHistoricalRouteCandidates(rows,{region:"europe",legs:3,maxDurationMinutes:300});
 assert.ok(two.some(route=>route.routeCode==="EHAM-EDDL-LIRF"));
 assert.ok(three.some(route=>route.routeCode==="EHAM-EDDL-LIRF-EHAM"));
 assert.ok(three.every(route=>route.legs.length===3));
});
test("historical route generation filters Europe, duration and exact leg count",()=>{
 const rows=[
  flownRoute("EHAM","EDDL",50,150,4),
  flownRoute("KJFK","EGLL",420,3000,2),
  flownRoute("EDDL","LIRF",100,500,3)
 ];
 const europe=buildHistoricalRouteCandidates(rows,{region:"europe",legs:1,maxDurationMinutes:180});
 const worldwide=buildHistoricalRouteCandidates(rows,{region:"all",legs:1,maxDurationMinutes:720});
 const short=buildHistoricalRouteCandidates(rows,{region:"all",legs:1,maxDurationMinutes:60});
 assert.ok(europe.every(route=>route.legs.every(leg=>/^[EL]/.test(leg.departure)&&/^[EL]/.test(leg.arrival))));
 assert.equal(worldwide.length,3);
 assert.equal(short.length,1);
 assert.ok(short[0].legs[0].durationMinutes<=60);
});
test("historical route generation rejects disconnected paths, revisited stops and invalid records",()=>{
 const rows=[
  flownRoute("EHAM","EDDL",40,150,4),
  flownRoute("KJFK","EGLL",420,3000,2),
  flownRoute("EGLL","EHAM",50,200,4),
  flownRoute("EDDL","EHAM",45,150,3),
  flownRoute("BAD!","LOWI",50,200,1),
  flownRoute("LOWI","LIRF",0,200,1)
 ];
 const two=buildHistoricalRouteCandidates(rows,{region:"all",legs:2,maxDurationMinutes:180});
 assert.ok(two.some(route=>route.routeCode==="EHAM-EDDL-EHAM"));
 assert.ok(two.every(route=>route.routeCode.split("-").length===3));
 assert.ok(!two.some(route=>route.routeCode==="EHAM-EDDL-EGLL"));
});
test("historical route generation tolerates missing distance without inventing it",()=>{
 const found=buildHistoricalRouteCandidates([flownRoute("EHAM","EDDL",50,0,1)],{region:"all",legs:1,maxDurationMinutes:60});
 assert.equal(found.length,1);
 assert.equal(found[0].distanceAvailable,false);
 assert.equal(found[0].totalDistanceNm,0);
});

test("optional aircraft-origin filter keeps only airports with eligible start aircraft",()=>{
 const rows=[
  flownRoute("EHAM","EDDL",45,150,8),
  flownRoute("EDDL","LIRF",110,630,6),
  flownRoute("LIRF","EHAM",125,700,5),
  flownRoute("KJFK","EGLL",420,3000,2)
 ];
 const filtered=buildHistoricalRouteCandidates(rows,{region:"all",legs:1,maxDurationMinutes:720,startAirports:["EHAM","LIRF"]});
 assert.ok(filtered.length>0);
 assert.ok(filtered.every(route=>["EHAM","LIRF"].includes(route.legs[0].departure)));
 assert.ok(!filtered.some(route=>route.legs[0].departure==="EDDL"||route.legs[0].departure==="KJFK"));
});

test("optional aircraft-origin filter returns no candidates when no airport has an available aircraft",()=>{
 const rows=[flownRoute("EHAM","EDDL",45,150,8),flownRoute("EDDL","LIRF",110,630,6)];
 const found=buildHistoricalRouteCandidates(rows,{region:"all",legs:1,maxDurationMinutes:180,startAirports:[]});
 assert.deepEqual(found,[]);
});

test("optional aircraft-origin filter normalizes valid ICAO airport codes and ignores malformed codes",()=>{
 const rows=[flownRoute("EHAM","EDDL",45,150,8),flownRoute("KJFK","EGLL",420,3000,2)];
 const found=buildHistoricalRouteCandidates(rows,{region:"all",legs:1,maxDurationMinutes:720,startAirports:[" eham ","BAD!"]});
 assert.deepEqual(found.map(route=>route.routeCode),["EHAM-EDDL"]);
});





test("Route Centre aircraft choices match the published Echo Air Group fleet",()=>{
 const {EAG_FLEET_AIRCRAFT}=require("../route-centre");
 assert.deepEqual(EAG_FLEET_AIRCRAFT.map(item=>item.icaoType),[
  "A21N","A320","A319","B737","B738","B38M","B788","A20N","B77W","A388","B772","B77L","A359"
 ]);
 assert.equal(EAG_FLEET_AIRCRAFT.length,13);
 assert.equal(EAG_FLEET_AIRCRAFT.some(item=>item.icaoType==="E190"||item.icaoType==="B757"),false);
});
test("Route Centre accepts every valid observed NewSky aircraft type code",()=>{
 const {getFleetAircraftType,buildAircraftTypeChoices}=require("../route-centre");
 assert.equal(getFleetAircraftType("A320").name,"Airbus A320");
 assert.equal(getFleetAircraftType("B77L").name,"Boeing 777-200LR");
 assert.equal(getFleetAircraftType("A339").name,"Airbus A330-900neo");
 assert.equal(getFleetAircraftType("CRJ7").name,"Bombardier CRJ-700");
 assert.equal(getFleetAircraftType("E190").name,"Embraer E190");
 assert.equal(getFleetAircraftType("SF34").name,"Saab 340B");
 assert.equal(getFleetAircraftType("A320X"),null);
 const choices=buildAircraftTypeChoices(["A339","CRJ7","E190","SF34"]);
 for(const code of ["A339","CRJ7","E190","SF34","A320"]) {
  assert.ok(choices.some(item=>item.icaoType===code),"Missing type choice: "+code);
 }
});

test("available aircraft positions accept all observed type codes but still require a fresh Operations verification",()=>{
 const positions=[
  {registration:"9H-EAI",aircraft_type:"A320",current_icao:"EHAM",status:"available",verified_at:new Date(now-60000),location_source:"operations_verified"},
  {registration:"9H-EAJ",aircraft_type:"A320",current_icao:"EDDL",status:"available",verified_at:new Date(now-25*60*60*1000),location_source:"operations_verified"},
  {registration:"9H-EAK",aircraft_type:"E190",current_icao:"EHAM",status:"available",verified_at:new Date(now-60000),location_source:"operations_verified"},
  {registration:"9H-EAL",aircraft_type:"B738",current_icao:"EHAM",status:"maintenance",verified_at:new Date(now-60000),location_source:"operations_verified"},
  {registration:"bad value",aircraft_type:"A320",current_icao:"EHAM",status:"available",verified_at:new Date(now-60000),location_source:"operations_verified"}
 ];
 const found=buildVerifiedAircraftPositions(positions,{},now);
 assert.deepEqual(found.map(item=>item.registration),["9H-EAI","9H-EAK"]);
 assert.equal(found[0].aircraftType,"Airbus A320");
 assert.equal(found[1].aircraftType,"Embraer E190");
 assert.equal(found[0].aircraftTypeCode,"A320");
 assert.equal(found[0].currentAirport,"EHAM");
 assert.equal(buildVerifiedAircraftPositions(positions,{aircraftType:"B738"},now).length,0);
 assert.deepEqual(buildVerifiedAircraftPositions(positions,{aircraftType:"E190"},now).map(item=>item.registration),["9H-EAK"]);
});


function automaticPosition(overrides={}) {
 return {
  registration:"9H-EAI",
  aircraft_type:"A320",
  arrival_airport:"LIRF",
  arrival_at:new Date(now-2*60*60*1000),
  ...overrides
 };
}
test("automatically matches aircraft from recent completed NewSky arrivals",()=>{
 const found=buildAutomaticAircraftPositions([
  automaticPosition(),
  automaticPosition({registration:"9H-EAJ",arrival_airport:"EHAM",arrival_at:new Date(now-71*60*60*1000)}),
  automaticPosition({registration:"9H-EAK",aircraft_type:"E190"}),
  automaticPosition({registration:"invalid registration"}),
  automaticPosition({registration:"9H-EAL",arrival_at:new Date(now+60000)}),
  automaticPosition({registration:"9H-EAM",arrival_at:new Date(now-73*60*60*1000)})
 ],{},now);
 assert.deepEqual(found.map(item=>item.registration),["9H-EAI","9H-EAJ","9H-EAK"]);
 assert.equal(found[0].aircraftType,"Airbus A320");
 assert.equal(found[2].aircraftType,"Embraer E190");
 assert.equal(found[0].aircraftTypeCode,"A320");
 assert.equal(found[0].currentAirport,"LIRF");
 assert.equal(found[0].locationSource,"newsky_completed_flight");
 assert.equal(found[0].lastFlightArrivalAt,new Date(now-2*60*60*1000).toISOString());
});
test("automatic NewSky positions expire after 72 hours and reject malformed airports",()=>{
 const found=buildAutomaticAircraftPositions([
  automaticPosition({registration:"9H-OLD",arrival_at:new Date(now-72*60*60*1000-1)}),
  automaticPosition({registration:"9H-BAD",arrival_airport:"BAD!"}),
  automaticPosition({registration:"9H-FUT",arrival_at:new Date(now+1)})
 ],{},now);
 assert.deepEqual(found,[]);
});
test("automatic NewSky aircraft matching respects any selected observed aircraft type",()=>{
 const rows=[
  automaticPosition({registration:"9H-A320",aircraft_type:"A320"}),
  automaticPosition({registration:"9H-A319",aircraft_type:"A319"})
 ];
 assert.deepEqual(buildAutomaticAircraftPositions(rows,{aircraftType:"A319"},now).map(item=>item.registration),["9H-A319"]);
 assert.deepEqual(buildAutomaticAircraftPositions(rows,{aircraftType:"E190"},now),[]);
});


test("full aircraft register retains old positions and gives newer Operations verification priority",()=>{
 const fleet=buildAircraftFleet([
  {registration:"9H-OLD",aircraft_type:"A320",arrival_airport:"EDDL",arrival_at:new Date(now-200*24*60*60*1000),total_flights:14},
  {registration:"9H-OPS",aircraft_type:"A320",arrival_airport:"EHAM",arrival_at:new Date(now-4*24*60*60*1000),
   ops_aircraft_type:"A320",current_icao:"EDDL",ops_status:"available",verified_at:new Date(now-2*60*60*1000),location_source:"operations_verified"},
  {registration:"9H-MX",aircraft_type:"A320",arrival_airport:"LIRF",arrival_at:new Date(now-3*60*60*1000),ops_status:"maintenance"},
  {registration:"9H-RES",aircraft_type:"B738",arrival_airport:"EHAM",arrival_at:new Date(now-60*60*1000),active_assignment:true},
  {registration:"9H-NOLOC",aircraft_type:"A320",arrival_airport:null,arrival_at:null,total_flights:2}
 ],now);
 assert.equal(fleet.length,5);
 const old=fleet.find(item=>item.registration==="9H-OLD");
 assert.equal(old.currentAirport,"EDDL");
 assert.equal(old.routeEligible,true);
 assert.equal(old.positionFreshness,"very-stale");
 assert.equal(fleet.find(item=>item.registration==="9H-OPS").currentAirport,"EDDL");
 assert.equal(fleet.find(item=>item.registration==="9H-OPS").positionSource,"operations_verified");
 assert.equal(fleet.find(item=>item.registration==="9H-MX").routeEligible,false);
 assert.equal(fleet.find(item=>item.registration==="9H-RES").status,"reserved");
 assert.equal(fleet.find(item=>item.registration==="9H-RES").routeEligible,false);
 assert.equal(fleet.find(item=>item.registration==="9H-NOLOC").currentAirport,null);
});

test("aircraft-based route generation only starts at stations of the same aircraft type",()=>{
 const routeRows=[
  flownRoute("EDDL","EHAM",40,145,7,{aircraft_type:"A320"}),
  flownRoute("LIRF","LIPE",50,210,4,{aircraft_type:"A320"}),
  flownRoute("LIRF","LOWI",45,230,6,{aircraft_type:"B738"})
 ];
 const fleet=buildAircraftFleet([
  {registration:"9H-OLD",aircraft_type:"A320",arrival_airport:"EDDL",arrival_at:new Date(now-200*24*60*60*1000)},
  {registration:"9H-MX",aircraft_type:"A320",arrival_airport:"LIRF",arrival_at:new Date(now-60*60*1000),ops_status:"maintenance"},
  {registration:"9H-738",aircraft_type:"B738",arrival_airport:"LIRF",arrival_at:new Date(now-2*60*60*1000)}
 ],now);
 const all=buildAircraftBasedRouteCandidates(routeRows,fleet,{region:"all",legs:1,maxDurationMinutes:60});
 assert.deepEqual(all.map(route=>route.routeCode).sort(),["EDDL-EHAM","LIRF-LOWI"]);
 assert.ok(all.every(route=>route.assignedAircraft.aircraftTypeCode===route.aircraftTypeCode));
 const a320=buildAircraftBasedRouteCandidates(routeRows,fleet,{region:"all",legs:1,maxDurationMinutes:60,aircraftType:"A320"});
 assert.deepEqual(a320.map(route=>route.routeCode),["EDDL-EHAM"]);
 assert.equal(a320[0].assignedAircraft.registration,"9H-OLD");
});

test("aircraft-based route generation does not invent routes for airports without a matching aircraft",()=>{
 const routes=[flownRoute("EHAM","EDDL",45,150,8,{aircraft_type:"A320"})];
 const fleet=buildAircraftFleet([
  {registration:"9H-EAI",aircraft_type:"A320",arrival_airport:"LIRF",arrival_at:new Date(now-60*60*1000)}
 ],now);
 const found=buildAircraftBasedRouteCandidates(routes,fleet,{region:"all",legs:1,maxDurationMinutes:60});
 assert.deepEqual(found,[]);
});

