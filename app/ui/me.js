// Child 'My settings' (/me): ONLY options about this child and this phone. Server enforces it (/api/alerts/mine, children only).
// Add future child-safe options by pushing another {id, render, bind} into SECTIONS.
(()=>{"use strict";
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const key=s=>{s=s.replace(/-/g,"+").replace(/_/g,"/");const r=atob(s+"===".slice((s.length+3)%4));return Uint8Array.from(r,c=>c.charCodeAt(0))};
const supported=()=>"serviceWorker"in navigator&&"PushManager"in window&&"Notification"in window;
const sameKey=(sub,pk)=>{try{const a=new Uint8Array(sub.options.applicationServerKey||[]),b=key(pk);return a.length===b.length&&a.every((x,i)=>x===b[i])}catch{return true}};
let A=null,msg="",stale=false;
const LL=v=>v==null?"Off":v>=60?"1 hour before":v+" minutes before";
const alertsSection={id:"mealerts",render(){if(!A)return`<div class="card" id="mealerts">Loading…</div>`;
  if(A.locked)return`<div class="card" id="mealerts"><div class="h">Alerts on this phone</div><p class="note">Phone alerts for kids are turned off for now. Ask a guardian.</p></div>`;
  return`<div class="card set" id="mealerts"><div class="h">Alerts on this phone</div>
  <p class="mut">Reminders for your own chores. They vibrate this phone.</p>
  <div class="row" style="gap:8px;flex-wrap:wrap;margin:8px 0"><button class="seg P" id="meenable">${stale?"Turn alerts back on":A.mySubscriptions?"Alerts on for this phone ✓ (tap to refresh)":"Enable alerts on this phone"}</button><button class="seg off" id="metest">Send test alert</button></div>
  ${msg?`<div class="mut" id="memsg" role="status">${esc(msg)}</div>`:""}
  <label><span>Heads-up before a chore is due</span><select id="melead">${A.leads.map(v=>`<option value="${v==null?"none":v}" ${(A.headsUp?A.leadMin:null)===v?"selected":""}>${LL(v)}</option>`).join("")}</select></label>
  <label><span>Overdue alert</span><input type="checkbox" id="meover" ${A.overdue?"checked":""}></label>
  <label><span>Minutes after the due time</span><input type="number" id="meovermin" min="0" max="120" step="5" value="${esc(A.overdueMin)}"></label>
  <button class="save" id="mesave" style="margin-top:8px">Save my reminders</button></div>`}};
const SECTIONS=[alertsSection];
function draw(){const el=document.getElementById("mesections");if(el)el.innerHTML=SECTIONS.map(x=>x.render()).join("")}
async function load(){const r=await fetch("/api/alerts/mine",{cache:"no-store"});A=r.ok?await r.json():{locked:true};draw();
  try{if(supported()&&A.publicKey){const reg=await navigator.serviceWorker.getRegistration();const sub=reg&&await reg.pushManager.getSubscription();if(sub&&(!sameKey(sub,A.publicKey)||!A.mySubscriptions)){stale=true;msg="Alerts need to be turned back on for this phone.";draw()}}}catch{}}
async function enable(){
  if(!supported()){msg="This browser can't show alerts. On Android use Chrome; on iPhone add the app to the Home Screen first.";return draw()}
  const perm=await Notification.requestPermission();if(perm!=="granted"){msg="Notifications are blocked. Allow them in the browser's site settings, then tap again.";return draw()}
  const reg=await navigator.serviceWorker.register("/sw.js").then(()=>navigator.serviceWorker.ready);
  let sub=await reg.pushManager.getSubscription();if(sub&&!sameKey(sub,A.publicKey)){try{await sub.unsubscribe()}catch{}sub=null}
  if(!sub)sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key(A.publicKey)});
  const r=await fetch("/api/alerts/subscribe",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(sub.toJSON())});const j=await r.json().catch(()=>({}));
  if(r.ok)stale=false;msg=r.ok?"Alerts are on for this phone.":(j.error||"Couldn't turn alerts on");await load();if(r.ok)msg="Alerts are on for this phone.";draw()}
document.addEventListener("click",async e=>{const t=e.target;if(!t.closest||!t.closest("#mealerts"))return;
  if(t.id==="meenable"){try{await enable()}catch(err){msg="Couldn't turn alerts on: "+(err&&err.message||err);draw()}}
  else if(t.id==="metest"){const r=await fetch("/api/alerts/test",{method:"POST"});const j=await r.json().catch(()=>({}));msg=r.ok?"Test alert sent.":(j.error||"Test failed");draw()}
  else if(t.id==="mesave"){const lv=document.getElementById("melead").value,b={headsUp:lv!=="none",leadMin:lv==="none"?(A.leadMin??null):+lv,overdue:document.getElementById("meover").checked,overdueMin:Math.round(+document.getElementById("meovermin").value||0)};
    if(lv==="none")b.leadMin=null;
    const r=await fetch("/api/alerts/mine",{method:"PUT",headers:{"content-type":"application/json"},body:JSON.stringify(b)});const j=await r.json().catch(()=>({}));
    if(r.ok){A={...A,...j};msg="Saved ✓"}else msg=j.error||"Couldn't save";draw()}});
load();
})();
