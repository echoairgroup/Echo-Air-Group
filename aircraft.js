(() => {
"use strict";
const API=(window.ECHO_API_URL||"https://echo-air-group-api.onrender.com/api").replace(/\/$/,""),reg=(new URLSearchParams(location.search).get("registration")||"").trim().toUpperCase();
const $=id=>document.getElementById(id),el=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=String(text);return n;};
const fmt=n=>Number(n||0).toLocaleString("en-GB"),date=v=>{if(!v)return"Date not recorded";const d=new Date(v);return Number.isNaN(d.getTime())?"Date not recorded":d.toLocaleString("en-GB",{dateStyle:"medium",timeStyle:"short"});};
const dur=v=>{const n=Math.max(0,Math.round(Number(v)||0)),h=Math.floor(n/60),m=n%60;return h?h+"h "+m+"m":m+" min";};
async function api(path){const r=await fetch(API+path,{headers:{Accept:"application/json"},cache:"no-store"}),d=await r.json().catch(()=>({}));if(!r.ok)throw new Error(d.error||"Aircraft record unavailable.");return d;}
function state(title,body){const box=el("section","px-state");box.append(el("h3","",title),el("p","",body));const a=el("a","px-button","Back to Fleet");a.href="fleet.html";box.append(a);$("aircraftDetailRoot").replaceChildren(box);}
async function load(){
 if(!/^[A-Z0-9][A-Z0-9-]{2,14}$/.test(reg)){state("Select an aircraft","Open the Fleet page and choose a registration to inspect its imported flight history.");return;}
 try{const data=await api("/platform/fleet/"+encodeURIComponent(reg));render(data);loadPhoto();}
 catch(e){state("Aircraft record unavailable",e.message||"No imported NewSky flights were found for this registration.");}
}
function render(d){
 const a=d.aircraft||{},last=a.lastFlight||{};$("aircraftTitle").textContent=a.registration||reg;$("aircraftSubtitle").textContent=[a.aircraftType,a.name].filter(Boolean).join(" · ")||"Aircraft in NewSky completed-flight history";
 const stats=$("aircraftStats");stats.replaceChildren();[["Recorded flights",fmt(a.totalFlights)],["Flight time",dur(a.totalDurationMinutes)],["Distance recorded",fmt(a.totalDistanceNm)+" NM"],["Aircraft type",a.aircraftType||"Not supplied"]].forEach(v=>{const x=el("div","px-aircraft-stat");x.append(el("span","",v[0]),el("strong","",v[1]));stats.append(x);});
 const lastNode=$("aircraftLast");lastNode.replaceChildren();[["Last departure",last.departure||"Not supplied"],["Last arrival",last.arrival||"Not supplied"],["Flight record date",date(last.date)]].forEach(v=>{const x=el("div","");x.append(el("span","",v[0]),el("strong","",v[1]));lastNode.append(x);});
 $("aircraftNotice").textContent=d.positionNotice||"This is historical flight data, not live aircraft telemetry.";
 const history=$("aircraftHistory");history.replaceChildren();(a.history||[]).slice(0,40).forEach(f=>{const row=el("article","px-history-row");row.append(el("strong","",f.departure||"—"),el("strong","",f.arrival||"—"),el("span","",date(f.date)),el("span","",[dur(f.durationMinutes),f.distanceNm!=null?fmt(f.distanceNm)+" NM":null].filter(Boolean).join(" · ")));history.append(row);});
 if(!history.children.length)history.append(el("div","px-state","No flight records were returned."));
 $("aircraftSource").textContent="Source: "+(d.source||"Imported completed NewSky flight records")+". The last recorded arrival must not be interpreted as the aircraft’s current position or availability.";
}
async function loadPhoto(){try{const d=await api("/platform/fleet/"+encodeURIComponent(reg)+"/photo");if(!d.thumbnail)throw new Error("No photograph");const img=el("img","");img.src=d.thumbnail;img.alt="Aircraft photograph of "+reg;img.loading="lazy";$("aircraftPhoto").replaceChildren(img,el("p","", "Photo: "+(d.photographer||"Photographer not listed")+" · "+(d.source||"Planespotters.net")));}catch(_){$("aircraftPhoto").replaceChildren(el("p","","No verified photograph is available for this registration."));}}
load();
})();