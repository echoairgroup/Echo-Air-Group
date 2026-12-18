(() => {
"use strict";
const API=(window.ECHO_API_URL||"https://echo-air-group-api.onrender.com/api").replace(/\/$/,""),token=localStorage.getItem("echo_token"),pilotParam=new URLSearchParams(location.search).get("pilot"),publicView=Boolean(pilotParam);
const $=id=>document.getElementById(id),el=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=String(text);return n;};
const fmt=n=>Number(n||0).toLocaleString("en-GB"),one=n=>Number(n||0).toLocaleString("en-GB",{maximumFractionDigits:1}),date=v=>{if(!v)return"Not recorded";const d=new Date(v);return Number.isNaN(d.getTime())?"Not recorded":d.toLocaleDateString("en-GB",{day:"numeric",month:"short",year:"numeric"});};
const dur=v=>{const n=Math.max(0,Math.round(Number(v)||0)),h=Math.floor(n/60),m=n%60;return h?h+"h "+m+"m":m+" min";};
let flights=[],offset=0,hasMore=false,loading=false,pilot={},stats={},airportStats=[],routeStats=[],aircraftStats=[],monthStats=[],coordinateCache={};
async function api(path,auth){const headers={Accept:"application/json"};if(auth)headers.Authorization="Bearer "+token;const r=await fetch(API+path,{headers,cache:"no-store"}),d=await r.json().catch(()=>({}));if(!r.ok)throw new Error(d.error||"Request failed ("+r.status+").");return d;}
function showState(title,body){const box=el("section","px-state");box.append(el("h3","",title),el("p","",body));const a=el("a","px-button primary","Open Pilot Dashboard");a.href="ranking.html";box.append(a);$("passportRoot").replaceChildren(box);}
function statCard(label,value,detail){const card=el("div","px-passport-stat");card.append(el("span","",label),el("strong","",value));if(detail)card.append(el("small","px-stat-detail",detail));return card;}
function header(data){
 $("passportTitle").textContent=(pilot.displayName||pilot.username||"Pilot")+"'s Flight Passport";
 $("passportSubtitle").textContent=publicView?"Public view · completed flights imported from NewSky":"Your completed flights, mapped from your imported NewSky history.";
 const s=data.stats||{};stats=s;
 const metrics=$("passportMetrics");metrics.replaceChildren();
 [
  ["Flights",fmt(s.flights),"All mapped completed flights"],
  ["Flight hours",one(s.flightHours)+" h","Recorded airtime"],
  ["Distance",fmt(s.distanceNm)+" NM",fmt(s.distanceKm)+" km"],
  ["Airports",fmt(s.airports),"Unique departure and arrival airports"],
  ["Routes",fmt(s.routes),"Unique airport pairs"],
  ["Aircraft types",fmt(s.aircraftTypes),"Different aircraft models"],
  ["Registrations",fmt(s.registrations),"Different aircraft registrations"],
  ["Active days",fmt(s.activeDays),"Days with at least one recorded flight"]
 ].forEach(v=>metrics.append(statCard(v[0],v[1],v[2])));
 const privacy=$("passportPrivacy");privacy.hidden=publicView;
 if(!publicView){$("passportPublicToggle").checked=Boolean(data.isPublic);$("passportPrivacyStatus").textContent=data.isPublic?"Anyone with your username can view this read-only passport.":"Only you can view this passport. Turn on public visibility to share it.";const link=$("passportShareLink");link.hidden=!data.isPublic;link.href=location.origin+location.pathname+"?pilot="+encodeURIComponent(pilot.username||"");}
 $("passportTotal").textContent=fmt(data.count)+" completed flights in full history";
 renderAnalytics();
}
function renderAnalytics(){
 const detail=$("passportDetailMetrics");if(!detail)return;detail.replaceChildren();
 const longest=stats.longestFlight||null;
 const countryCount=Object.keys(coordinateCache).length?new Set(Object.values(coordinateCache).map(a=>String(a.country||"").trim()).filter(Boolean)).size:null;
 const detailCards=[
  ["Average flight",dur(stats.averageDurationMinutes),"Average recorded duration per flight"],
  ["Average distance",fmt(stats.averageDistanceNm)+" NM",one(Number(stats.averageDistanceNm||0)*1.852)+" km average"],
  ["Longest flight",longest?(longest.departure+" → "+longest.arrival):fmt(stats.longestDistanceNm)+" NM",longest?fmt(longest.distanceNm)+" NM · "+dur(longest.durationMinutes):"Longest recorded distance"],
  ["Longest duration",dur(stats.longestDurationMinutes),"Longest recorded single flight"],
  ["Countries",countryCount===null?"—":fmt(countryCount),"Based on matched airport records"],
  ["Average rating",Number(stats.averageRating)>0?one(stats.averageRating):"—","Only where a rating was recorded"],
  ["Active months",fmt(stats.activeMonths),"Calendar months with flights"],
  ["First recorded flight",date(stats.firstFlight),"Earliest date in this flight history"],
  ["Latest recorded flight",date(stats.lastFlight),"Most recent date in this flight history"]
 ];
 detailCards.forEach(v=>detail.append(statCard(v[0],v[1],v[2])));
 renderBars($("passportAirportList"),airportStats.slice(0,12),a=>a.code+" · "+(coordinateCache[a.code]?.name||a.code),a=>a.movements,"movements");
 renderBars($("passportRouteList"),routeStats.slice(0,10),r=>r.departure+" → "+r.arrival,r=>r.flights,"flights");
 renderBars($("passportAircraftList"),aircraftStats.slice(0,10),a=>a.name,a=>a.flights,"flights");
 const latestMonths=monthStats.slice(-12);
 renderBars($("passportActivityList"),latestMonths,m=>{const d=new Date(m.month+"-01T00:00:00Z");return Number.isNaN(d.getTime())?m.month:d.toLocaleDateString("en-GB",{month:"short",year:"2-digit",timeZone:"UTC"});},m=>m.flights,"flights");
}
function renderBars(container,items,label,value,unit){
 if(!container)return;container.replaceChildren();
 if(!items.length){container.append(el("p","px-empty","No recorded breakdown data yet."));return;}
 const max=Math.max(1,...items.map(value));
 items.forEach(item=>{
  const row=el("div","px-bar-row"),top=el("div","px-bar-top");
  top.append(el("strong","",label(item)),el("span","",fmt(value(item))+" "+unit));
  const track=el("div","px-bar-track"),fill=el("span","px-bar-fill");fill.style.width=Math.max(2,Math.round(value(item)/max*100))+"%";track.append(fill);row.append(top,track);container.append(row);
 });
}
function renderAirports(){
 const list=$("passportAirportList");
 if(!list)return;
 list.querySelectorAll("[data-airport]").forEach(node=>{const code=node.getAttribute("data-airport"),name=coordinateCache[code]?.name;if(name){const label=node.querySelector(".px-bar-top strong");if(label)label.textContent=code+" · "+name;}});
}
function renderList(){
 const list=$("passportFlights");list.replaceChildren();
 if(!flights.length)list.append(el("div","px-state","No completed NewSky flights with valid airport codes were found."));
 flights.slice(0,45).forEach(f=>{const row=el("article","px-history-item"),pair=el("div","px-history-pair");pair.append(el("strong","",f.departure),el("span","","→"),el("strong","",f.arrival));const meta=[date(f.date),f.registration||f.aircraftType||f.aircraft,f.durationMinutes!=null?dur(f.durationMinutes):null,f.distanceNm?fmt(f.distanceNm)+" NM":null].filter(Boolean).join(" · ");row.append(pair,el("div","px-history-meta",meta));list.append(row);});
 $("passportMessage").textContent=flights.length?"Showing the latest "+fmt(flights.length)+" of "+fmt(stats.flights||flights.length)+" imported flights.":"";
 $("passportLoadMore").hidden=!hasMore;
}
async function drawMap(){
 const mapNode=$("flightPassportMap"),status=$("passportMapStatus"),renderer=window.EAGFlownRouteMap;
 if(!mapNode)return;
 if(!renderer||typeof renderer.render!=="function"){
  status.textContent="The shared Routes map could not be loaded. Reload the page to try again.";
  mapNode.replaceChildren(el("div","route-map-loading","The map renderer is unavailable."));
  return;
 }
 const codes=airportStats.map(a=>a.code).filter(c=>/^[A-Z0-9]{4}$/.test(c));
 if(!routeStats.length||!codes.length){
  status.textContent="No airport routes are available in this pilot's completed flight history.";
  mapNode.replaceChildren(el("div","route-map-loading","No completed routes with valid airport codes were found."));
  return;
 }
 try{
  // Pass one record per unique route. Frequency is carried as metadata instead
  // of expanding each route into thousands of duplicate route objects.
  const routeRecords=routeStats.map(route=>({
   departure:route.departure,
   arrival:route.arrival,
   flights:Number(route.flights)||1
  }));
  const result=await renderer.render(mapNode,routeRecords);
  coordinateCache=await renderer.loadAirports(codes);
  const mappedRoutes=Number(result.mappedRoutes||0),totalRoutes=Number(result.totalRoutes||routeStats.length);
  const mappedAirports=Number(result.mappedAirports||0);
  status.textContent=mappedRoutes+" of "+totalRoutes+" flown routes mapped · "+
   mappedAirports+" of "+codes.length+" airports located";
  if(result.unmappedRoutes){
   status.textContent+=" · "+result.unmappedRoutes+" route(s) have at least one airport without coordinates";
  }
  if(result.missingAirports&&result.missingAirports.length){
   status.textContent+=" · Missing airport codes: "+result.missingAirports.slice(0,20).join(", ");
   if(result.missingAirports.length>20)status.textContent+=" and "+(result.missingAirports.length-20)+" more";
  }
  renderAnalytics();
  renderAirportDirectory(coordinateCache);
 }catch(e){
  status.textContent="The Routes map could not be displayed: "+(e.message||"map error");
  mapNode.replaceChildren(el("div","route-map-loading","Flight records loaded, but the shared Routes map could not be loaded: "+(e.message||"map error")));
  renderAirportDirectory({});
 }
}
function renderAirportDirectory(points){
 const container=$("passportAirportDirectory");if(!container)return;container.replaceChildren();
 const sorted=airportStats.slice().sort((a,b)=>b.movements-a.movements||a.code.localeCompare(b.code));
 if(!sorted.length){container.append(el("p","px-empty","Airport visits will appear here when flight records are available."));return;}
 sorted.forEach(item=>{
  const airport=coordinateCache[item.code]||{},row=el("button","px-airport-row"),main=el("span","px-airport-main"),details=el("span","px-airport-details");
  main.append(el("strong","",item.code),el("span","",airport.name||"Airport name unavailable"));
  details.append(el("span","",[airport.municipality,airport.country].filter(Boolean).join(", ")||"Location not available"),el("span","",fmt(item.departures)+" departures · "+fmt(item.arrivals)+" arrivals"));
  row.type="button";row.append(main,details);row.disabled=!points[item.code];row.addEventListener("click",()=>{if(window.EAGFlownRouteMap)window.EAGFlownRouteMap.focus(item.code);});
  container.append(row);
 });
}
async function loadPage(next){
 if(loading)return;loading=true;const button=$("passportLoadMore");if(button){button.disabled=true;button.textContent="Loading…";}
 try{
  const limit=500,skip=next?offset:0,path=publicView?"/pilots/"+encodeURIComponent(pilotParam)+"/passport?limit="+limit+"&offset="+skip:"/pilot/passport?limit="+limit+"&offset="+skip;
  const data=await api(path,!publicView);if(!next){flights=[];pilot=data.pilot||{};airportStats=Array.isArray(data.airports)?data.airports:[];routeStats=Array.isArray(data.routes)?data.routes:[];aircraftStats=Array.isArray(data.aircraft)?data.aircraft:[];monthStats=Array.isArray(data.months)?data.months:[];stats=data.stats||{};header(data);}
  flights=flights.concat(Array.isArray(data.flights)?data.flights:[]);offset=skip+(Array.isArray(data.flights)?data.flights.length:0);hasMore=Boolean(data.hasMore);
  renderList();if(!next)await drawMap();
 }catch(e){if(!next)showState("Flight Passport unavailable",e.message||"Flight history could not be loaded.");else $("passportMessage").textContent=e.message||"Unable to load older flights.";}
 finally{loading=false;if(button){button.disabled=false;button.hidden=!hasMore;button.textContent=hasMore?"Load older flights":"All imported flights loaded";}}
}
async function visibility(){
 const input=$("passportPublicToggle"),status=$("passportPrivacyStatus");input.disabled=true;
 try{const r=await fetch(API+"/pilot/passport/visibility",{method:"PATCH",headers:{Accept:"application/json","Content-Type":"application/json",Authorization:"Bearer "+token},body:JSON.stringify({isPublic:input.checked}),cache:"no-store"}),d=await r.json().catch(()=>({}));if(!r.ok)throw new Error(d.error||"Unable to update privacy.");$("passportShareLink").hidden=!d.isPublic;$("passportShareLink").href=location.origin+location.pathname+"?pilot="+encodeURIComponent(pilot.username||"");status.textContent=d.isPublic?"Your Flight Passport is public. Share the link below.":"Your Flight Passport is private again.";}
 catch(e){input.checked=!input.checked;status.textContent=e.message||"Unable to update privacy.";}finally{input.disabled=false;}
}
async function init(){
 if(!publicView&&!token){showState("Sign in to view your Flight Passport","Your personal route history is private and is available after signing in to your pilot account.");return;}
 $("passportLoadMore").addEventListener("click",()=>loadPage(true));if(!publicView)$("passportPublicToggle").addEventListener("change",visibility);await loadPage(false);
}
init();
})();