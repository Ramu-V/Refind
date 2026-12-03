const $=s=>document.querySelector(s);
let me=null, imageUrl="", signupMode=false, pending=null;
const CATS=["Electronics","Student ID cards","Wallets","Keys","Bags and backpacks","Books and notebooks","Clothing","Accessories","Documents","Water bottles","Other"];
const SPOTS=["Central Library","Main Canteen / Cafeteria","Lecture Hall A","Lecture Hall B","Computer Lab","Science & Physics Lab","Sports Complex & Gym","Auditorium","Hostel Block A","Hostel Block B","Parking Area","Bus Stop","Admin & Registration Block","Campus Grounds & Quad"];
const COLORS=["Black","White","Grey","Blue","Navy","Red","Green","Yellow","Orange","Purple","Pink","Brown","Silver","Gold","Multicolour"];
const COLOR_HEX={Black:"#111827",White:"#ffffff",Grey:"#9ca3af",Blue:"#2563eb",Navy:"#1e3a8a",Red:"#dc2626",Green:"#16a34a",Yellow:"#eab308",Orange:"#f97316",Purple:"#9333ea",Pink:"#ec4899",Brown:"#92400e",Silver:"#cbd5e1",Gold:"#d4a017",Multicolour:"linear-gradient(135deg,#ef4444,#eab308,#22c55e,#3b82f6)"};
const CAT_ICON={"Electronics":"💻","Student ID cards":"🪪","Wallets":"👛","Keys":"🔑","Bags and backpacks":"🎒","Books and notebooks":"📚","Clothing":"👕","Accessories":"⌚","Documents":"📄","Water bottles":"🥤","Other":"📦"};

