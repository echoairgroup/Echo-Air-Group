(() => {
"use strict";
const API=(window.ECHO_API_URL||"https://echo-air-group-api.onrender.com/api").replace(/\/$/,""),token=localStorage.getItem("echo_token"),pilotParam=new URLSearchParams(location.search).get("pilot"),publicView=Boolean(pilotParam);
const $=id=>document.getElementById(id),el=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=String(text);return n;};
const fmt=n=>Number(n||0).toLocaleString("en-GB"),date=v=>{if(!v)return"Date not recorded";const d=new Date(v);return Number.isNaN(d.getTime())?"Date not recorded":d.toLocaleString("en-GB",{dateStyle:"medium",timeStyle:"short"});};
const dur=v=>{const n=Math.max(0,Math.round(Number(v)||0)),h=Math.floor(n/60),m=n%60;return h?h+"h "+m+"m":m+" min";};
let flights=[],offset=0,hasMore=false,loading=false,pilot={},map=null,lines=null,markers=null;
async function api(path,auth){const headers={Accept:"application/json"};if(auth)headers.Authorization="Bearer "+token;const r=await fetch(API+path,{headers,cache:"no-store"}),d=await r.json().catch(()=>({}));if(!r.ok)throw new Error(d.error||"Request failed ("+r.status+").");return d;}
function showState(title,body){const box=el("section","px-state");box.append(el("h3","",title),el("p","",body));const a=el("a","px-button primary","Open Pilot Dashboard");a.href="ranking.html";box.append(a);$("passportRoot").replaceChildren(box);}
async function loadPage(next){
 if(loading)return;loading=true;const button=$("passportLoadMore");if(button){button.disabled=true;button.textContent="Loading…";}
 try{
  const limit=250,skip=next?offset:0,path=publicView?"/pilots/"+encodeURIComponent(pilotParam)+"/passport?limit="+limit+"&offset="+skip:"/pilot/passport?limit="+limit+"&offset="+skip;
  const data=await api(path,!publicView);if(!next){flights=[];pilot=data.pilot||{};}
  flights=flights.concat(Array.isArray(data.flights)?data.flights:[]);offset=skip+(Array.isArray(data.flights)?data.flights.length:0);hasMore=Boolean(data.hasMore);
  if(!next)header(data);renderList();await drawMap();
 }catch(e){if(!next)showState("Flight Passport unavailable",e.message||"Flight history could not be loaded.");else $("passportMessage").textContent=e.message||"Unable to load older flights.";}
 finally{loading=false;if(button){button.disabled=false;button.hidden=!hasMore;button.textContent=hasMore?"Load older flights":"All imported flights loaded";}}
}
function header(data){
 $("passportTitle").textContent=(pilot.displayName||pilot.username||"Pilot")+"’s Flight Passport";
 $("passportSubtitle").textContent=publicView?"Public view · completed flights imported from NewSky":"Your completed flights, mapped from imported NewSky records.";
 const stats=$("passportMetrics");stats.replaceChildren();
 [["Flights",fmt(data.count)],["Loaded",fmt(flights.length)],["Airports",fmt(new Set(flights.flatMap(f=>[f.departure,f.arrival])).size)],["Visibility",publicView?"Public":(data.isPublic?"Public":"Private")]].forEach(v=>{const x=el("div","px-passport-stat");x.append(el("span","",v[0]),el("strong","",v[1]));stats.append(x);});
 const privacy=$("passportPrivacy");privacy.hidden=publicView;
 if(!publicView){$("passportPublicToggle").checked=Boolean(data.isPublic);$("passportPrivacyStatus").textContent=data.isPublic?"Anyone with your username can view this read-only passport.":"Only you can view this passport. Turn on public visibility to share it.";const link=$("passportShareLink");link.hidden=!data.isPublic;link.href=location.origin+location.pathname+"?pilot="+encodeURIComponent(pilot.username||"");}
 $("passportTotal").textContent=fmt(data.count)+" flights in imported history";
}
function renderList(){
 const list=$("passportFlights");list.replaceChildren();
 if(!flights.length)list.append(el("div","px-state","No completed NewSky flights with valid airport codes were found."));
 flights.slice(0,45).forEach(f=>{const row=el("article","px-history-item"),pair=el("div","px-history-pair");pair.append(el("strong","",f.departure),el("span","","→"),el("strong","",f.arrival));const meta=[date(f.date),f.registration||f.aircraftType||f.aircraft,f.durationMinutes!=null?dur(f.durationMinutes):null].filter(Boolean).join(" · ");row.append(pair,el("div","px-history-meta",meta));list.append(row);});
 $("passportMessage").textContent=flights.length?"Showing the latest "+fmt(flights.length)+" imported flights.":"";
 $("passportLoadMore").hidden=!hasMore;
}
async function coordinates(codes){const output={};for(let i=0;i<codes.length;i+=100){const part=codes.slice(i,i+100),d=await api("/platform/airport-coordinates?codes="+encodeURIComponent(part.join(",")),false);Object.assign(output,d.airports||{});}return output;}
async function drawMap(){
 if(!window.L){$("passportMapStatus").textContent="Map library unavailable; the flight list is still available.";return;}
 const mapNode=$("flightPassportMap");if(!map){map=window.L.map(mapNode,{scrollWheelZoom:false,preferCanvas:true}).setView([25,5],2);window.L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png",{minZoom:2,maxZoom:18,attribution:'&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a>'}).addTo(map);window.L.control.scale({position:"bottomleft"}).addTo(map);lines=window.L.layerGroup().addTo(map);markers=window.L.layerGroup().addTo(map);}else{lines.clearLayers();markers.clearLayers();}
 const codes=Array.from(new Set(flights.flatMap(f=>[f.departure,f.arrival]).filter(c=>/^[A-Z0-9]{4}$/.test(c))));if(!codes.length){$("passportMapStatus").textContent="No mappable flights yet.";return;}
 try{const data=await coordinates(codes),points={},bounds=[];codes.forEach(c=>{const a=data[c];if(a&&Number.isFinite(Number(a.latitude))&&Number.isFinite(Number(a.longitude))){points[c]=[Number(a.latitude),Number(a.longitude)];bounds.push(points[c]);}});
 let mapped=0;flights.forEach(f=>{if(!points[f.departure]||!points[f.arrival])return;window.L.polyline([points[f.departure],points[f.arrival]],{color:"#6b9b24",weight:2,opacity:.46}).addTo(lines);mapped++;});
 codes.forEach(c=>{if(points[c])window.L.circleMarker(points[c],{radius:4,color:"#fff",weight:1,fillColor:"#78a923",fillOpacity:.95}).addTo(markers).bindTooltip(c);});
 if(bounds.length>1)map.fitBounds(window.L.latLngBounds(bounds),{padding:[26,26],maxZoom:5});else if(bounds.length===1)map.setView(bounds[0],5);
 window.requestAnimationFrame(()=>map&&map.invalidateSize());$("passportMapStatus").textContent=mapped+" of "+flights.length+" flights mapped · "+bounds.length+" airports · OpenStreetMap";
 }catch(e){$("passportMapStatus").textContent="Airport coordinates unavailable: "+(e.message||"map error");}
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