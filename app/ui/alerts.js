// Phone alerts card on /settings. Built-in Web Push only; no third-party SDK.
(()=>{"use strict";
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const toast=m=>(window.ChoresApp&&window.ChoresApp.toast?window.ChoresApp.toast(m):alert(m));
let D=null,msg="";
const box=()=>{let b=document.getElementById("alertsbox");if(!b){b=document.createElement("section");b.id="alertsbox";b.style.cssText="padding:0 12px 24px;max-width:720px;margin:auto";const a=document.getElementById("app");a.parentNode.insertBefore(b,a.nextSibling)}return b};
const key=s=>{s=s.replace(/-/g,"+").replace(/_/g,"/");const r=atob(s+"===".slice((s.length+3)%4));return Uint8Array.from(r,c=>c.charCodeAt(0))};
const supported=()=>"serviceWorker"in navigator&&"PushManager"in window&&"Notification"in window;
function draw(){if(!D)return;const s=D.settings,L=D.childLocked;
  const lead=[["none","No heads-up"],[5,"5 minutes"],[10,"10 minutes"],[15,"15 minutes"],[30,"30 minutes"],[60,"1 hour"]];
  const tg=(attr,on,dis)=>`<input type="checkbox" ${attr} ${on?"checked":""} ${dis?"disabled":""}>`;
  box().innerHTML=`<div class="card set" id="alerts"><div class="h">Phone alerts</div>
  <p class="mut">Text-only alerts that vibrate your phone. One alert per chore per day. Tap one to open the app.</p>
  <div class="row" style="gap:8px;flex-wrap:wrap;margin:8px 0"><button class="seg P" id="alenable">${D.stale?"Turn alerts back on":D.mySubscriptions?"Alerts on for this phone ✓ (tap to refresh)":"Enable alerts on this phone"}</button><button class="seg off" id="altest">Send test alert</button></div>
  ${msg?`<div class="mut" id="almsg" role="status">${esc(msg)}</div>`:""}
  <label><span>Heads-up before a chore is due</span><select id="allead">${lead.map(([v,l])=>`<option value="${v}" ${(s.leadMin==null?"none":s.leadMin)==v?"selected":""}>${l}</option>`).join("")}</select></label>
  <label><span>Grace period after the due time (minutes)</span><input type="number" id="algrace" min="0" max="120" step="5" value="${s.graceMin}"></label>
  <label><span>Quiet hours (no alerts)</span>${tg('id="alquiet"',s.quiet.enabled)}</label>
  <div class="row" style="gap:8px"><label><span>From</span><input type="time" id="alqs" value="${esc(s.quiet.start)}"></label><label><span>To</span><input type="time" id="alqe" value="${esc(s.quiet.end)}"></label></div>
  <div class="h" style="margin-top:12px">Who gets alerts</div>
  ${D.guardians.map(g=>`<label><span>${esc(g.name)}: overdue chores (whole household)</span>${tg(`data-alg="${esc(g.email)}"`,!(g.email in s.guardianOverdue)||s.guardianOverdue[g.email])}</label>`).join("")}
  ${D.children.map(c=>`<label><span>${esc(c.name)}: heads-ups for own chores${L?" (locked)":""}</span>${tg(`data-alh="${esc(c.id)}"`,!L&&s.childHeadsUp[c.id],L)}</label>
  <label><span>${esc(c.name)}: overdue for own chores${L?" (locked)":""}</span>${tg(`data-alo="${esc(c.id)}"`,!L&&s.childOverdue[c.id],L)}</label>
  ${(s.childPrefs||{})[c.id]?`<div class="mut" data-alpref="${esc(c.id)}">${esc(c.name)}'s own timing (set in their My settings): heads-up ${s.childPrefs[c.id].leadMin==null?"off":s.childPrefs[c.id].leadMin+" min before"}, overdue alert ${s.childPrefs[c.id].overdueMin} min after the due time.</div>`:""}`).join("")}
  ${L?`<div class="note" id="allocked">Alerts for children are locked off. Turning them on needs a separate approved step tied to the child's own sign-in access.</div>`:""}
  <button class="save" id="alsave" style="margin-top:10px">Save alert settings</button></div>`}
function collect(){const s=JSON.parse(JSON.stringify(D.settings)),q=id=>document.getElementById(id);
  s.leadMin=q("allead").value==="none"?null:+q("allead").value;s.graceMin=Math.round(+q("algrace").value||0);
  s.quiet={enabled:q("alquiet").checked,start:q("alqs").value||"21:30",end:q("alqe").value||"07:00"};
  s.guardianOverdue={};document.querySelectorAll("[data-alg]").forEach(i=>s.guardianOverdue[i.dataset.alg]=i.checked);
  s.childHeadsUp={};document.querySelectorAll("[data-alh]").forEach(i=>s.childHeadsUp[i.dataset.alh]=i.checked&&!i.disabled);
  s.childOverdue={};document.querySelectorAll("[data-alo]").forEach(i=>s.childOverdue[i.dataset.alo]=i.checked&&!i.disabled);return s}
async function enable(){
  if(!supported()){msg="This browser can't show alerts. On Android use Chrome; on iPhone add the app to the Home Screen first.";draw();return}
  if(!D.publicKey){msg="Alerts aren't set up on the server yet.";draw();return}
  const perm=await Notification.requestPermission();if(perm!=="granted"){msg="Notifications are blocked for this site. Allow them in the browser's site settings, then tap again.";draw();return}
  const reg=await navigator.serviceWorker.register("/sw.js").then(()=>navigator.serviceWorker.ready);
  let sub=await reg.pushManager.getSubscription();if(sub&&!sameKey(sub)){try{await sub.unsubscribe()}catch{}sub=null}if(!sub)sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key(D.publicKey)});
  const r=await fetch("/api/alerts/subscribe",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(sub.toJSON())});const j=await r.json().catch(()=>({}));
  if(r.ok)D.stale=false;msg=r.ok?"Alerts are on for this phone.":(j.error||"Couldn't turn alerts on ("+r.status+")");await load()}
// Key rotation (Oct 24 2026): a browser subscription made with an old server key can't receive pushes. Detect it and ask to turn alerts back on.
function sameKey(sub){try{const a=new Uint8Array(sub.options.applicationServerKey||[]),b=key(D.publicKey);return a.length===b.length&&a.every((x,i)=>x===b[i])}catch{return true}}
async function staleCheck(){try{if(!supported()||!D.publicKey)return;const reg=await navigator.serviceWorker.getRegistration();const sub=reg&&await reg.pushManager.getSubscription();
  if(sub&&(!sameKey(sub)||!D.mySubscriptions)){msg="Alerts were reset for security. Tap “Turn alerts back on” to re-enable them on this phone.";D.stale=true;draw()}}catch{}}
async function load(){const r=await fetch("/api/alerts");if(!r.ok){box().innerHTML="";return}D=await r.json();if(!D.settings){box().innerHTML="";return}draw();staleCheck()}
document.addEventListener("click",async e=>{const t=e.target;if(!t.closest||!t.closest("#alerts"))return;
  if(t.id==="alenable"){try{await enable()}catch(err){msg="Couldn't turn alerts on: "+(err&&err.message||err);draw()}}
  else if(t.id==="altest"){const r=await fetch("/api/alerts/test",{method:"POST"});const j=await r.json().catch(()=>({}));msg=r.ok?`Test alert sent to ${j.sent} device(s).`:(j.error||"Test failed ("+r.status+")");draw()}
  else if(t.id==="alsave"){const r=await fetch("/api/alerts",{method:"PUT",headers:{"content-type":"application/json"},body:JSON.stringify({settings:collect()})});const j=await r.json().catch(()=>({}));
    if(r.ok){D.settings=j.settings;msg="Alert settings saved.";toast("Saved ✓")}else msg=j.error||"Couldn't save";draw()}});
window.ChoresAlerts={load};load();
})();
