(()=>{"use strict";
// Room/chore display names go through ChoreLib.roomLabel so a room type never shows twice.
const dn=(s)=>window.ChoreLib&&window.ChoreLib.roomLabel?window.ChoreLib.roomLabel(String(s||""),""):String(s||"");
const D=["Sun","Mon","Tue","Wed","Thu","Fri","Sat"],DL=["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];
const BASE=location.pathname.startsWith("/k/")?"/k":location.pathname==="/kid"||location.pathname.startsWith("/kid/")?"/kid":"";
const KIDP=BASE==="/kid"; // child PIN session (no Access); only /kid/* routes
const Q=new URLSearchParams(location.search),KIOSK=BASE==="/k"||Q.get("kiosk")==="1",SETTINGS=location.pathname==="/settings",SETUP=location.pathname==="/setup",HELPP=location.pathname==="/help",MEP=location.pathname==="/me"||location.pathname==="/kid/me";
const APP_V=(document.currentScript&&new URL(document.currentScript.src).searchParams.get("v"))||"";
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
// Daily board shows only chores due that day; a group header appears only above due members
const DUE=cells=>window.ChoreLib&&window.ChoreLib.dueIdx?window.ChoreLib.dueIdx(cells):(cells||[]).map((v,i)=>v==="N/A"?-1:i).filter(i=>i>=0);
const cls=v=>v==="P"?"P":v==="F"?"F":v==="E"?"E":v==="R"?"R":v==="N/A"?"x":"N";
const sym={P:"✓",F:"✗",E:"–",R:"⏳",x:"·",N:"○"};
const GROUPL={Morning:"🌅 Morning",Afternoon:"🎒 After school",Evening:"🌆 Evening",Bedtime:"🌙 Bedtime",Anytime:"Any time"};
const t12=t=>{if(!t)return"";let[h,m]=t.split(":").map(Number);return `${h%12||12}:${String(m).padStart(2,"0")} ${h<12?"AM":"PM"}`};
const tf=new Intl.DateTimeFormat("en-US",{timeZone:"America/New_York",weekday:"short",hour:"numeric",minute:"2-digit"});
const tOnly=new Intl.DateTimeFormat("en-US",{timeZone:"America/New_York",hour:"numeric",minute:"2-digit"});
const fmtTs=ts=>{try{return tf.format(new Date(ts)).replace(",","")}catch{return ts}};
const md=s=>new Date(s+"T12:00:00Z").toLocaleDateString("en-US",{month:"short",day:"numeric",timeZone:"UTC"});
const addD=(s,n)=>new Date(Date.parse(s+"T00:00:00Z")+n*864e5).toISOString().slice(0,10);
const left=ms=>ms<=0?"time's up":ms>=864e5?`${Math.floor(ms/864e5)}d ${Math.floor(ms%864e5/36e5)}h`:`${Math.floor(ms/36e5)}h ${Math.floor(ms%36e5/6e4)}m`;
const LS={get:(k,d)=>{try{const v=localStorage.getItem(k);return v==null?d:JSON.parse(v)}catch{return d}},set:(k,v)=>{try{localStorage.setItem(k,JSON.stringify(v))}catch{}}};
const RM=matchMedia("(prefers-reduced-motion: reduce)");
const CHQ=Q.get("child")||"",ALL=KIOSK&&CHQ==="all";
let CH=CHQ&&!ALL?CHQ:(()=>{try{return JSON.parse(localStorage.getItem("child"))||""}catch{return""}})();
if(CH)document.cookie="child="+encodeURIComponent(CH)+";path=/;samesite=lax";
let S=null,ALLS=null,week=Q.get("week")||"",sel=null,loadedAt=Date.now(),offline=!navigator.onLine,lastSync=LS.get("lastSync",null),updateReady=false;
if(KIOSK)document.body.classList.add("kiosk");
// Top navigation, modeled on the workout app: sticky bar, equal-width tabs, active tab underlined.
// Guardians: Board, Settings, Setup, Help, Kiosk. Child view: Board, Help. Kiosk: Today + Exit kiosk (no guardian settings).
const NAVK="navRole";let RVN=0,RV=[];
function navItems(role){
  if(KIOSK)return[["today",location.pathname+location.search,"Today"],["home","/","Exit kiosk"]];
  if(KIDP)return[["home","/kid/","My chores"],["me","/kid/me","My settings"],["signout","#signout","Sign out"]];
  if(role==="writer")return[["home","/",RVN?`Board <span class="rvb" id="rvbadge" aria-label="${RVN} to review">${RVN}</span>`:"Board"],["settings","/settings","Settings"],["help","/help","Help"],["kiosk","/?kiosk=1","Kiosk"]];
  if(role==="child")return[["home","/","Board"],["me","/me","My settings"],["help","/help","Help"]];
  return[["home","/","Board"],["help","/help","Help"]];
}
function drawNav(role){
  let n=document.getElementById("topnav");if(!n){n=document.createElement("nav");n.id="topnav";n.setAttribute("aria-label","Sections");document.body.insertBefore(n,document.getElementById("app"))}
  const cur=KIOSK?"today":SETTINGS||SETUP?"settings":HELPP?"help":"home";
  n.dataset.role=KIOSK?"kiosk":role==="writer"?"writer":"child";
  n.innerHTML=navItems(role).map(([k,h,l])=>`<a href="${esc(h)}" data-nav="${k}" class="${k===cur?"on":""}"${k===cur?' aria-current="page"':""}>${l}</a>`).join("");
}
function setNavRole(role){try{localStorage.setItem(NAVK,role)}catch{}drawNav(role)}
drawNav((()=>{if(SETTINGS||SETUP)return"writer";try{return localStorage.getItem(NAVK)||"reader"}catch{return"reader"}})());
// ---------- theme + kiosk dim ----------
const mq=matchMedia("(prefers-color-scheme: dark)");
const pref=()=>{const t=KIOSK&&(Q.get("theme")||(S&&S.kiosk&&S.kiosk.theme));if(t&&/^(light|dark|auto)$/.test(t))return t==="auto"?"system":t;return LS.get("theme","system")};
function applyTheme(){const p=pref(),r=p==="system"?(mq.matches?"dark":"light"):p;document.documentElement.dataset.theme=r;const m=document.querySelector('meta[name=theme-color]');if(m)m.content=r==="dark"?"#17131c":"#c2412f"}
mq.addEventListener("change",()=>{applyTheme();draw()});applyTheme();
function themeSel(){const p=pref();return `<div class="theme" role="group" aria-label="Colour theme">${[["system","Match phone"],["light","Light"],["dark","Dark"]].map(([t,l])=>`<button class="${p===t?"on":""}" data-theme="${t}" aria-pressed="${p===t}">${l}</button>`).join("")}</div>`}
function dimNow(){if(!KIOSK)return false;const d=Q.get("dim"),k=S&&S.kiosk;if(d==="0")return false;if(d==="force")return true;
  let a=21,b=6;const m=/^(\d{1,2})-(\d{1,2})$/.exec(d||"");if(m){a=+m[1];b=+m[2]}else if(k){if(!k.dim&&!d)return false;a=k.dimStart;b=k.dimEnd}
  const h=new Date().getHours();return a>b?(h>=a||h<b):(h>=a&&h<b)}
function applyDim(){document.body.classList.toggle("dim",dimNow())}
if(KIOSK)setInterval(applyDim,60000);
// ---------- data ----------
async function loadAll(){const r0=await fetch(BASE+"/api/state",{cache:"no-store"});const s0=await r0.json();const kids=(s0.household&&s0.household.children)||[];
  ALLS=await Promise.all(kids.map(c=>fetch(BASE+"/api/state?child="+encodeURIComponent(c.id)+(week?"&week="+week:""),{cache:"no-store"}).then(r=>r.json())));S=ALLS[0]||s0;if(!sel||(!S.days.some(d=>d.date===sel)&&!offSeason(sel)))sel=S.today;applyTheme();applyDim();draw()}
async function load(){if(SETUP)return; // the interview owns this page; background refreshes must never replace it
  if(ALL){try{await loadAll()}catch{}return}try{const r=await fetch(BASE+"/api/state"+(week?"?week="+week:""),{cache:"no-store",credentials:"same-origin"});
  if(r.redirected||r.type==="opaqueredirect"||r.status===401){location.reload();return}
  if(!r.ok){if(!S)render(`<div class="card"><b>Can't load (${r.status}).</b><div class="mut">${r.status===403?"This account isn't on the family list.":"Try again in a moment."}</div></div>`);return}
  const J=await r.json();if(J&&J.me&&J.me.role==="writer"){RVN=J.reviewCount||0;loadReview()}if(J&&J.me&&J.me.role)setNavRole(J.me.role);if(J.setupNeeded){if(J.me&&J.me.role==="writer"){render(recoveryCard());if(!SETTINGS&&!hasDraft())location.href="/setup"}else render(`<div class="card"><b>Not set up yet.</b><div class="mut">A guardian needs to finish the setup interview first.</div></div>`);return}
  if(J.setupStage==="people"){render(J.me&&J.me.role==="writer"?`<div class="hl"><a href="/help" class="helpl">? Help</a></div><div class="card wiz" id="continue"><div class="wstep">${esc(J.household.name)}</div><h1>Hi ${esc(J.me.name)} 👋</h1><p>People are saved: ${(J.household.children||[]).map(c=>esc(c.name)).join(", ")}.</p><p class="mut">Next: chores, schedule and the optional allowance. Any guardian can do this part.</p><a class="save" href="/setup" id="contsetup" style="display:block;text-align:center">Continue setup</a></div>`:`<div class="card"><b>Setup in progress.</b><div class="mut">A guardian is still adding chores.</div></div>`);return}
  S=J;if(S.child&&S.child.id!==CH){CH=S.child.id}loadedAt=Date.now();offline=false;lastSync=new Date().toISOString();LS.set("lastSync",lastSync);if(!week)LS.set("lastState",S);
  applyQueuedLocally();if(S.version&&APP_V&&S.version!==APP_V)updateReady=true;
  if(!sel||(!S.days.some(d=>d.date===sel)&&!offSeason(sel)))sel=S.days.some(d=>d.date===S.today)||offSeason(S.today)?S.today:S.days[0].date;
  if(KIOSK){applyTheme();applyDim()}draw();celebrate()}
  catch(e){offline=true;if(!S){S=LS.get("lastState",null);if(S){sel=sel||S.today;applyQueuedLocally()}}if(S)draw();else render('<div class="card">You\'re offline and nothing is saved on this device yet. It will load when you reconnect.</div>')}}
// Due time: inline on wide screens / kiosk; on narrow screens a small clock that reveals the time on hover, focus or tap.
function dueTag(t){return `<span class="due" tabindex="0" role="button" aria-label="Due ${t12(t)}" title="Due ${t12(t)}"><span class="dueic" aria-hidden="true">⏰</span><span class="duet">due ${t12(t)}</span></span>`}
document.addEventListener("click",e=>{const t=e.target.closest&&e.target.closest(".due");if(!t)return;e.preventDefault();e.stopPropagation();document.querySelectorAll(".due.show").forEach(x=>{if(x!==t)x.classList.remove("show")});t.classList.toggle("show")},true);
function render(h){document.getElementById("app").innerHTML=h;verLine()}
// Visible build number (Settings, Help, My settings) so anyone can tell which version this phone is running.
function verLine(){if(!(SETTINGS||HELPP||MEP))return;let v=document.getElementById("appver");if(!v){v=document.createElement("div");v.id="appver";v.className="mut";if(SETTINGS){v.style.cssText="text-align:center;font-size:12px;padding:6px 0 2px";document.body.insertBefore(v,document.getElementById("app"))}else{v.style.cssText="text-align:center;font-size:12px;padding:16px 0 28px";document.body.appendChild(v)}}v.textContent="App version "+(APP_V||"?")}
// ---------- offline queue ----------
const queue=window.MarkQueue.create(localStorage,async m=>{try{const r=await fetch("/api/mark"+(m.child?"?child="+encodeURIComponent(m.child):""),{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(m)});
  if(r.ok)return{ok:true};if(r.status===401||r.status===429||r.status>=500||r.redirected)return{ok:false,retry:true};const j=await r.json().catch(()=>({}));return{ok:false,retry:false,error:j.message||j.error||("error "+r.status)}}catch{return{ok:false,retry:true}}});
const CODE={Pass:"P",Fail:"F",Excused:"E"};
function applyQueuedLocally(){if(!S)return;for(const m of queue.list()){if(m.child&&S.child&&m.child!==S.child.id)continue;const d=S.days.find(x=>x.date===m.date),i=S.chores.findIndex(c=>c.name===m.group);if(d&&i>=0&&CODE[m.status])d.cells[i]=CODE[m.status]}}
async function sync(){if(!queue.size())return;const r=await queue.flush();if(r.dropped.length)toast("Couldn't save: "+r.dropped.map(x=>x.error).join(", "));if(r.sent)await load();else draw()}
function mark(m){if(S&&S.child)m.child=S.child.id;queue.add(m);applyQueuedLocally();draw();sync().then(()=>{if(queue.size())toast(offline?"Saved on this phone. Will sync when you're back online.":"Will retry saving shortly.");else toast("Saved ✓")})}
addEventListener("online",()=>{offline=false;sync().then(load)});addEventListener("offline",()=>{offline=true;draw()});
// ---------- pieces ----------
const isWriter=()=>S&&S.me.role==="writer";
const isChild=()=>S&&S.me.role==="child";
// ---------- day navigation (child sign-in + day nav, Oct 24 2026): ‹ Previous day · Today · Next day › ----------
// Past days = read-only history (done / missed). Future days = read-only preview. Before the season start: "hasn't started".
const SEA=()=>(S&&S.season)||{start:"0000-01-01",end:"9999-12-31"};
const offSeason=d=>!!S&&(d<SEA().start||d>SEA().end);
const wkOf=d=>addD(d,-new Date(d+"T12:00:00Z").getUTCDay());
const when=d=>!S?"":d<S.today?"past":d>S.today?"future":"today";
function goDay(t){if(!S)return;sel=t;if(S.days.some(x=>x.date===t)||offSeason(t)){draw();return}week=wkOf(t);load()}
function stepDay(n){if(!S)return;goDay(n===0?S.today:addD(sel||S.today,n))}
function dayNav(){if(!S||!sel)return"";const w=when(sel),lab=sel===S.today?"Today":`${DL[new Date(sel+"T12:00:00Z").getUTCDay()]}, ${md(sel)}`;
  const tag=offSeason(sel)?(sel<SEA().start?"Season hasn't started":"Season over"):w==="past"?"History · read-only":w==="future"?"Preview · read-only":"";
  return `<div class="card daynav" id="daynav" role="group" aria-label="Choose a day"><button class="nav" data-dnav="-1" aria-label="Previous day">‹ Prev</button><div class="dnl"><b>${esc(lab)}</b>${tag?`<div class="mut dtag ${w}">${tag}</div>`:""}</div>${sel===S.today?"":`<button class="nav tbtn" data-dnav="0" aria-label="Back to today">Today</button>`}<button class="nav" data-dnav="1" aria-label="Next day">Next ›</button></div>`}
function offSeasonCard(date){const st=SEA().start;return date<st?`<div class="card offs" id="offseason"><div class="h">${md(date)}</div><b>The chore season hasn't started yet.</b><div class="mut">It starts ${DL[new Date(st+"T12:00:00Z").getUTCDay()]}, ${md(st)}. Tap Next › to preview the first day's chores.</div></div>`:`<div class="card offs" id="offseason"><div class="h">${md(date)}</div><b>The chore season is over.</b><div class="mut">The last day was ${md(SEA().end)}.</div></div>`}
const PARENT=()=>!KIOSK&&!SETTINGS&&isWriter()&&Q.get("view")!=="child";
function badge(v){if(v==="R")return["R","Waiting for review"];if(v==="P")return["P","Done"];if(v==="F")return["F","Needs redo"];if(v==="E")return["E","Excused"];if(v==="N/A")return["x","Not today"];return["N","Pending"]}
function dayLeftMs(){if(!S)return 0;return Date.parse(S.today+"T23:59:59Z")-Date.parse(S.now+":00Z")-(Date.now()-loadedAt)}
function summary(big){const w=S.week,max=w.weekly+(S.rules.bonus.enabled?S.rules.bonus.amount:0),pct=Math.min(100,w.payout/max*100),base=Math.min(100,w.weekly/max*100);
  const misses=w.misses===1?"1 miss":w.misses+" misses";
  if(!MONEY())return `<section class="card hero${big?" big":""}" aria-label="This week's summary"><div class="row sp"><div class="hl">${w.practice?"⭐ Practice week":"This week"}</div></div><div class="money">${misses}</div><div class="pills"><button class="pill" data-fly="tally">Week tally</button></div></section>`;
  return `<section class="card hero${big?" big":""}" aria-label="This week's summary"><div class="row sp"><div class="hl">${w.practice?"⭐ Practice week":"This week's allowance"}</div></div>
  <div class="money">${$M()}${w.payout} <span>of ${$M()}${w.weekly}${w.bonus?" + bonus":""}</span></div>
  <div class="bar big" role="progressbar" aria-valuenow="${w.payout}" aria-valuemin="0" aria-valuemax="${max}" aria-label="Allowance so far"><i style="width:${pct}%"></i><b style="left:${base}%"></b></div>
  <div class="pills"><button class="pill" data-fly="misses">${w.practice?misses+" (no money off)":misses+" · −$"+w.deduction}</button><button class="pill" data-fly="tally">Week tally</button>${w.pending?`<span class="pill pendp" id="pendpill">⏳ ${w.pending} waiting for review</span>`:""}</div></section>`}
function newThisWeek(){const n=S.newThisWeek||[];if(!n.length)return"";return `<div class="card new"><div class="h">New this week</div>${n.map(x=>`<div>• ${esc(x)}</div>`).join("")}</div>`}
function syncLine(){const q=queue.size();return `<div class="sync${offline?" off":""}" role="status">${offline?"<b>You're offline.</b> Showing what was saved on this device. ":""}${lastSync?`Last synced at ${tOnly.format(new Date(lastSync))}`:"Not synced yet"}${q?` · ${q} change${q>1?"s":""} waiting to sync`:""}</div>`}
function banner(){return closingBar()+(KIOSK||KIDP?"":`<div class="hl"><a href="/help" class="helpl">? Help</a></div>`)+(updateReady?`<button class="update" id="upd">Update ready, tap to reload</button>`:"")}
const CN=()=>esc(S&&S.child?S.child.name:"your child");
const MONEY=()=>!S||S.allowance!==false;
function switcher(){const k=S&&S.household&&S.household.children||[];if(k.length<2)return"";return `<label class="kidsw"><span class="mut">Child</span><select id="kidsel" aria-label="Choose child">${k.map(c=>`<option value="${esc(c.id)}" ${S.child&&S.child.id===c.id?"selected":""}>${esc(c.name)}</option>`).join("")}</select></label>`}
async function pinOk(id){const k=(S&&S.kids||[]).find(x=>x.id===id);if(!KIOSK||!k||!k.hasPin)return true;const pin=prompt(`PIN for ${k.name}`);if(pin==null)return false;
  const r=await fetch(BASE+"/api/kids/"+encodeURIComponent(id)+"/pin/verify",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({pin})});const j=await r.json().catch(()=>({}));if(!r.ok)toast(j.error||"Wrong PIN");return r.ok}
function pickChild(id){CH=id;try{localStorage.setItem("child",JSON.stringify(id))}catch{}document.cookie="child="+encodeURIComponent(id)+";path=/;samesite=lax";const u=new URL(location.href);u.searchParams.delete("child");history.replaceState(null,"",u);S=null;sel=null;if(SETTINGS&&window.reloadSettings)window.reloadSettings();load()}
document.addEventListener("change",async e=>{if(e.target.id==="kidsel"){const v=e.target.value;if(await pinOk(v))pickChild(v);else e.target.value=S.child.id}});
function strip(){let h=`<div class="card"><div class="row sp" style="margin-bottom:6px"><button class="nav" data-wk="-1" aria-label="Previous week">‹</button><div class="h" style="margin:0">Week of ${md(S.weekStart)} – ${md(addD(S.weekStart,6))}</div><button class="nav" data-wk="1" aria-label="Next week">›</button></div><div class="row sp">`;
  for(const d of S.days)h+=`<button class="day${d.date===sel?" sel":""}" data-day="${d.date}" aria-label="${DL[d.dow]} ${md(d.date)}"><div style="font-weight:900;font-size:13px">${D[d.dow]}</div><div class="mut">${+d.date.slice(8)}</div><div class="dots">${d.cells.map(v=>`<span class="dot ${cls(v)}"></span>`).join("")}</div></button>`;
  return h+`</div><div class="mut" style="font-size:11px;margin-top:4px">Filled teal = done · coral = needs redo · yellow = excused · grey = not today · outline = not done yet · ⏳ = waiting for review</div></div>`}
function choreCards(date){const d=S.days.find(x=>x.date===date);const parent=PARENT(),w=when(date);
  if(!d)return offSeasonCard(date);
  const canMark=w==="today"||(w==="past"&&parent); // guardians can still correct past days (server lock rules apply); nobody marks ahead
  let h=`<div class="h" style="margin:6px 4px 8px">${date===S.today?"Today":DL[d.dow]} · ${md(date)}${d.exception?` · Skip day: ${esc(d.exception)}`:""}</div>${w==="future"?`<div class="mut note" id="previewnote">Preview: the chores scheduled for ${md(date)}.</div>`:w==="past"&&!parent?`<div class="mut note" id="histnote">History: what was done or missed on ${md(date)}.</div>`:""}`;
  const due=DUE(d.cells);if(!due.length)h+=`<div class="card mut" id="nodue">No chores ${date===S.today?"today":"on this day"}.</div>`;
  let grp=null;due.forEach(i=>{const c=S.chores[i],v=d.cells[i],[bc,bl]=w==="past"&&(v===""||v==null)?["F","Missed"]:w==="future"&&(v===""||v==null)?["N","Scheduled"]:badge(v),closed=LS.get("closed:"+date,{})[c.name];
    if(c.group&&c.group!==grp){grp=c.group;h+=`<div class="grph">${GROUPL[grp]||esc(grp)}</div>`}
    const btn=(st,l,k)=>`<button class="seg ${v===k?cls(k):"off"}" data-mark="${esc(c.name)}" data-st="${st}">${l}</button>`;
    h+=`<details class="card chore" data-chore="${esc(c.name)}" ${closed||v==="N/A"?"":"open"}><summary><span class="cname">${esc(dn(c.chore||c.name))}${c.time?` <small class="stime">${t12(c.time)}</small>`:""}${!c.time&&d.due&&d.due[i]?dueTag(d.due[i]):""}</span><span class="badge ${bc}">${bl}</span></summary><div class="cbody">
    ${(c.checklist||[]).length?`<div class="chk"><b>Checklist</b> <span class="mut">(a guide; one check-off for the whole job)</span><ul>${c.checklist.map(x=>`<li>${esc(x)}</li>`).join("")}</ul></div>`:""}${c.howTo?`<div><b>How to:</b> ${esc(c.howTo)}</div>`:""}${c.deadline?`<div><b>Deadline:</b> ${esc(c.deadline)}</div>`:""}${c.note?`<div class="pnote"><b>Note from guardians:</b> ${esc(c.note)}</div>`:""}
    ${sentNote(date,c.name,v)}${v==="R"?pendNote(date,c.name,parent):""}
    ${v==="N/A"?`<div class="mut">Doesn't count ${w==="today"?"today":"this day"}.</div>`:(parent?v==="R":false)?rvBtns(S.child.id,date,c.name):!canMark&&!(isChild()&&w==="today")?"":parent?`<div class="segs">${btn("Pass","Done","P")}${btn("Fail","Needs redo","F")}${btn("Excused","Excused","E")}</div>`:isChild()&&w==="today"?kidBtns(c.name,v):""}
    </div></details>`});
  return h}
// ---------- child check-off with guardian review ----------
const revOf=(date,g)=>(S.reviews||[]).find(r=>r.date===date&&r.group===g);
function sentNote(date,g,v){const r=revOf(date,g);return r&&r.state==="sentback"&&v!=="P"&&v!=="R"?`<div class="pnote sentback" id="sb-${esc(g)}"><b>Sent back by ${esc(r.byName||r.by)}:</b> ${r.note?esc(r.note):"Please take another look."}</div>`:""}
function pendNote(date,g,parent){const r=revOf(date,g);return `<div class="mut pendn">⏳ ${parent?`${CN()} says this is done${r?" ("+fmtTs(r.ts)+")":""}. It doesn't count until you confirm.`:"You marked this done. Waiting for a guardian to check."}</div>`}
function kidBtns(g,v){if(v==="R")return `<div class="segs"><button class="seg off" data-kundo="${esc(g)}">Undo</button></div>`;if(v==="P"||v==="E")return"";return `<div class="segs"><button class="save" data-kmark="${esc(g)}">I did it ✓</button></div>`}
function rvBtns(cid,date,g){const a=`data-rc="${esc(cid)}" data-rd="${esc(date)}" data-rg="${esc(g)}"`;return `<div class="segs rvbtns"><button class="seg P" data-rv="confirm" ${a}>Confirm done</button><button class="seg off" data-rv="sendback" ${a}>Send back</button><button class="seg off" data-rv="missed" ${a}>Missed</button></div>`}
async function loadReview(){try{const r=await fetch("/api/review",{cache:"no-store"});if(r.ok){RV=(await r.json()).pending||[];RVN=RV.length;drawNav("writer");if(S&&!SETTINGS)draw()}}catch{}}
function reviewCard(){if(!RV.length)return"";return `<div class="card review" id="review"><div class="h">To review (${RV.length})</div>${RV.map(x=>`<div class="frow"><b>${esc(x.child)}</b> marked <b>${esc(dn(x.group))}</b> done · ${D[new Date(x.date+"T12:00:00Z").getUTCDay()]} ${md(x.date)} · ${fmtTs(x.ts)}${rvBtns(x.childId,x.date,x.group)}</div>`).join("")}</div>`}
async function review(b){if(b.action!=="confirm"){const n=prompt(b.action==="sendback"?"Send back: a note for your child (optional)":"Mark as missed: a reason (optional)","");if(n==null)return;b.note=n}
  const r=await fetch("/api/review",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(b)});const j=await r.json().catch(()=>({}));
  toast(r.ok?(b.action==="confirm"?"Confirmed ✓":b.action==="sendback"?"Sent back":"Marked missed"):(j.error||"Couldn't save"));await load()}
async function kidAct(kind,g){const r=await fetch(BASE+"/api/child/"+kind,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({date:S.today,group:g})});const j=await r.json().catch(()=>({}));
  if(r.status===401&&KIDP){location.href="/kid/";return}toast(r.ok?(kind==="mark"?"Nice! Sent to a guardian to check ⏳":"Undone"):(j.message||j.error||"Couldn't save"));await load()}
function side(){const w=S.week,[b1,b2,op]=bonusTxt(w);
  return `<div class="row">${MONEY()?`<button class="card tile" data-fly="bonus"><div class="h">Bonus</div><div class="row" style="align-items:center"><span class="star" style="opacity:${op}">★</span><div><b>${b1}</b><div class="mut">${b2}</div></div></div></button>`:""}
  <button class="card tile" data-fly="screen"><div class="h">Screen time</div><div style="font-size:26px;font-weight:900;color:var(--tealTx)">${w.screenThisWeek} hr/day</div><div class="mut">${w.misses>S.rules.screen.cutThreshold?"Drops next week":"No change"}</div></button></div>`}
function bonusTxt(w){const a=S.rules.bonus.amount;return !S.rules.bonus.enabled?["No bonus","Turned off",.35]:w.practice?["No bonus","Practice week",.35]:w.bonus>0?[`+${$M()}${a} earned!`,"Perfect week ⭐",1]:w.misses>0?[`+${$M()}${a} missed`,"Perfect weeks only",.35]:[`+${$M()}${a} possible`,"No misses so far",1]}
function comments(){const c=S.comments[0];if(!c)return"";return `<div class="card"><div class="h">Note from ${esc(c.byName)}</div><div style="font-size:15px">“${esc(c.comment)}”</div><div class="mut" style="margin-top:4px">${fmtTs(c.ts)}</div></div>`}
function cleanDay(date){const d=S.days.find(x=>x.date===date);if(!d)return false;const c=d.cells.filter(v=>v!=="N/A");return c.length&&c.every(v=>v==="P"||v==="E")&&c.some(v=>v==="P")}
function childView(){return `${banner()}<div class="row sp" style="margin-bottom:12px"><div style="font-size:24px;font-weight:900">${AV()}Hi ${CN()} 👋</div></div>${summary()}${tallyNote()}${newThisWeek()}
  ${excBanner()}${childAlertCard()}${dayNav()}${cleanDay(sel)?`<div class="card clean" role="status">🌟 Clean day! Everything's done. Nice work.</div>`:""}${choreCards(sel)}${side()}${strip()}${comments()}${syncLine()}<div class="mut" style="text-align:center">Pull down to refresh</div>${themeSel()}`}
function parent(){const hist=S.history.filter(e=>e.date===sel).slice(0,6).map(e=>`<div>🕘 ${esc(e.byName)} ${e.group==="Note"?"left a note":"marked "+esc(e.group)+" "+esc(e.status==="Pass"?"Done":e.status==="Fail"?"Needs redo":e.status==="Pending"?"done (waiting for review)":e.status==="SentBack"?"sent back":e.status==="Clear"?"undone":e.status)}, ${fmtTs(e.ts)}${e.comment?` · “${esc(e.comment)}”`:""}</div>`).join("")||"<div>No changes yet for this day.</div>";
  return `${banner()}<div class="row sp" style="margin-bottom:12px"><div><div style="font-size:22px;font-weight:900">${AV()}${CN()}'s chores</div><div class="mut" style="font-size:13px">Signed in as ${esc(S.me.name)} · Guardian</div></div><a class="gear" href="/settings">⚙ Settings</a></div>${switcher()}
  ${excBanner()}${excuseCard()}${reviewCard()}${summary()}${newThisWeek()}${strip()}${dayNav()}${choreCards(sel)}
  <div class="card"><div class="h">Note for ${CN()}</div><textarea id="cm" placeholder="Write a note for ${CN()}…"></textarea><button class="save" id="cms">Save note</button><div class="mut hist" style="margin-top:8px">${hist}</div></div>
  ${side()}${comments()}${syncLine()}${themeSel()}`}
function kiosk(){const KTD=S.days.find(x=>x.date===S.today),w=S.week,max=w.weekly+(S.rules.bonus.enabled?S.rules.bonus.amount:0),pct=Math.min(100,w.payout/max*100);
  let g='<table class="kgrid"><tr><th></th>'+S.days.map(d=>`<th class="${d.date===S.today?"tday":""}${d.date===sel&&sel!==S.today?" ksel":""}">${D[d.dow]} ${+d.date.slice(8)}</th>`).join("")+"</tr>";
  const KD=S.days.find(x=>x.date===sel)||KTD;let kg=null;(KD?DUE(KD.cells):[]).forEach(i=>{const c=S.chores[i];if(c.group&&c.group!==kg){kg=c.group;g+=`<tr class="grp"><td colspan="8">${GROUPL[kg]||esc(kg)}</td></tr>`}g+=`<tr><td class="lab">${esc(dn(c.chore||c.name))}${c.time?`<small> ${t12(c.time)}</small>`:KTD&&KTD.due&&KTD.due[i]?`<small class="kdue"> ${t12(KTD.due[i])}</small>`:""}${(c.checklist||[]).length?`<div class="kchk">${c.checklist.map(esc).join(" · ")}</div>`:""}</td>`+S.days.map(d=>{const v=d.cells[i],k=cls(v);return `<td class="${k}${d.date===S.today&&k!=="x"?" today":""}${d.date===sel&&sel!==S.today?" ksel":""}">${k==="P"?"✓":k==="F"?"✗":k==="E"?"E":k==="R"?"⏳":k==="x"?'<span class="na">n/a</span>':""}</td>`}).join("")+"</tr>"});
  if(!KD||!DUE(KD.cells).length)g+=`<tr><td colspan="8" class="lab" id="knodue">No chores ${sel===S.today?"today":"on this day"}.</td></tr>`;
  g+="</table>";const[b1,b2,op]=bonusTxt(w);
  const td=S.days.find(d=>d.date===S.today),pend=td?td.cells.filter(v=>v==="").length:0;
  const kv=sel&&sel!==S.today?(offSeason(sel)?offSeasonCard(sel):`<div class="mut kview" id="kview">${when(sel)==="future"?"Preview":"History"}: ${DL[new Date(sel+"T12:00:00Z").getUTCDay()]}, ${md(sel)} (highlighted column)</div>`):"";
  return `<div class="kwrap"><div class="card kmain"><div class="row sp"><div class="ktitle">${CN()} · Week of ${md(S.weekStart)}</div></div>${excBanner()}${dayNav()}${kv}
  <div class="kgridbox">${g}</div><div class="knote">Grey = doesn't count that day</div></div>
  <div class="kside">${MONEY()?`<div class="card hero kh" style="margin:0"><div class="hl">Allowance${w.practice?" · practice week":""}</div><div class="kmoney">${$M()}${w.payout}<span> / ${$M()}${w.weekly}</span></div><div class="bar big"><i style="width:${pct}%"></i></div><div class="kmiss">${w.practice?"Practice · full $"+w.weekly:`${w.misses} misses · −${$M()}${w.deduction}`}</div></div>`:`<div class="card hero kh" style="margin:0"><div class="hl">This week</div><div class="kmoney">${w.misses}<span> misses</span></div></div>`}
  <div class="card kcount"><div class="h">Today's chores</div><div class="kval">${td?left(dayLeftMs()):"—"}</div><div class="ksub">${td?(pend?`left · ${pend} still to do`:"left · all checked"):"not this week"}</div></div>
  ${MONEY()?"":"<!--"}<div class="card kbonus"><span class="star" style="opacity:${op}">★</span><div><div class="kbig">${b1}</div><div class="ksub">${b2}</div></div></div>${MONEY()?"":"-->"}
  <div class="ktiles"><div class="card"><div class="h">Screen time</div><div class="kval" style="color:var(--tealTx)">${w.screenThisWeek} hr</div><div class="ksub">per day</div></div></div>
  <div class="kupd">${offline?"Offline · ":""}Last synced at ${lastSync?tOnly.format(new Date(lastSync)):"—"}</div></div></div>`}
// ---------- whole-day excuse: banner for everyone, one-tap + range form + undo for guardians ----------
function excRange(e){return e.to&&e.to!==e.date?`${md(e.date)} – ${md(e.to)}`:md(e.date)}
function excBanner(){const e=S&&S.excusedToday;if(!e)return"";return `<div class="card excb" id="excbanner" role="status">🌤 <b>Excused today</b>${e.all?" · all kids":` · ${CN()}`}${e.reason&&e.reason!=="Excused"?`: ${esc(e.reason)}`:""}<div class="mut">Today's chores don't count${e.to&&e.to!==e.date?` (excused ${excRange(e)})`:""}. Anything already done stays done.</div></div>`}
function excuseCard(){if(!PARENT())return"";const k=S.household&&S.household.children||[],mx=addD(S.today,60),L=S.excuses||[],me=S.child?S.child.id:"";
  const t=S.excusedToday;
  return `<div class="card" id="excuse"><div class="row sp"><div class="h" style="margin:0">Excuse a whole day</div>${t?"":`<button class="save" id="exctoday" style="width:auto;padding:8px 14px">Excuse today</button>`}</div>
  ${L.length?`<div id="exclist">${L.map((e,i)=>`<div class="row sp crow"><div>${esc(excRange(e))} · ${e.all?"All kids":CN()}${e.reason&&e.reason!=="Excused"?` · ${esc(e.reason)}`:""}</div><button class="seg off" style="flex:none" data-exundo="${i}">Undo</button></div>`).join("")}</div>`:""}
  <details id="excform"><summary class="mut">Excuse a date or a range…</summary><div class="row"><label>From <input type="date" id="exfrom" value="${S.today}" max="${mx}"></label><label>To <input type="date" id="exto" value="${S.today}" max="${mx}"></label></div>
  <div class="row"><select id="exkid" aria-label="Which child">${k.map(c=>`<option value="${esc(c.id)}" ${c.id===me?"selected":""}>${esc(c.name)}</option>`).join("")}<option value="all" ${k.length<1?"selected":""}>All kids</option></select>
  <input type="text" id="exreason" maxlength="120" placeholder="Reason (optional)" aria-label="Reason"></div><button class="save" id="exsave">Excuse these days</button><div class="mut" style="font-size:12px">Up to 60 days ahead. Chores already done stay done.</div></details></div>`}
async function excPost(path,b){let r=await fetch("/api/"+path+(S.child?"?child="+encodeURIComponent(S.child.id):""),{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(b)});let j=await r.json().catch(()=>({}));
  if(r.status===409&&j.error==="past"){if(!confirm(j.message))return;r=await fetch("/api/"+path+(S.child?"?child="+encodeURIComponent(S.child.id):""),{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({...b,confirmPast:true})});j=await r.json().catch(()=>({}))}
  toast(r.ok?(path==="excuse"?"Excused ✓":"Excuse removed ✓"):(j.message||j.error||"Couldn't save"));if(r.ok)await load()}
document.addEventListener("click",e=>{const t=e.target.closest&&e.target.closest("#exctoday,#exsave,[data-exundo]");if(!t||!S)return;
  if(t.id==="exctoday")excPost("excuse",{date:S.today,to:S.today,childId:S.child?S.child.id:"all"});
  else if(t.id==="exsave"){const f=document.getElementById("exfrom").value,to=document.getElementById("exto").value||f;excPost("excuse",{date:f,to,childId:document.getElementById("exkid").value,reason:document.getElementById("exreason").value})}
  else{const x=(S.excuses||[])[+t.dataset.exundo];if(x&&confirm(`Remove the excuse for ${excRange(x)}${x.all?" (all kids)":""}?`))excPost("excuse/remove",{date:x.date,to:x.to,childId:x.all?"all":S.child.id})}});
function draw(){if(!S)return;const ta=document.getElementById("cm"),keep=ta&&ta.value;
  if(SETTINGS){if(window.renderSettings)window.renderSettings(API);return}
  if(SETUP)return;
  if(ALL&&ALLS){const keep=S;render(`<div class="kstack">${ALLS.map(x=>{S=x;return kiosk()}).join("")}</div>`);S=keep;return}
  render(KIOSK?kiosk():PARENT()?parent():childView());
  if(keep&&document.getElementById("cm"))document.getElementById("cm").value=keep}
// ---------- flyouts ----------
function fly(title,html){const f=document.getElementById("fly");f.innerHTML=`<div class="sheet" role="dialog" aria-modal="true" aria-label="${esc(title)}"><div class="row sp"><b style="font-size:18px">${esc(title)}</b><button class="xbtn" data-close aria-label="Close">×</button></div><div class="fbody">${html}</div></div>`;f.hidden=false;f.querySelector("[data-close]").focus()}
function closeFly(){const f=document.getElementById("fly");f.hidden=true;f.innerHTML=""}
const FLY={
  misses:()=>{const m=S.misses;return ["Misses this week",`<p>${!MONEY()?"Misses are tracked for the week.":S.week.practice?"Practice week: misses are tracked but no money comes off.":`Each miss takes ${$M()}${S.rules.perMiss} off, up to ${$M()}${S.rules.deductionCap} a week. Lowest payout is ${$M()}${S.rules.minPayout}.`}</p>`+(m.length?m.map(e=>`<div class="frow"><b>${esc(e.group)}</b> · ${D[new Date(e.date+"T12:00:00Z").getUTCDay()]} ${md(e.date)}<div class="mut">${e.comment?"Reason: “"+esc(e.comment)+"”":"No reason written"} · ${esc(e.byName)}</div></div>`).join(""):"<p>No misses. 🎉</p>")]},
  tally:()=>{const w=S.week;let h='<table class="tally"><tr><th></th>'+S.days.map(d=>`<th>${D[d.dow]}</th>`).join("")+"<th>Done</th></tr>";
    S.chores.forEach((c,i)=>{const cells=S.days.map(d=>d.cells[i]);h+=`<tr><td>${esc(dn(c.name))}</td>${cells.map(v=>`<td class="t${cls(v)}">${sym[cls(v)]}</td>`).join("")}<td>${cells.filter(v=>v==="P").length}/${cells.filter(v=>v!=="N/A").length}</td></tr>`});
    return ["Week tally",h+`</table><p>Misses: <b>${w.misses}</b>${MONEY()?`` : "<!--"} · Money off: <b>${$M()}${w.deduction}</b> · Bonus: <b>${$M()}${w.bonus}</b> · Payout: <b>${$M()}${w.payout}</b> on ${esc(S.rules.payoutDay)}${S.rules.savingsPct?` · ${$M()}${w.toSavings} to savings`:""}${MONEY()?"":"-->"}${w.talk?` · <b>Talk with ${CN()}</b> (missed ${esc(S.rules.talkChore)})`:""}${w.review?" · Lots of excused days: worth a review":""}</p>`]},
  bonus:()=>["Bonus",`<p>${S.rules.bonus.enabled?`A perfect week (no misses${S.rules.bonus.requireComplete?" and every chore checked":""}) earns <b>+${$M()}${S.rules.bonus.amount}</b>.`:"The bonus is turned off."}</p>`],
  screen:()=>["Screen time",`<p>This week: <b>${S.week.screenThisWeek} hours a day</b>. More than ${S.rules.screen.cutThreshold} misses in a week drops it by ${S.rules.screen.cutHours} hour next week. A perfect week brings back ${S.rules.screen.restoreOnPerfect} hour, up to ${S.rules.screen.max}.</p>`]};
// ---------- toast + celebrations ----------
let tt;function toast(msg){const el=document.getElementById("toast");el.textContent=msg;el.hidden=false;clearTimeout(tt);tt=setTimeout(()=>el.hidden=true,2800)}
function burst(){if(RM.matches)return;const b=document.createElement("div");b.className="burst";b.setAttribute("aria-hidden","true");
  for(let i=0;i<16;i++){const s=document.createElement("i");const a=i/16*Math.PI*2;s.style.setProperty("--dx",Math.cos(a)*90+"px");s.style.setProperty("--dy",Math.sin(a)*90+"px");s.style.background=["#c2412f","#ffc93c","#0f766e","#ff8a7a"][i%4];b.appendChild(s)}
  document.body.appendChild(b);setTimeout(()=>b.remove(),1100)}
function celebrate(){if(KIOSK||PARENT()||SETTINGS||!S)return;const d=S.days.find(x=>x.date===S.today);if(!d)return;
  const key="seen:"+d.date,prev=LS.get(key,null),cur=d.cells.join(",");LS.set(key,cur);if(prev==null)return;const p=prev.split(",");
  const newly=S.chores.filter((c,i)=>d.cells[i]==="P"&&p[i]!=="P").map(c=>c.name);
  if(cleanDay(d.date)&&!p.every((v,i)=>v===d.cells[i])){burst();toast("🌟 Clean day! Everything's done.")}else if(newly.length){burst();toast(`Nice! ${newly.join(", ")} done ⭐`)}}
// ---------- events ----------
document.addEventListener("click",e=>{const t=e.target.closest("button,[data-close]");if(e.target.id==="fly"){closeFly();return}if(!t)return;
  if(t.dataset.close!=null){closeFly();return}
  if(t.id==="upd"){(reg&&reg.waiting?(reg.waiting.postMessage("SKIP_WAITING"),Promise.resolve()):Promise.resolve()).then(()=>location.reload());return}
  if(t.dataset.theme){LS.set("theme",t.dataset.theme);applyTheme();draw();return}
  if(t.dataset.fly&&FLY[t.dataset.fly]){const[ti,h]=FLY[t.dataset.fly]();fly(ti,h);return}
  if(t.dataset.dnav!=null&&!SETTINGS){stepDay(+t.dataset.dnav);if(KIOSK)kioskIdle();return}
  if(t.id==="kidalert"){enableChildAlerts();return}
  if(t.dataset.rv){review({action:t.dataset.rv,child:t.dataset.rc,date:t.dataset.rd,group:t.dataset.rg});return}
  if(t.dataset.kmark){kidAct("mark",t.dataset.kmark);return}if(t.dataset.kundo){kidAct("undo",t.dataset.kundo);return}
  if(KIOSK||SETTINGS)return;
  if(t.dataset.day){sel=t.dataset.day;draw()}
  else if(t.dataset.wk){week=addD(S.weekStart,7*t.dataset.wk);sel=null;load()}
  else if(t.dataset.mark){if(when(sel)==="future"){toast("You can check this off on the day.");return}mark({date:sel,group:t.dataset.mark,status:t.dataset.st,comment:""})}
  else if(t.id==="cms"){const v=document.getElementById("cm").value.trim();if(v){mark({date:sel,group:"Note",status:"",comment:v});document.getElementById("cm").value=""}}});
document.addEventListener("keydown",e=>{if(e.key==="Escape")closeFly()});
document.addEventListener("toggle",e=>{const d=e.target;if(!d.matches||!d.matches("details.chore"))return;const k="closed:"+sel,o=LS.get(k,{});if(d.open)delete o[d.dataset.chore];else o[d.dataset.chore]=1;LS.set(k,o)},true);
// ---------- service worker + version check ----------
document.addEventListener("click",e=>{const a=e.target.closest('a[data-nav="signout"]');if(!a)return;e.preventDefault();if(!confirm("Sign out of My Chores on this device?"))return;fetch("/kid/api/logout",{method:"POST",headers:{"content-type":"application/json"},body:"{}"}).finally(()=>location.replace("/kid/"))});
let reg;if(BASE==="/k"&&"serviceWorker"in navigator)navigator.serviceWorker.register("/k/sw.js",{scope:"/k/"}).catch(()=>{}); // kiosk: install support only, caches nothing
if(BASE!=="/k"&&"serviceWorker"in navigator)navigator.serviceWorker.register("/sw.js").then(r=>{reg=r;try{r.update()}catch{}
  const ready=()=>{if(KIOSK){location.reload();return}updateReady=true;draw()};
  if(r.waiting&&navigator.serviceWorker.controller)ready();
  r.addEventListener("updatefound",()=>{const n=r.installing;n.addEventListener("statechange",()=>{if(n.state==="installed"&&navigator.serviceWorker.controller)ready()})})}).catch(()=>{});
async function checkVersion(){try{const r=await fetch(BASE+"/api/version",{cache:"no-store"});if(!r.ok)return;const j=await r.json();if(APP_V&&j.version!==APP_V){if(KIOSK)location.reload();else if(!updateReady){updateReady=true;draw()}}}catch{}}
// ---------- live sync (per-household Durable Object WebSocket; polling below stays as the fallback) ----------
let live=null,liveWait=2000;
function connectLive(){if(BASE||SETUP||!("WebSocket"in window))return;try{live=new WebSocket((location.protocol==="https:"?"wss://":"ws://")+location.host+"/api/live")}catch{return}
  let ping;live.onopen=()=>{liveWait=2000;ping=setInterval(()=>{try{live.send("ping")}catch{}},30000)};
  live.onmessage=e=>{if(e.data==="pong")return;if(!SETTINGS&&!document.querySelector("textarea:focus,input:focus"))sync().then(load)};
  live.onclose=()=>{clearInterval(ping);live=null;liveWait=Math.min(liveWait*2,300000);setTimeout(()=>{if(!document.hidden)connectLive()},liveWait)}}
setTimeout(connectLive,1500);
document.addEventListener("visibilitychange",()=>{if(!document.hidden&&!live)connectLive()});
// ---------- polling (45 s), focus, pull-to-refresh ----------
setInterval(()=>{if(!document.hidden){sync().then(load);checkVersion();reg&&reg.update().catch(()=>{})}},45000);
setInterval(()=>{if(S&&!SETTINGS&&!document.querySelector("textarea:focus,input:focus"))draw()},30000);
document.addEventListener("visibilitychange",()=>{if(!document.hidden){sync().then(load);checkVersion()}});
if(KIOSK)setTimeout(()=>location.reload(),6*3600e3);
if(!KIOSK){let y0=null,dy=0;const p=document.getElementById("ptr");
  addEventListener("touchstart",e=>{if(scrollY<=0)y0=e.touches[0].clientY},{passive:true});
  addEventListener("touchmove",e=>{if(y0==null)return;dy=e.touches[0].clientY-y0;p.style.top=dy>70?"10px":"-44px"},{passive:true});
  addEventListener("touchend",()=>{if(y0!=null&&dy>70){p.textContent="↻ Refreshing…";sync().then(load).then(()=>{p.style.top="-44px";p.textContent="↻ Release to refresh"})}else p.style.top="-44px";y0=null;dy=0})}
// Kiosk: after 3 minutes on another day, go back to today.
let kIdle=null;function kioskIdle(){clearTimeout(kIdle);kIdle=setTimeout(()=>{if(S&&sel!==S.today)stepDay(0)},180000)}
// Child sign-in: turn on reminders on this phone (only when the server has child alerts unlocked).
let KA=null;
async function childAlertInfo(){if(!isChild()||KA)return;KA={loading:true};try{const r=await fetch("/api/alerts");KA=r.ok?await r.json():{canEnable:false}}catch{KA={canEnable:false}}draw()}
function childAlertCard(){if(!isChild()||KIOSK||KIDP)return"";if(!KA){childAlertInfo();return""}if(!KA.canEnable||KA.loading)return"";
  return KA.mySubscriptions?"":`<div class="card" id="kidalerts"><b>Get reminders on this phone?</b><div class="mut">A buzz before a chore is due and if one is late.</div><button class="save" id="kidalert">Turn on reminders</button>${KA.msg?`<div class="mut" role="status">${esc(KA.msg)}</div>`:""}</div>`}
async function enableChildAlerts(){const sup="serviceWorker"in navigator&&"PushManager"in window&&"Notification"in window;
  const done=m=>{KA.msg=m;draw()};if(!sup)return done("This browser can't show reminders. On iPhone, add the app to the Home Screen first.");
  try{if(await Notification.requestPermission()!=="granted")return done("Reminders are blocked. Allow notifications for this site, then try again.");
  const r0=await navigator.serviceWorker.register("/sw.js").then(()=>navigator.serviceWorker.ready);const k=KA.publicKey.replace(/-/g,"+").replace(/_/g,"/"),raw=atob(k+"===".slice((k.length+3)%4));
  let sub=await r0.pushManager.getSubscription();if(!sub)sub=await r0.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:Uint8Array.from(raw,c=>c.charCodeAt(0))});
  const r=await fetch("/api/alerts/subscribe",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(sub.toJSON())});const j=await r.json().catch(()=>({}));
  if(r.ok){KA.mySubscriptions=1;toast("Reminders are on ✓");draw()}else done(j.error||"Couldn't turn reminders on")}catch(e){done("Couldn't turn reminders on: "+(e&&e.message||e))}}
document.addEventListener("keydown",e=>{if(S&&!SETTINGS&&!SETUP&&!document.querySelector("textarea:focus,input:focus,select:focus")){if(e.key==="ArrowLeft")stepDay(-1);else if(e.key==="ArrowRight")stepDay(1)}});
function hasDraft(){try{return !!localStorage.getItem("setupDraft.v1")}catch{return false}}
function recoveryCard(){return `<div class="card wiz" id="recover"><div class="wstep">Setup isn't finished</div><h1>Pick up where you left off?</h1><p class="mut">${hasDraft()?"Your answers so far are saved on this phone.":"Nothing has been saved yet."}</p>
  <a class="save" href="/setup" id="resume" style="display:block;text-align:center;margin:10px 0">${hasDraft()?"Resume setup":"Start setup"}</a><a class="seg off" href="/setup?fresh=1" id="discard" style="display:block;text-align:center">Discard unsaved draft</a></div>`}
function $M(){return S&&S.units==="points"?"":"$"}
function AV(){const k=S&&(S.kids||[]).find(x=>S.child&&x.id===S.child.id);return k?`<span class="avatar" style="background:${esc(k.avatar.color)}" aria-hidden="true">${esc(k.avatar.emoji)}</span>`:""}
function tallyNote(){return MONEY()?`<div class="mut tally" id="tallynote">${S.units==="points"?"Points only.":"Tally only."} No money moves in this app. Guardians pay outside the app and only what's owed is recorded here.</div>`:""}
function closingBar(){return S&&S.closing&&S.me.role==="writer"?`<div class="card warn" id="closingbar">This household is closed. Its data will be deleted on ${esc(new Date(S.closing).toLocaleDateString("en-US",{month:"short",day:"numeric",year:"numeric"}))}. <a href="/settings#close">Keep it</a></div>`:""}
const API={get S(){return S},stepDay,goDay,switcher,CN,esc,fly,toast,themeSel,banner,syncLine,load,md,addD,DL,LS};window.ChoresApp=API;
function helpPage(){const H=window.ChoresHelp;H.load().then(()=>{const q=new URLSearchParams(location.search).get("q")||"";render(H.page(q));
 document.getElementById("hform").onsubmit=e=>{e.preventDefault();const v=document.getElementById("hq").value;history.replaceState(null,"","/help"+(v?"?q="+encodeURIComponent(v):""));helpPage()};
 const t=location.hash&&document.querySelector(location.hash);if(t){t.open=true;t.scrollIntoView()}})}
document.addEventListener("click",e=>{const t=e.target.closest("button[data-help]");if(!t||SETTINGS)return;window.ChoresHelp.load().then(()=>fly("What this means",window.ChoresHelp.tip(t.dataset.help)))});
if(MEP){render(`<div id="mypage"><div class="card"><div style="font-size:22px;font-weight:900">My settings</div><div class="mut" style="font-size:13px">Only things about you and this phone.</div></div>${KIDP?`<div class="card" id="mealerts"><div class="h">Alerts on this phone</div><p class="note" id="kidpinnote">Sign in with Google to turn on alerts.</p></div>`:`<div id="mesections">Loading…</div>`}</div>`);if(!KIDP){const m=document.createElement("script");m.src="/me.js?v="+APP_V;document.body.appendChild(m)}}else if(HELPP){helpPage()}else if(SETTINGS||SETUP){const s=document.createElement("script");s.src=(SETUP?"/setup.js":"/settings.js")+"?v="+APP_V;s.onload=()=>{if(SETUP)window.renderSetup();else{load();const al=document.createElement("script");al.src="/alerts.js?v="+APP_V;document.body.appendChild(al)}};document.body.appendChild(s)}else load();
if(!HELPP)sync();
verLine();
})();
