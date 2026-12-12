(() => {
"use strict";
const API=(window.ECHO_API_URL||"https://echo-air-group-api.onrender.com/api").replace(/\/$/,"");
const $=id=>document.getElementById(id);
const token=()=>localStorage.getItem("echo_token")||"";
const adminToken=()=>sessionStorage.getItem("eag_admin_token")||token();
let publicData=null,staffFleet=[],candidate=null;
const node=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined&&text!==null)e.textContent=String(text);return e;};
const fmtDate=value=>{if(!value)return "Not available";const d=new Date(value);return Number.isNaN(d.getTime())?"Not available":d.toLocaleString("en-GB",{dateStyle:"medium",timeStyle:"short"});};
const duration=m=>Math.floor((Number(m)||0)/60)+"h"+((Number(m)||0)%60?" "+((Number(m)||0)%60)+"m":"");
async function api(path,options={},auth="pilot"){
 const headers={Accept:"application/json",...(options.headers||{})};
 if(options.body!==undefined)headers["Content-Type"]="application/json";
 const selected=auth==="admin"?adminToken():auth==="pilot"?token():(adminToken()||token());
 if(selected)headers.Authorization="Bearer "+selected;
 const response=await fetch(API+path,{...options,headers,cache:"no-store"});
 const raw=await response.text();let data={};try{data=raw?JSON.parse(raw):{};}catch{data={error:raw||"Unexpected server response."};}
 if(!response.ok){const e=new Error(data.error||"Request failed ("+response.status+").");e.status=response.status;throw e;}return data;
}
function feedback(el,message,error){el.textContent=message||"";el.classList.toggle("error",Boolean(error));}
function localDateValue(d){return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");}
function dateWindow(value){const start=new Date(value+"T00:00:00"),end=new Date(start);end.setDate(end.getDate()+1);return{from:start.toISOString(),to:end.toISOString()};}
function renderTop(data){
 $("rcConnectionStatus").textContent=Number(data.eligibleAircraftCount||0)>0&&Number(data.upcomingPublishedPlans||0)>0
  ?"Operations data ready":"Connected · setup needed";
 const lastImport=data.sync&&data.sync.last_completed_at?fmtDate(data.sync.last_completed_at):"no completed sync reported";
 const syncNote=data.newSkySyncConfigured===true
  ?"Automatic NewSky sync is configured for this service."
  :"Automatic NewSky sync is not configured for this service. Only the latest imported snapshot is shown; no live aircraft telemetry is displayed.";
 $("rcSyncStatus").textContent="Last imported NewSky data: "+lastImport+". "+syncNote;
 $("rcAircraftCount").textContent=String(data.eligibleAircraftCount??0);$("rcScheduleCount").textContent=String(data.upcomingPublishedPlans??0);
}
function renderReadiness(data,error){
 const panel=$("rcReadinessPanel"),badge=$("rcReadinessBadge");
 if(error){
  panel.dataset.state="blocked";$("rcReadinessTitle").textContent="Operations data could not be loaded.";
  $("rcReadinessDetail").textContent=error;badge.textContent="CONNECTION ERROR";
  $("rcReadinessObserved").textContent="—";$("rcReadinessEligible").textContent="—";$("rcReadinessPlans").textContent="—";
  return;
 }
 const fleet=Array.isArray(data.fleet)?data.fleet:[];
 const observed=fleet.length,eligible=Number(data.eligibleAircraftCount||0),plans=Number(data.upcomingPublishedPlans||0);
 const ready=eligible>0&&plans>0;
 panel.dataset.state=ready?"ready":"blocked";
 badge.textContent=ready?"READY TO SEARCH":"SETUP REQUIRED";
 $("rcReadinessTitle").textContent=ready?"Operations data is ready.":"Connected, but waiting for operational data.";
 $("rcReadinessObserved").textContent=String(observed);
 $("rcReadinessEligible").textContent=String(eligible);
 $("rcReadinessPlans").textContent=String(plans);
 if(ready){
  $("rcReadinessDetail").textContent="The live database contains verified available aircraft and future published flight plans. Your date and slider settings will filter the actual schedules.";
 }else{
  const reasons=[];
  if(!eligible)reasons.push("Operations staff must verify at least one aircraft's current airport and aircraft type.");
  if(!plans)reasons.push("No future flight plans are published yet; add and publish real scheduled legs in Operations Center.");
  $("rcReadinessDetail").textContent=reasons.join(" ");
 }
}
function renderFleet(data){
 const root=$("rcFleetSummary");root.replaceChildren();
 const eligible=(data.fleet||[]).filter(p=>p.positionFresh&&p.currentAirport&&p.aircraftType);
 if(!eligible.length)root.append(node("div","rc-state-card","No aircraft currently has a fresh, operations-verified airport and aircraft type. Unverified, stale, reserved or historical home-base records are not presented as available."));
 else eligible.slice(0,9).forEach(p=>{
  const card=node("article","rc-fleet-card");card.append(node("strong","",p.registration),node("span","",p.aircraftType),
   node("span","",p.currentAirport+" · last verified "+fmtDate(p.positionVerifiedAt)),node("span","rc-fleet-source",p.positionSource==="newsky_completed_flight"?"Source: completed NewSky flight import":"Source: operations staff verification"),node("span","rc-fleet-state available","Available for matching schedule plans"));root.appendChild(card);
 });
}
function updateSliderLabels(){
 const region=$("rcRegion"),durationInput=$("rcDuration"),legsInput=$("rcLegs");
 const regionLabel=Number(region.value)===0?"Europe":"Worldwide";
 const durationHours=Number(durationInput.value);
 const durationLabel="Up to "+durationHours+" h";
 const legsLabel=Number(legsInput.value)+" "+(Number(legsInput.value)===1?"leg":"legs");
 $("rcRegionValue").textContent=regionLabel;$("rcDurationValue").textContent=durationLabel;$("rcLegsValue").textContent=legsLabel;
 region.setAttribute("aria-valuetext",regionLabel);durationInput.setAttribute("aria-valuetext",durationLabel);legsInput.setAttribute("aria-valuetext",legsLabel);
}
function emptyResult(title,message,badge="NO MATCH"){
 candidate=null;$("rcResultTitle").textContent=title;$("rcResultBadge").textContent=badge;$("rcResultBadge").className="rc-result-badge warning";
 const root=$("rcResultContent");root.replaceChildren();const e=node("div","rc-empty-result");
 e.append(node("div","rc-compass-mark","✳"),node("strong","",title),node("p","",message));root.appendChild(e);
 $("rcResultActions").hidden=true;$("rcResultActions").replaceChildren();
}
function renderCandidate(item,count,message){
 candidate=item;$("rcResultTitle").textContent="Assignment ready.";$("rcResultBadge").textContent="MATCH FOUND";$("rcResultBadge").className="rc-result-badge ready";
 const root=$("rcResultContent");root.replaceChildren();
 const top=node("div","rc-assignment-top");top.append(node("span","rc-assignment-registration",item.registration),node("span","rc-assignment-registration",count+" matching assignment(s)"));
 const title=node("div","rc-assignment-title",item.legs.map(x=>x.departure).concat(item.legs[item.legs.length-1].arrival).join("  →  "));
 const sourceLabel=item.positionSource==="newsky_completed_flight"?"NewSky completed-flight import":"Operations staff verification";
 const subtitle=node("div","rc-assignment-subtitle",item.aircraftType+" · Starting at "+item.currentAirport+" · Verified "+fmtDate(item.positionVerifiedAt)+" · Source: "+sourceLabel);
 const legs=node("div","rc-route-legs");
 item.legs.forEach((leg,index)=>{const card=node("article","rc-leg-card");card.append(node("div","rc-leg-number","FLIGHT LEG 0"+(index+1)),
  node("div","rc-leg-route",leg.departure+"  →  "+leg.arrival),node("div","rc-leg-meta",(leg.flightNumber||"Scheduled flight")+" · "+fmtDate(leg.scheduledDeparture)),
  node("div","rc-leg-meta",duration(leg.durationMinutes)+" estimated duration"));legs.appendChild(card);});
 const details=node("div","rc-assignment-details");
 [item.legs.length+" scheduled leg(s)",duration(item.totalDurationMinutes)+" total flight time","Aircraft "+item.registration].forEach(t=>details.appendChild(node("span","rc-detail-chip",t)));
 root.append(top,title,subtitle,legs,details);
 const actions=$("rcResultActions");actions.replaceChildren();actions.hidden=false;
 if(token()){const claim=node("button","rc-button rc-button-green","Reserve this assignment");claim.addEventListener("click",claimCandidate);actions.appendChild(claim);}
 else{const signin=node("a","rc-button rc-button-green","Sign in to reserve");signin.href="ranking.html";actions.appendChild(signin);}
 $("rcResultMessage").textContent=message||"";
}
async function generate(event){
 if(event)event.preventDefault();const button=$("rcGenerateButton");button.disabled=true;button.querySelector("span").textContent="Checking schedules…";feedback($("rcResultMessage"),"");
 try{
  if(!$("rcDate").value)throw new Error("Choose a departure date.");const window=dateWindow($("rcDate").value);
  const data=await api("/operations/route-centre/generate",{method:"POST",body:JSON.stringify({...window,
   region:Number($("rcRegion").value)===0?"europe":"all",
   maxDurationMinutes:Math.round(Number($("rcDuration").value)*60),
   legs:Number($("rcLegs").value)})},"none");
  if(!data.assignment){
   const isReady=data.readiness?data.readiness.ready===true:Number(data.candidateCount)>0;
   emptyResult(isReady?"No route matches these filters.":"Operations setup is incomplete.",data.message||"No matching published route and verified aircraft are available.",isReady?"NO MATCH":"SETUP REQUIRED");
   feedback($("rcResultMessage"),data.message||"No matching assignment found.");
  }
  else renderCandidate(data.assignment,data.candidateCount,data.message);
 }catch(error){emptyResult("The generator could not complete.",error.message,"ERROR");feedback($("rcResultMessage"),error.message,true);}
 finally{button.disabled=false;button.querySelector("span").textContent="Generate flight assignment";}
}
async function claimCandidate(event){
 if(!candidate)return;const button=event.currentTarget;button.disabled=true;button.textContent="Reserving…";
 try{
  const result=await api("/operations/route-centre/assignments",{method:"POST",body:JSON.stringify({registration:candidate.registration,planIds:candidate.legs.map(x=>x.planId)})});
  feedback($("rcResultMessage"),result.message||"Assignment reserved.");await Promise.all([loadMyAssignments(),loadPublicData()]);
  button.textContent="Assignment reserved";button.disabled=true;
 }catch(error){button.disabled=false;button.textContent="Reserve this assignment";feedback($("rcResultMessage"),error.message,true);}
}
async function loadMyAssignments(){
 const root=$("rcMyAssignments");root.replaceChildren();
 if(!token()){root.append(node("div","rc-state-card","Sign in to your Echo pilot account to view and manage your assignments. Use the Pilot Dashboard to sign in."));return;}
 try{
  const data=await api("/operations/route-centre/assignments");
  if(!(data.assignments||[]).length){root.append(node("div","rc-state-card","You have no Route Centre assignments yet. Generate and reserve an available schedule to see it here."));return;}
  data.assignments.forEach(a=>{
   const card=node("article","rc-my-card"),head=node("div","rc-my-card-header"),legs=a.legs||[];
   head.append(node("strong","","Assignment #"+a.id+" · "+a.registration),node("span","rc-my-card-status "+a.status,a.status));
   card.append(head,node("div","rc-my-card-route",legs.length?legs.map(x=>x.departure).concat(legs[legs.length-1].arrival).join(" → "):"No scheduled legs"),
    node("div","rc-my-card-meta",legs.map(x=>x.flightNumber+" · "+fmtDate(x.scheduledDeparture)).join("  |  ")));
   if(a.status==="active"){
    const actions=node("div","rc-my-card-actions"),reconcile=node("button","rc-small-action","Check NewSky completion"),release=node("button","rc-small-action danger","Release assignment");
    reconcile.type=release.type="button";
    reconcile.addEventListener("click",async()=>{reconcile.disabled=true;reconcile.textContent="Checking imported flights…";try{
     const r=await api("/operations/route-centre/assignments/"+a.id+"/reconcile",{method:"POST",body:"{}"});feedback($("rcResultMessage"),r.message);await Promise.all([loadMyAssignments(),loadPublicData()]);
    }catch(error){feedback($("rcResultMessage"),error.message,true);reconcile.disabled=false;reconcile.textContent="Check NewSky completion";}});
    release.addEventListener("click",async()=>{if(!window.confirm("Release this assignment? Operations will need to verify the aircraft station again."))return;
     release.disabled=true;release.textContent="Releasing…";try{await api("/operations/route-centre/assignments/"+a.id+"/release",{method:"POST",body:"{}"});await Promise.all([loadMyAssignments(),loadPublicData()]);}
     catch(error){feedback($("rcResultMessage"),error.message,true);release.disabled=false;release.textContent="Release assignment";}});
    actions.append(reconcile,release);card.append(actions);
   }
   root.appendChild(card);
  });
 }catch(error){root.append(node("div","rc-state-card",error.message));}
}
function renderStaffFleet(){
 const root=$("rcStaffFleetList");root.replaceChildren();
 if(!staffFleet.length){root.append(node("div","rc-state-card","No aircraft registrations have been observed in imported NewSky flight records."));return;}
 staffFleet.forEach(a=>{
  const row=node("div","rc-staff-row"),info=node("div");
  const status=a.positionStatus==="available"?(a.positionFresh?"Available · verified "+(a.currentAirport||""):"Verification expired"):String(a.positionStatus||"unverified").replace(/_/g," ");
  const lastRoute=a.lastRecordedDepartureAirport&&a.lastRecordedArrivalAirport
   ? "Last imported route: "+a.lastRecordedDepartureAirport+" → "+a.lastRecordedArrivalAirport+" · "+fmtDate(a.lastRecordedDeparture)
   : "No dated NewSky route record available";
  info.append(node("strong","",a.registration+" · "+(a.aircraftType||"Type not verified")),
   node("small","",status+" · "+a.totalFlights+" imported flight record(s)"),
   node("small","",lastRoute+" · historical only, not current telemetry"));
  const edit=node("button","","Edit");edit.type="button";edit.addEventListener("click",()=>selectStaffAircraft(a.registration));row.append(info,edit);root.appendChild(row);
 });
}
function selectStaffAircraft(reg){
 const a=staffFleet.find(x=>x.registration===reg);if(!a)return;
 $("rcStaffRegistration").value=a.registration;$("rcStaffType").value=a.aircraftType||"";$("rcStaffAirport").value=a.currentAirport||"";
 $("rcStaffStatus").value=a.positionStatus||"unverified";$("rcStaffNotes").value=a.notes||"";
 $("rcStaffLastRecord").textContent=a.lastRecordedDepartureAirport&&a.lastRecordedArrivalAirport
  ? "Last imported route: "+a.lastRecordedDepartureAirport+" → "+a.lastRecordedArrivalAirport+" · "+fmtDate(a.lastRecordedDeparture)+". This is historical information only; confirm the aircraft's actual current station before marking it available."
  : "No dated NewSky route was found for this aircraft. Confirm its current station independently before marking it available.";
}
async function loadStaffFleet(){
 const data=await api("/platform/route-centre/fleet",{},"admin");staffFleet=data.fleet||[];
 const reg=$("rcStaffRegistration"),airport=$("rcStaffAirport"),oldReg=reg.value,oldAirport=airport.value;reg.replaceChildren();airport.replaceChildren();
 reg.append(node("option","","Choose a registered aircraft"));staffFleet.forEach(a=>{const o=node("option","",a.registration+" · "+(a.aircraftType||"type not verified"));o.value=a.registration;reg.appendChild(o);});
 airport.append(node("option","","Choose a known airport"));(data.airports||[]).forEach(code=>{const o=node("option","",code);o.value=code;airport.appendChild(o);});
 if(oldReg)reg.value=oldReg;if(oldAirport)airport.value=oldAirport;renderStaffFleet();if(staffFleet.length&&!reg.value)selectStaffAircraft(staffFleet[0].registration);
}
async function loadPublicData(){
 const data=await api("/operations/route-centre",{},"none");publicData=data;renderTop(data);renderReadiness(data);renderFleet(data);
}
async function tryStaffWorkspace(){
 if(!adminToken())return;
 try{
  const session=await api("/platform/admin/session",{},"admin"),perms=session.permissions||[];
  const allowed=session.role==="super_admin"||session.role==="admin"||session.role==="operations_manager"||perms.includes("*")||perms.includes("operations.write");
  if(allowed){$("rcStaffPanel").hidden=false;await loadStaffFleet();}
 }catch(_error){/* Non-staff visitors retain the public Route Centre view. */}
}
$("rcGeneratorForm").addEventListener("submit",generate);
["rcRegion","rcDuration","rcLegs"].forEach(id=>$(id).addEventListener("input",updateSliderLabels));
updateSliderLabels();
$("rcDate").value=localDateValue(new Date());
$("rcStaffRegistration").addEventListener("change",()=>selectStaffAircraft($("rcStaffRegistration").value));
$("rcAircraftForm").addEventListener("submit",async event=>{
 event.preventDefault();const button=event.submitter;button.disabled=true;feedback($("rcStaffFeedback"),"Saving operations verification…");
 try{
  const reg=$("rcStaffRegistration").value;if(!reg)throw new Error("Choose a registered aircraft.");
  const result=await api("/platform/route-centre/fleet/"+encodeURIComponent(reg),{method:"PUT",body:JSON.stringify({
   aircraftType:$("rcStaffType").value,currentIcao:$("rcStaffAirport").value,status:$("rcStaffStatus").value,notes:$("rcStaffNotes").value
  })},"admin");
  feedback($("rcStaffFeedback"),result.message||"Aircraft data saved.");await Promise.all([loadStaffFleet(),loadPublicData()]);selectStaffAircraft(reg);
 }catch(error){feedback($("rcStaffFeedback"),error.message,true);}finally{button.disabled=false;}
});
$("rcRefreshStaffFleet").addEventListener("click",()=>loadStaffFleet().catch(error=>feedback($("rcStaffFeedback"),error.message,true)));
async function init(){
 try{await loadPublicData();}catch(error){$("rcConnectionStatus").textContent="Operations data unavailable";$("rcSyncStatus").textContent=error.message;renderReadiness(null,error.message);emptyResult("Route Centre data is unavailable.",error.message,"OFFLINE");}
 await Promise.all([loadMyAssignments(),tryStaffWorkspace()]);
}
init();
window.setInterval(()=>{if(document.visibilityState==="visible")loadPublicData().catch(()=>{});},60000);
})();