(() => {
"use strict";
const API=(window.ECHO_API_URL||"https://echo-air-group-api.onrender.com/api").replace(/\/$/,"");
const $=id=>document.getElementById(id);
let previousRoute="";
const node=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined&&text!==null)e.textContent=String(text);return e;};
const duration=minutes=>{
 const value=Math.max(0,Math.round(Number(minutes)||0));
 const hours=Math.floor(value/60),mins=value%60;
 return hours?hours+"h"+(mins?" "+mins+"m":""):mins+" min";
};
const number=value=>Number(value||0).toLocaleString("en-GB");
async function api(path,options={}){
 const headers={Accept:"application/json",...(options.headers||{})};
 if(options.body!==undefined)headers["Content-Type"]="application/json";
 const response=await fetch(API+path,{...options,headers,cache:"no-store"});
 const raw=await response.text();let data={};
 try{data=raw?JSON.parse(raw):{};}catch{data={error:raw||"Unexpected server response."};}
 if(!response.ok)throw new Error(data.error||"Request failed ("+response.status+").");
 return data;
}
function feedback(message,error=false){
 const el=$("rcResultMessage");el.textContent=message||"";el.classList.toggle("error",Boolean(error));
}
function updateSliderLabels(){
 const region=Number($("rcRegion").value)===0?"Europe":"Worldwide";
 const hours=Number($("rcDuration").value);
 const durationLabel="Up to "+hours+" h";
 const legs=Number($("rcLegs").value);
 const legsLabel=legs+" "+(legs===1?"leg":"legs");
 $("rcRegionValue").textContent=region;
 $("rcDurationValue").textContent=durationLabel;
 $("rcLegsValue").textContent=legsLabel;
 $("rcRegion").setAttribute("aria-valuetext",region);
 $("rcDuration").setAttribute("aria-valuetext",durationLabel);
 $("rcLegs").setAttribute("aria-valuetext",legsLabel);
}
function renderSource(data){
 $("rcConnectionStatus").textContent=Number(data.routePairCount||0)>0?"Route database ready":"Waiting for imported flight history";
 $("rcAircraftCount").textContent=number(data.routePairCount);
 $("rcScheduleCount").textContent=number(data.importedFlights);
 $("rcAirportCount").textContent=number(data.airportCount);
 const last=data.sync&&data.sync.last_completed_at?new Date(data.sync.last_completed_at):null;
 const lastText=last&&!Number.isNaN(last.getTime())?last.toLocaleString("en-GB",{dateStyle:"medium",timeStyle:"short"}):"not reported";
 const syncText=data.newSkySyncConfigured?"Automatic NewSky import is enabled.":"Showing the latest imported NewSky records.";
 $("rcSyncStatus").textContent="Last NewSky sync: "+lastText+". "+syncText;
 $("rcReadinessPanel").dataset.state=Number(data.routePairCount||0)>0?"ready":"blocked";
 $("rcReadinessBadge").textContent=Number(data.routePairCount||0)>0?"LIVE ROUTE DATA":"NO ROUTE DATA";
 $("rcReadinessTitle").textContent=Number(data.routePairCount||0)>0?"Real routes are ready to generate.":"No imported routes are available yet.";
 $("rcReadinessDetail").textContent=Number(data.routePairCount||0)>0
  ?"Every suggestion is assembled from airport pairs found in completed Echo Air Group NewSky flights. No operations setup is required."
  :"The NewSky flight history currently contains no valid airport pairs. Check the automatic flight import connection.";
 $("rcReadinessRoutes").textContent=number(data.routePairCount);
 $("rcReadinessFlights").textContent=number(data.importedFlights);
 $("rcReadinessAirports").textContent=number(data.airportCount);
}
function emptyResult(title,message,badge="NO MATCH"){
 $("rcResultTitle").textContent=title;
 $("rcResultBadge").textContent=badge;
 $("rcResultBadge").className="rc-result-badge warning";
 const root=$("rcResultContent");root.replaceChildren();
 const empty=node("div","rc-empty-result");
 empty.append(node("div","rc-compass-mark","✳"),node("strong","",title),node("p","",message));
 root.appendChild(empty);
}
function renderRoute(route,candidateCount){
 previousRoute=route.routeCode||route.legs.map(leg=>leg.departure).concat(route.legs.at(-1).arrival).join("-");
 $("rcResultTitle").textContent="Your route is ready.";
 $("rcResultBadge").textContent="ROUTE GENERATED";
 $("rcResultBadge").className="rc-result-badge ready";
 const root=$("rcResultContent");root.replaceChildren();
 const top=node("div","rc-assignment-top");
 top.append(node("span","rc-assignment-registration",route.legs.length+" "+(route.legs.length===1?"LEG":"LEGS")),
  node("span","rc-assignment-registration",number(candidateCount)+" possible combinations"));
 const title=node("div","rc-assignment-title",route.legs.map(leg=>leg.departure).concat(route.legs.at(-1).arrival).join("  →  "));
 const subtitle=node("div","rc-assignment-subtitle","Built from routes previously flown by Echo Air Group pilots · Historical averages");
 const legs=node("div","rc-route-legs");
 route.legs.forEach((leg,index)=>{
  const card=node("article","rc-leg-card");
  card.append(node("div","rc-leg-number","ROUTE LEG 0"+(index+1)),
   node("div","rc-leg-route",leg.departure+"  →  "+leg.arrival),
   node("div","rc-leg-meta","Average flight time · "+duration(leg.durationMinutes)),
   node("div","rc-leg-meta",(leg.distanceNm>0?number(leg.distanceNm)+" nm":"Distance unavailable")+" · "+number(leg.flownCount)+" flown record(s)"));
  legs.appendChild(card);
 });
 const details=node("div","rc-assignment-details");
 details.appendChild(node("span","rc-detail-chip",duration(route.totalDurationMinutes)+" estimated flight time"));
 if(route.distanceAvailable&&route.totalDistanceNm>0)details.appendChild(node("span","rc-detail-chip",number(route.totalDistanceNm)+" nm total distance"));
 details.appendChild(node("span","rc-detail-chip",number(route.historicalFlightCount)+" historical flight record(s) across these legs"));
 root.append(top,title,subtitle,legs,details);
}
async function generate(event,initial=false){
 if(event)event.preventDefault();
 const button=$("rcGenerateButton");
 if(button.disabled)return;
 button.disabled=true;
 button.querySelector("span").textContent=initial?"Finding a route…":"Generating another route…";
 $("rcResultBadge").textContent="SEARCHING";
 $("rcResultBadge").className="rc-result-badge";
 feedback("");
 try{
  const requestBody={
   region:Number($("rcRegion").value)===0?"europe":"all",
   maxDurationMinutes:Math.round(Number($("rcDuration").value)*60),
   legs:Number($("rcLegs").value),
   excludeRoute:previousRoute
  };
  const data=await api("/operations/route-centre/generate",{method:"POST",body:JSON.stringify(requestBody)});
  if(!data.route){
   emptyResult("No matching route found.",data.message||"Try adjusting the route filters.");
   feedback(data.message||"No matching historical route found.");
   return;
  }
  renderRoute(data.route,data.candidateCount);
  feedback("Generated automatically from "+number(data.routePairCount)+" historical airport pairs. This is a route suggestion, not a flight plan.");
 }catch(error){
  emptyResult("The route generator could not complete.",error.message,"ERROR");
  feedback(error.message,true);
 }finally{
  button.disabled=false;
  button.querySelector("span").textContent="Generate another route";
 }
}
async function init(){
 updateSliderLabels();
 ["rcRegion","rcDuration","rcLegs"].forEach(id=>$(id).addEventListener("input",updateSliderLabels));
 $("rcGeneratorForm").addEventListener("submit",generate);
 try{
  const summary=await api("/operations/route-centre");
  renderSource(summary);
  await generate(null,true);
 }catch(error){
  $("rcConnectionStatus").textContent="Route data unavailable";
  $("rcSyncStatus").textContent=error.message;
  emptyResult("Unable to load route data.",error.message,"OFFLINE");
  feedback(error.message,true);
 }
}
init();
})();