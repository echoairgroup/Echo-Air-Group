(() => {
"use strict";
const API=(window.ECHO_API_URL||"https://echo-air-group-api.onrender.com/api").replace(/\/$/,""),token=(new URLSearchParams(location.search).get("share")||"");
const $=id=>document.getElementById(id),el=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=String(text);return n;};
const dur=v=>{const n=Math.max(0,Math.round(Number(v)||0)),h=Math.floor(n/60),m=n%60;return h?h+"h "+m+"m":m+" min";};
async function load(){
 if(!/^[a-f0-9]{48}$/i.test(token)){state("Invalid share link","This shared route link is not valid.");return;}
 try{const r=await fetch(API+"/shared/routes/"+encodeURIComponent(token),{headers:{Accept:"application/json"},cache:"no-store"}),d=await r.json().catch(()=>({}));if(!r.ok)throw new Error(d.error||"This route is no longer available.");render(d.route||{});}
 catch(e){state("Shared route unavailable",e.message||"The route could not be loaded.");}
}
function state(title,body){const box=el("section","px-state");box.append(el("h3","",title),el("p","",body));$("sharedRouteRoot").replaceChildren(box);}
function render(d){
 const shared=d.route||{},route=shared.route||{};if(!Array.isArray(route.legs)||!route.legs.length){state("No route details","This saved route does not contain valid legs.");return;}
 $("sharedRouteTitle").textContent=shared.title||route.routeCode||"Shared route";$("sharedRouteSubtitle").textContent="Shared by "+(shared.pilot||"an Echo Air Group pilot")+" · Saved route · "+(shared.createdAt?new Date(shared.createdAt).toLocaleDateString("en-GB"):"date not supplied");
 const list=$("sharedRouteLegs");list.replaceChildren();route.legs.forEach((f,i)=>{const row=el("article","px-share-leg"),from=el("div",""),to=el("div","");from.append(el("span","","LEG "+String(i+1).padStart(2,"0")),el("strong","",f.departure||"—"));to.append(el("span","","ARRIVAL"),el("strong","",f.arrival||"—"),el("span","",f.durationMinutes!=null?dur(f.durationMinutes):"Duration not recorded"));row.append(from,el("strong","","→"),to);list.append(row);});
 $("sharedRouteNotes").textContent=shared.notes||"Saved route suggestion only. This record does not confirm that the route has been flown or that an aircraft is available. Verify operational details before departure.";
}
load();
})();