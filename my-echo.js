(() => {
"use strict";
const API=(window.ECHO_API_URL||"https://echo-air-group-api.onrender.com/api").replace(/\/$/,""),token=localStorage.getItem("echo_token");
const root=document.getElementById("myEagRoot"),$=id=>document.getElementById(id);
const el=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=String(text);return n;};
const fmt=n=>Number(n||0).toLocaleString("en-GB");
const date=v=>{if(!v)return"Date not recorded";const d=new Date(v);return Number.isNaN(d.getTime())?"Date not recorded":d.toLocaleDateString("en-GB",{day:"2-digit",month:"short",year:"numeric"});};
const dur=v=>{const n=Math.max(0,Math.round(Number(v)||0)),h=Math.floor(n/60),m=n%60;return h?h+"h "+m+"m":m+" min";};
function state(title,body){const box=el("section","px-state");box.append(el("h3","",title),el("p","",body));const a=el("a","px-button primary","Open Pilot Dashboard");a.href="ranking.html";box.append(a);root.replaceChildren(box);}
async function load(){
 if(!token){state("Sign in to My Echo","Your personal statistics are connected to your Echo Air Group pilot account. Sign in through the Pilot Dashboard to continue.");return;}
 try{const headers={Accept:"application/json",Authorization:"Bearer "+token};const [r,p]=await Promise.all([fetch(API+"/pilot/dashboard",{headers,cache:"no-store"}),fetch(API+"/platform/pilot/profile",{headers,cache:"no-store"}).catch(()=>null)]);const d=await r.json().catch(()=>({}));if(!r.ok)throw new Error(d.error||"Dashboard request failed.");let profile=null;if(p&&p.ok){const profileData=await p.json().catch(()=>({}));profile=profileData.pilot||null;}render(d,profile);}
 catch(e){const box=el("section","px-state");box.append(el("h3","","Dashboard unavailable"),el("p","",e.message||"Try again later."));const b=el("button","px-button primary","Try again");b.addEventListener("click",load);box.append(b);root.replaceChildren(box);}
}
function render(d,profile){
 const p=d.pilot||{},person=profile||{},s=d.stats||{},welcome=el("div","px-welcome"),main=el("div","px-welcome-main"),avatar=el("div","px-profile-avatar"),left=el("div","px-welcome-copy");
 const display=person.displayName||p.displayName||p.username||"pilot";
 if(person.avatarUrl){const image=el("img","");image.src=(API.endsWith("/api")?API.slice(0,-4):API)+person.avatarUrl;image.alt="Profile photo of "+display;image.loading="lazy";avatar.append(image);}else avatar.textContent=display.slice(0,2).toUpperCase();
 left.append(el("h2","", "Welcome back, "+display+"."),el("p","",person.bio||"Your verified flying record, statistics and personal tools in one place."));
 main.append(avatar,left);
 const tools=el("div","px-welcome-tools");
 tools.append(el("span","px-kicker",p.passportPublic?"FLIGHT PASSPORT · PUBLIC":"FLIGHT PASSPORT · PRIVATE"));
 const edit=el("a","px-button","Edit profile ↗");edit.href="ranking.html#pilot-profile-settings";tools.append(edit);
 welcome.append(main,tools);
 const metrics=el("div","px-stats");
 [["Flights",fmt(s.flights)],["Flight hours",fmt(s.flightHours)+" h"],["Distance flown",fmt(s.distanceNm)+" NM"],["Airports",fmt(s.airports)],["Unique routes",fmt(s.routes)],["Aircraft registrations",fmt(s.registrations)]].forEach(([a,b])=>{const x=el("article","px-stat");x.append(el("span","",a),el("strong","",b));metrics.append(x);});
 const head=el("div","px-section-head"),copy=el("div","");copy.append(el("h2","","Recent flights"),el("p","","Latest completed flights linked to your NewSky pilot account."));
 const passport=el("a","px-button primary","Open Flight Passport ↗");passport.href="flight-passport.html";head.append(copy,passport);
 const list=el("div","px-flight-list"),flights=Array.isArray(d.recentFlights)?d.recentFlights:[];
 if(!flights.length)list.append(el("section","px-state","No imported flights are available for this account yet."));
 flights.forEach(f=>{const row=el("article","px-flight"),route=el("div","px-flight-route");route.append(el("strong","",f.departure||"—"),el("span","","→"),el("strong","",f.arrival||"—"));row.append(route,el("div","px-flight-meta",[f.registration,f.aircraftType||f.aircraft].filter(Boolean).join(" · ")||"Aircraft not supplied"));const t=el("time","px-flight-date",date(f.date));if(f.date)t.dateTime=f.date;row.append(t);list.append(row);});
 const links=el("div","px-quicklinks");
 [["Flight Passport","Your completed routes on an interactive world map.","Explore passport ↗","flight-passport.html"],["Fleet records","Detailed histories for aircraft registrations in the NewSky records.","Explore fleet ↗","fleet.html"],["Route Centre","Generate, collect and share route suggestions.","Open Route Centre ↗","route-centre.html"]].forEach(a=>{const x=el("a","px-quicklink");x.href=a[3];x.append(el("b","",a[0]),el("span","",a[1]),el("em","",a[2]));links.append(x);});
 root.replaceChildren(welcome,metrics,head,list,links);
}
load();
})();