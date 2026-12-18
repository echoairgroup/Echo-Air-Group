(() => {
  "use strict";
  const API=(window.ECHO_API_URL||"https://echo-air-group-api.onrender.com/api").replace(/\/$/,"");
  const $=id=>document.getElementById(id);
  const number=value=>Number(value||0).toLocaleString("en-GB");
  const escapeHTML=value=>String(value==null?"":value).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  let allRoutes=[];
  let selectedRoute=null;

  async function getJSON(path){
    const response=await fetch(API+path,{cache:"no-store",headers:{Accept:"application/json"}});
    const data=await response.json().catch(()=>({error:"The data service returned an invalid response."}));
    if(!response.ok)throw new Error(data.error||"The route data service is unavailable.");
    return data;
  }

  function airportOptions(){
    const airports=Array.from(new Set(allRoutes.flatMap(route=>[route.departure,route.arrival]).filter(Boolean))).sort();
    [["fpFrom","All departures"],["fpTo","All arrivals"]].forEach(([id,label])=>{
      const select=$(id),current=select.value;
      select.replaceChildren(new Option(label,""));
      airports.forEach(code=>select.add(new Option(code,code)));
      if(airports.includes(current))select.value=current;
    });
  }

  function filteredRoutes(){
    const query=$("fpSearch").value.trim().toUpperCase();
    const from=$("fpFrom").value,to=$("fpTo").value;
    return allRoutes.filter(route=>{
      const dep=String(route.departure||"").toUpperCase();
      const arr=String(route.arrival||"").toUpperCase();
      const matchesText=!query||dep.includes(query)||arr.includes(query)||(dep+"-"+arr).includes(query);
      return matchesText&&(!from||dep===from)&&(!to||arr===to);
    }).sort((a,b)=>Number(b.totalFlights||0)-Number(a.totalFlights||0)||
      String(a.departure||"").localeCompare(String(b.departure||""))||
      String(a.arrival||"").localeCompare(String(b.arrival||"")));
  }

  function selectRoute(route){
    selectedRoute=route;
    const active=route.archived!==true;
    $("fpRouteDetail").innerHTML=
      '<div class="fp-detail-top"><span class="fp-eyebrow">RECORDED ROUTE</span><span class="fp-route-status '+(active?"active":"archived")+'">'+(active?"ACTIVE NETWORK ROUTE":"ARCHIVED ROUTE")+'</span></div>'+
      '<div class="fp-detail-pair"><strong>'+escapeHTML(route.departure||"----")+'</strong><span>→</span><strong>'+escapeHTML(route.arrival||"----")+'</strong></div>'+
      '<div class="fp-detail-stat"><span>Completed flights recorded</span><b>'+number(route.totalFlights)+'</b></div>'+
      '<p class="fp-detail-copy">This route is based on completed Echo Air Group flights imported from NewSky. It is not a promise of a future departure or aircraft availability.</p>'+
      '<div class="fp-detail-actions"><a class="fp-button fp-button-primary" href="routes.html#route-network">View route network ↗</a><a class="fp-button fp-button-quiet" href="routes.html#recent-flights">Recent flights ↗</a></div>'+
      '<p class="fp-detail-foot">For aircraft-aware, connected route suggestions, use Route Centre.</p>';
    renderRoutes();
  }

  function renderRoutes(){
    const routes=filteredRoutes(),target=$("fpRouteList");
    $("fpResultsCount").textContent=number(routes.length)+" routes";
    $("fpResultsMeta").textContent="Sorted by completed flight history";
    target.replaceChildren();
    if(!routes.length){
      const empty=document.createElement("div");
      empty.className="fp-state";
      empty.innerHTML="<strong>No routes match those filters.</strong><p>Try another airport or clear the search.</p>";
      target.appendChild(empty);
      return;
    }
    routes.forEach(route=>{
      const card=document.createElement("button");
      card.type="button";
      card.className="fp-route-row"+(selectedRoute===route?" selected":"");
      card.setAttribute("aria-pressed",String(selectedRoute===route));
      const status=route.archived===true?"Archived":"Active";
      card.innerHTML=
        '<span class="fp-route-codes"><b>'+escapeHTML(route.departure||"----")+'</b><i>→</i><b>'+escapeHTML(route.arrival||"----")+'</b></span>'+
        '<span class="fp-route-meta"><span>'+number(route.totalFlights)+' completed flights</span><span class="fp-route-dot '+(route.archived===true?"muted":"")+'"></span><span>'+status+'</span></span>'+
        '<span class="fp-row-arrow" aria-hidden="true">↗</span>';
      card.addEventListener("click",()=>selectRoute(route));
      target.appendChild(card);
    });
  }

  async function load(){
    $("fpConnection").textContent="Connecting to NewSky history…";
    $("fpUpdated").textContent="Checking the route data service.";
    try{
      const [network,history]=await Promise.all([
        getJSON("/platform/route-network"),
        getJSON("/platform/routes?days=30")
      ]);
      allRoutes=Array.isArray(network.routes)?network.routes.filter(route=>route&&route.departure&&route.arrival):[];
      $("fpConnection").textContent="Route data connected";
      $("fpUpdated").textContent="Real imported records · last 30 days";
      $("fpRouteCount").textContent=number(network.count??allRoutes.length);
      $("fpFlightCount").textContent=number(history.count||0);
      $("fpResultsTitle").textContent="All flown routes";
      airportOptions();
      renderRoutes();
      if(allRoutes.length){
        selectRoute(allRoutes.slice().sort((a,b)=>Number(b.totalFlights||0)-Number(a.totalFlights||0))[0]);
      }else{
        $("fpConnection").textContent="No route history yet";
        $("fpRouteList").innerHTML='<div class="fp-state"><strong>No completed routes have been imported.</strong><p>When linked pilots complete flights and NewSky synchronizes them, those routes will appear here.</p></div>';
      }
    }catch(error){
      $("fpConnection").textContent="Route data unavailable";
      $("fpUpdated").textContent=error.message||"Unable to load current route history.";
      $("fpRouteList").innerHTML='<div class="fp-state fp-state-error"><strong>Could not load route history.</strong><p>'+escapeHTML(error.message)+'</p><button class="fp-button fp-button-primary" id="fpRetry" type="button">Try again</button></div>';
      $("fpRouteCount").textContent="—";
      $("fpFlightCount").textContent="—";
      $("fpResultsCount").textContent="—";
      $("fpRetry")?.addEventListener("click",load);
    }
  }

  $("fpSearch").addEventListener("input",renderRoutes);
  $("fpFrom").addEventListener("change",renderRoutes);
  $("fpTo").addEventListener("change",renderRoutes);
  $("fpReset").addEventListener("click",()=>{
    $("fpSearch").value="";
    $("fpFrom").value="";
    $("fpTo").value="";
    renderRoutes();
  });
  load();
})();