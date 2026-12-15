"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {buildRouteCandidates,buildHistoricalRouteCandidates,explainNoRouteCandidates,isEuropeAirport,normalizeRegistration,positionIsFresh}=require("../route-centre");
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



test("normalizes NewSky active flights to their next departure airports",()=>{
 const {normalizeNewSkyLiveFlights}=require("../route-centre");
 const result=normalizeNewSkyLiveFlights({results:[
  {airline:{icao:"ECV"},dep:{icao:"EHAM"},arr:{icao:"EDDF"},aircraft:{registration:"9H-EAI",airframe:{icao:"A320"}}},
  {airline:{icao:"ECV"},dep:{icao:"EDDF"},arr:{icao:"LEBL"},aircraft:{registration:"9H-EAG",airframe:{icao:"B738"}}},
  {airline:{icao:"OTHER"},dep:{icao:"EHAM"},arr:{icao:"EGLL"},aircraft:{airframe:{icao:"A320"}}},
  {airline:{icao:"ECV"},dep:{icao:"EHAM"},arr:{icao:"BAD"},aircraft:{airframe:{icao:"A320"}}}
 ]});
 assert.equal(result.flights.length,2);
 assert.deepEqual(result.originAirports,["EDDF","LEBL"]);
 assert.equal(result.flights[0].registration,"9H-EAI");
});
test("filters NewSky active flights by aircraft type aliases",()=>{
 const {normalizeNewSkyLiveFlights,normalizeAircraftTypeCode}=require("../route-centre");
 const payload={results:[
  {airline:{icao:"ECV"},dep:{icao:"EHAM"},arr:{icao:"EDDF"},aircraft:{airframe:{icao:"A320"}}},
  {airline:{icao:"ECV"},dep:{icao:"EDDF"},arr:{icao:"LEBL"},aircraft:{airframe:{icao:"B738"}}}
 ]};
 const result=normalizeNewSkyLiveFlights(payload,"Airbus A320");
 assert.deepEqual(result.originAirports,["EDDF"]);
 assert.equal(normalizeAircraftTypeCode("Boeing 737-800"),"B738");
 assert.equal(normalizeAircraftTypeCode("Boeing 737 MAX 8"),"B38M");
});
