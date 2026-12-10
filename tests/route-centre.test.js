"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {buildRouteCandidates,isEuropeAirport,normalizeRegistration,positionIsFresh}=require("../route-centre");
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