async function api(url,opts={}){
  const r=await fetch(url,{credentials:"include",headers:{"Content-Type":"application/json",...(opts.headers||{})},...opts});
  const d=await r.json().catch(()=>({}));
  if(!r.ok) throw new Error(d.error||"Request failed");
  return d;
}
function esc(s){return String(s||"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}
function showAuth(signup=false){ signupMode=signup; $("#landing").classList.add("hidden"); $("#appView").classList.add("hidden"); $("#authView").classList.remove("hidden"); syncAuth(); }
function syncAuth(){ $("#authTitle").textContent=signupMode?"Create your account":"Welcome back"; $("#authSubmit").textContent=signupMode?"Create account":"Log in"; $("#authName").classList.toggle("hidden",!signupMode); $("#authSwitch").textContent=signupMode?"Have an account? Log in":"Need an account? Sign up"; }
function toggleAuth(e){ e.preventDefault(); signupMode=!signupMode; syncAuth(); }
async function submitAuth(){
  $("#authErr").textContent="";
  try{
    await api(signupMode?"/api/signup":"/api/login",{method:"POST",body:JSON.stringify({name:$("#authName").value,email:$("#authEmail").value,password:$("#authPass").value,role:$("#authRole").value,department:$("#authDept").value})});
    await boot();
  }catch(e){ $("#authErr").textContent=e.message; }
}
async function logout(){ await api("/api/logout",{method:"POST",body:"{}"}); location.reload(); }

function goBrowse(q=""){ if(!me){ pending=()=>goBrowse(q); return showAuth(); } showApp("browse"); setTimeout(()=>{ $("#q").value=q; loadBrowse(); },50); }
function goReport(kind="lost"){ if(!me){ pending=()=>goReport(kind); return showAuth(); } showApp("report"); setTimeout(()=>{ document.querySelector(`input[name=kind][value=${kind}]`).checked=true; },50); }

const NAV=[["overview","Dashboard"],["browse","Browse Items"],["report","Report an item"],["my","My Reports"],["matches","Potential Matches"],["requests","Contact Requests"],["messages","Messages"],["notifications","Notifications"]];
function setNav(active){
  $("#sideNav").innerHTML=NAV.map(([k,l])=>`<button class="${k===active?"active":""}" onclick="showApp('${k}')">${l}</button>`).join("");
}
function showApp(view){
  $("#landing").classList.add("hidden"); $("#authView").classList.add("hidden"); $("#appView").classList.remove("hidden");
  setNav(view);
  const m=$("#main");
  if(view==="overview") return renderOverview(m);
  if(view==="browse") return renderBrowse(m);
  if(view==="report") return renderReport(m);
  if(view==="my") return renderMy(m);
  if(view==="matches") return renderMatches(m);
  if(view==="requests") return renderRequests(m);
  if(view==="messages") return renderMessages(m);
  if(view==="notifications") return renderNotifs(m);
}

function noPhoto(cat){
  return `<div class="preview noimg"><span>${CAT_ICON[cat]||"📦"}</span><small>No photo yet</small></div>`;
}
function tile(it, href){
  const hex=COLOR_HEX[it.color]||"transparent";
  return `<article class="card tile" onclick="openItem('${esc(it.id)}')">
    ${it.image?`<img src="${esc(it.image)}" alt="${esc(it.title)}" loading="lazy" onerror="this.outerHTML=noPhoto('${esc(it.category)}')">`:`${noPhoto(it.category)}`}
    <div class="tile-top">
      <span class="pill ${it.type}">${it.type}</span>
      ${it.color?`<span class="color-tag"><span class="swatch" style="background:${hex}"></span>${esc(it.color)}</span>`:""}
    </div>
    <h3>${esc(it.title)}</h3>
    <p class="muted clamp2">${esc(it.description)}</p>
    <p class="muted meta">📍 ${esc(it.location)} · ${esc(it.category)}</p>
    <p class="muted meta">by ${esc(it.owner_name||"")}</p></article>`;
}

async function renderOverview(m){
  const stats=await api("/api/stats");
  const items=await api("/api/items");
  m.innerHTML=`<h1>Hello, ${esc(me.name.split(" ")[0])}</h1><p class="muted">Here's what's happening with your belongings.</p>
  <div class="stats" style="margin:20px 0">
    <div><b>${stats.total}</b><small>All reports</small></div><div><b>${stats.lost}</b><small>Lost</small></div><div><b>${stats.found}</b><small>Found</small></div><div><b>${stats.returned}</b><small>Reunited</small></div>
  </div>
  <div class="row"><button class="primary" onclick="goReport('lost')">Report Lost</button><button onclick="goReport('found')">Report Found</button><button onclick="showApp('browse')">Browse all</button></div>
  <h2 style="margin-top:28px">Latest on campus</h2><div class="grid">${items.slice(0,3).map(it=>tile(it)).join("")||"<p class='muted'>No listings yet.</p>"}</div>`;
}
function renderBrowse(m){
  m.innerHTML=`<h1>Browse Lost & Found</h1>
  <div class="card" style="margin:16px 0">
    <div class="row"><input id="q" placeholder="Search..." style="flex:1"><select id="fType"><option value="">All types</option><option value="lost">Lost</option><option value="found">Found</option></select>
    <select id="fCat"><option value="">All categories</option>${CATS.map(c=>`<option>${c}</option>`).join("")}</select>
    <select id="fLoc"><option value="">All locations</option>${SPOTS.map(c=>`<option>${c}</option>`).join("")}</select>
    <button class="primary" onclick="loadBrowse()">Search</button></div>
  </div><div id="browseGrid" class="grid"></div>`;
  loadBrowse();
}
async function loadBrowse(){
  try{
    const p=new URLSearchParams(); if($("#q").value)p.set("q",$("#q").value); if($("#fType").value)p.set("type",$("#fType").value); if($("#fCat").value)p.set("category",$("#fCat").value); if($("#fLoc").value)p.set("location",$("#fLoc").value);
    const items=await api("/api/items?"+p);
    $("#browseGrid").innerHTML=items.map(it=>tile(it)).join("")||"<p class='muted'>No items found.</p>";
  }catch(e){ $("#browseGrid").innerHTML=`<p class='muted'>${esc(e.message)}</p>`; }
}
function renderReport(m){
  imageUrl="";
  m.innerHTML=`<h1>Report an item</h1><div class="card form" style="max-width:640px">
  <p id="rErr" class="err"></p>
  <div class="row"><label><input type="radio" name="kind" value="lost" checked> I lost an item</label><label><input type="radio" name="kind" value="found"> I found an item</label></div>
  <input id="title" placeholder="Item title *"/>
  <textarea id="desc" rows="4" placeholder="Detailed description *"></textarea>
  <div class="row"><select id="cat">${CATS.map(c=>`<option>${c}</option>`).join("")}</select><select id="loc">${SPOTS.map(c=>`<option>${c}</option>`).join("")}</select></div>
  <div class="row"><select id="color"><option value="">Colour</option>${COLORS.map(c=>`<option>${c}</option>`).join("")}</select><input id="brand" placeholder="Brand (optional)"/><input id="date" type="date" value="${new Date().toISOString().slice(0,10)}"/></div>
  <input id="area" placeholder="Specific spot / room (optional)"/>
  <input id="photo" type="file" accept="image/jpeg,image/png,image/webp"/>
  <img id="preview" class="preview hidden" alt="Preview"/>
  <p id="upStatus" class="muted"></p>
  <button class="primary" onclick="submitReport()">Publish report</button></div>`;
  $("#photo").onchange=async()=>{
    const f=$("#photo").files[0]; if(!f)return;
    $("#preview").src=URL.createObjectURL(f); $("#preview").classList.remove("hidden");
    $("#upStatus").textContent="Uploading...";
    try{
      const fd=new FormData(); fd.append("file",f);
      const r=await fetch("/api/upload",{method:"POST",body:fd,credentials:"include"});
      const d=await r.json();
      if(!r.ok){ $("#upStatus").textContent=d.error||"Upload failed"; return; }
      imageUrl=d.url; $("#preview").src=imageUrl; $("#upStatus").textContent="Photo saved ✓";
    }catch(e){ $("#upStatus").textContent="Upload failed — check your connection."; }
  };
}
async function submitReport(){
  $("#rErr").textContent="";
  try{
    const d=await api("/api/items",{method:"POST",body:JSON.stringify({type:document.querySelector("input[name=kind]:checked").value,title:$("#title").value,description:$("#desc").value,category:$("#cat").value,location:$("#loc").value,color:$("#color").value,brand:$("#brand").value,campusArea:$("#area").value,occurredOn:$("#date").value,image:imageUrl})});
    openItem(d.id);
  }catch(e){ $("#rErr").textContent=e.message; }
}
async function renderMy(m){
  const items=await api("/api/my-items");
  m.innerHTML=`<h1>My Reports</h1><div class="grid">${items.map(it=>tile(it)).join("")||"<p class='muted'>No reports yet.</p>"}</div>`;
}
async function renderMatches(m){
  const list=await api("/api/matches");
  m.innerHTML=`<h1>Potential Matches</h1>${list.map(x=>`<div class="card" style="margin:12px 0">
    <b>${esc(x.score)}% match</b> — ${esc(x.explanation)}
    <div class="grid"><div><span class="pill lost">Lost</span><h3>${esc(x.lost.title)}</h3><p class="muted">${esc(x.lost.location)}</p></div>
    <div><span class="pill found">Found</span><h3>${esc(x.found.title)}</h3><p class="muted">${esc(x.found.location)}</p></div></div>
    <button class="primary" onclick="openItem('${esc(x.lost.id)}')">View lost report</button>
    <button onclick="openItem('${esc(x.found.id)}')">View found report</button></div>`).join("")||"<p class='muted'>No matches yet. Report more items to get matches.</p>"}`;
}
async function renderRequests(m){
  const d=await api("/api/requests");
  m.innerHTML=`<h1>Contact Requests</h1><h2>Received</h2>${d.incoming.map(c=>`<div class="card" style="margin:10px 0">
    <b>${esc(c.claimant_name)}</b> on "${esc(c.item_title)}" — <span class="pill ${c.status==="approved"?"found":"active"}">${esc(c.status)}</span>
    <p>${esc(c.message)}</p>${c.proof?`<p class="muted">Proof: ${esc(c.proof)}</p>`:""}
    ${c.status==="pending"?`<button class="primary" onclick="decide('${c.id}',true)">Approve</button> <button onclick="decide('${c.id}',false)">Decline</button>`:""}
    ${c.status==="approved"?`<button class="primary" onclick="openThread('${c.id}')">Open chat</button>`:""}</div>`).join("")||"<p class='muted'>No received requests.</p>"}
  <h2>Sent</h2>${d.outgoing.map(c=>`<div class="card" style="margin:10px 0"><b>${esc(c.item_title)}</b> — <span class="pill ${c.status==="approved"?"found":"active"}">${esc(c.status)}</span>
    <p>${esc(c.message)}</p>
    ${c.status==="approved"?`<button class="primary" onclick="openThread('${c.id}')">Open chat</button>`:""}</div>`).join("")||"<p class='muted'>No sent requests.</p>"}`;
}
async function decide(id,approve){
  await api("/api/claims/"+id+"/decide",{method:"POST",body:JSON.stringify({approve})});
  const m=location.pathname.match(/^\/item\/(.+)$/);
  if(m && !$("#appView").classList.contains("hidden") && $("#sideNav").children.length===0) openItem(m[1]);
  else showApp("requests");
}
async function renderMessages(m){
  const list=await api("/api/threads");
  m.innerHTML=`<h1>Messages</h1>${list.map(t=>`<div class="card" style="margin:10px 0;cursor:pointer" onclick="openThread('${t.id}')">
    <b>${esc(t.partner.name)}</b> — ${esc(t.item_title)} ${t.unread?`<span class="pill lost">${t.unread} new</span>`:""}
    <p class="muted">${esc(t.lastMessage?t.lastMessage.body:"No messages yet — click to start chatting")}</p></div>`).join("")||"<p class='muted'>No conversations yet. They open after a request is approved.</p>"}`;
}
async function openThread(id){
  $("#landing").classList.add("hidden"); $("#authView").classList.add("hidden"); $("#appView").classList.remove("hidden");
  setNav("messages");
  const d=await api("/api/threads/"+id);
  $("#main").innerHTML=`<button onclick="showApp('messages')">← All Messages</button>
  <div class="card" style="margin-top:12px">
    <h2>Chat with ${esc(d.partner.name)}</h2>
    <p class="muted">Regarding: <b>${esc(d.claim.item_title)}</b></p>
    <div class="chat" id="chat">${d.messages.length ? d.messages.map(x=>`<div class="bubble ${x.sender_id===me.id?"me":""}"><b>${esc(x.sender_name)}</b><br>${esc(x.body)}</div>`).join("") : "<p class='muted'>Conversation unlocked! Say hello and arrange a safe campus handover.</p>"}</div>
    <form class="row" style="margin-top:12px" onsubmit="event.preventDefault();sendMsg('${id}')">
      <input id="msg" placeholder="Type a message..." style="flex:1" autocomplete="off"/>
      <button type="submit" class="primary">Send</button>
    </form>
  </div>`;
  const chatEl=$("#chat");
  if(chatEl) chatEl.scrollTop=chatEl.scrollHeight;
  $("#msg")?.focus();
}
async function sendMsg(id){
  const input=$("#msg");
  const v=input.value;
  if(!v.trim())return;
  input.value="";
  await api("/api/threads/"+id+"/messages",{method:"POST",body:JSON.stringify({body:v})});
  openThread(id);
}
async function renderNotifs(m){
  const list=await api("/api/notifications");
  m.innerHTML=`<h1>Notifications</h1><button onclick="markRead()">Mark all read</button>${list.map(n=>`<div class="card" style="margin:10px 0;opacity:${n.seen?0.6:1}"><b>${esc(n.title)}</b><p class="muted">${esc(n.body)}</p></div>`).join("")||"<p class='muted'>No notifications.</p>"}`;
}
async function markRead(){ await api("/api/notifications/read",{method:"POST",body:"{}"}); showApp("notifications"); }

async function openItem(id){
  history.pushState({},"","/item/"+id);
  const it=await api("/api/items/"+id);
  const isOwner=me&&me.id===it.user_id;
  $("#landing").classList.add("hidden"); $("#authView").classList.add("hidden");
  if(me){ $("#appView").classList.remove("hidden"); setNav(null); $("#main").innerHTML=detailHtml(it,isOwner); }
  else { $("#appView").classList.add("hidden"); document.body.insertAdjacentHTML("beforeend",`<div id="pub" class="wrap">${detailHtml(it,false)}<p><a href="#" onclick="showAuth();return false">Sign in to contact owner</a></p></div>`); }
}
function detailHtml(it,isOwner){
  const statusPill=it.status==="returned"?`<span class="pill found">Returned</span>`:`<span class="pill active">Active</span>`;
  return `<button onclick="showApp('browse')">← Back to Browse</button>
  <div class="card" style="margin-top:12px">${it.image?`<img src="${esc(it.image)}" alt="${esc(it.title)}" style="width:100%;height:320px;object-fit:cover;border-radius:12px" onerror="this.remove()">`:""}
  <div class="tile-top"><span class="pill ${it.type}">${it.type}</span> ${statusPill}
  ${it.color?`<span class="color-tag"><span class="swatch" style="background:${COLOR_HEX[it.color]||"transparent"}"></span>${esc(it.color)}</span>`:""}</div>
  <h1>${esc(it.title)}</h1><p>${esc(it.description)}</p>
  <p class="muted">${esc(it.category)} · ${esc(it.location)} ${it.campus_area?"("+esc(it.campus_area)+")":""} · ${esc(it.occurred_on||"")}</p>
  <p class="muted">Reported by ${esc(it.owner_name)} (${esc(it.owner_role||"")})</p>
  <div class="row"><button onclick="copyLink('${it.id}')">Copy Link</button>
  ${isOwner?`<button onclick="markReturned('${it.id}')">Mark as Returned</button><button onclick="editItem('${it.id}')">Edit</button><button onclick="delItem('${it.id}')">Delete</button>`:""}
  </div>
  ${!isOwner&&it.status!=="returned"?`<div class="card" style="margin-top:12px"><h3>${it.type==="found"?"This is mine":"I found this"}</h3><p id="cErr" class="err"></p><p id="cOk" class="muted"></p>
    <textarea id="cMsg" rows="3" placeholder="Describe the item to verify ownership..." style="width:100%"></textarea>
    <input id="cProof" placeholder="Extra proof (optional)" style="width:100%;margin-top:8px"/>
    <button class="primary" id="cBtn" style="margin-top:8px" onclick="sendClaim('${it.id}')">Send verification request</button></div>`:""}
  ${isOwner&&it.claims?it.claims.map(c=>`<div class="card" style="margin-top:10px"><b>${esc(c.claimant_name)}</b> — <span class="pill ${c.status==="approved"?"found":"active"}">${esc(c.status)}</span><p>${esc(c.message)}</p>${c.status==="pending"?`<button class="primary" onclick="decide('${c.id}',true)">Approve</button> <button onclick="decide('${c.id}',false)">Decline</button>`:""}${c.status==="approved"?`<button class="primary" onclick="openThread('${c.id}')">Open chat</button>`:""}</div>`).join(""):""}
  ${it.suggestions&&it.suggestions.length?`<h2 style="margin-top:20px">Possible matches</h2><div class="grid">${it.suggestions.map(s=>tile(s)).join("")}</div>`:""}
  </div>`;
}
async function sendClaim(itemId){
  const btn=$("#cBtn"), msg=$("#cMsg").value.trim();
  if(!msg){ $("#cErr").textContent="Please describe the item first."; return; }
  btn.disabled=true; $("#cErr").textContent="";
  try{
    await api("/api/items/"+itemId+"/claim",{method:"POST",body:JSON.stringify({message:msg,proof:$("#cProof").value})});
    btn.textContent="Request sent ✓";
    $("#cMsg").value=""; $("#cProof").value="";
    $("#cOk").textContent="The owner will review your request — you'll get a notification once approved.";
  }catch(e){ $("#cErr").textContent=e.message; btn.disabled=false; }
}
async function markReturned(id){ await api("/api/items/"+id+"/returned",{method:"POST",body:"{}"}); openItem(id); }
async function delItem(id){ if(!confirm("Delete this report?"))return; await api("/api/items/"+id,{method:"DELETE"}); showApp("my"); }
async function editItem(id){
  const it=await api("/api/items/"+id);
  $("#main").innerHTML=`<h1>Edit listing</h1><div class="card form" style="max-width:640px">
  <input id="eTitle" value="${esc(it.title)}"/><textarea id="eDesc" rows="4">${esc(it.description)}</textarea>
  <select id="eCat">${CATS.map(c=>`<option ${c===it.category?"selected":""}>${c}</option>`).join("")}</select>
  <select id="eLoc">${SPOTS.map(c=>`<option ${c===it.location?"selected":""}>${c}</option>`).join("")}</select>
  <input id="eImg" value="${esc(it.image||"")}" placeholder="Image URL (optional)"/>
  <button class="primary" onclick="saveEdit('${id}')">Save changes</button></div>`;
}
async function saveEdit(id){
  await api("/api/items/"+id,{method:"PUT",body:JSON.stringify({title:$("#eTitle").value,description:$("#eDesc").value,category:$("#eCat").value,location:$("#eLoc").value,image:$("#eImg").value})});
  openItem(id);
}
function copyLink(id){ const u=location.origin+"/item/"+id; navigator.clipboard.writeText(u); alert("Copied: "+u); }

async function boot(){
  const d=await api("/api/me"); me=d.user;
  if(me){
    $("#sideName").textContent=me.name; $("#sideRole").textContent=me.role;
    $("#sideAvatar").textContent=me.name.split(" ").map(x=>x[0]).slice(0,2).join("").toUpperCase();
    const m=location.pathname.match(/^\/item\/(.+)$/);
    if(pending){ const go=pending; pending=null; go(); }
    else if(m) openItem(m[1]);
    else showApp("overview");
  } else {
    $("#landing").classList.remove("hidden");
    try{
      const s=await api("/api/stats");
      $("#stats").innerHTML=
        `<div><b>${s.total}</b><small>Reports on campus</small></div>`+
        `<div><b>${s.lost}</b><small>Lost</small></div>`+
        `<div><b>${s.found}</b><small>Found</small></div>`+
        (s.returned>0
          ?`<div><b>${s.returned}</b><small>Reunited 🎉</small></div>`
          :`<div><b>✨</b><small>Be our first reunion</small></div>`);
      const items=await api("/api/items");
      $("#recentGrid").innerHTML=items.slice(0,6).map(it=>tile(it)).join("")||"<p class='muted'>No listings yet — be the first to post.</p>";
    }catch(e){ $("#recentGrid").innerHTML="<p class='muted'>Couldn't load listings right now.</p>"; }
    const m=location.pathname.match(/^\/item\/(.+)$/);
    if(m) openItem(m[1]);
  }
}
boot();