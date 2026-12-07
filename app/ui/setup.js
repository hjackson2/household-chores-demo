// Setup interview (guardians only; server enforces). One question per step. Saves follow the next-week rule.
(()=>{"use strict";
const A=window.ChoresApp,{esc,toast}=A,DS=["Sun","Mon","Tue","Wed","Thu","Fri","Sat"],DL=A.DL;
const SL=[["Morning","Morning"],["Afternoon","After school"],["Evening","Evening"],["Bedtime","Bedtime"]];
const cl=o=>JSON.parse(JSON.stringify(o));
let info=null,D=null,step=0,kid=0,done=null,orig=[],err="";
const STEPS=[
 ["household","What should we call your household?","This shows at the top of the app."],
 ["guardians","Who are the guardians?","Guardians can change chores and rules. View-only guardians can look but not change anything."],
 ["children","Who are the children?","Each child gets their own chores, money rules and screen time."],
 ["chores","Which chores, on which days, at what times?","Pick the days each chore counts and when it's due. Each time of day is its own check-off."],
 ["groups","Should any chores fail together?","Group chores that really are one job. Then missing several of them on the same day can count as one miss."],
 ["allowance","How much is the weekly allowance?","The amount for a normal week, and the least they get in any counted week."],
 ["deductions","What comes off for a missed chore?","Each miss takes money off, up to a weekly limit."],
 ["bonus","Is there a perfect-week bonus?","Extra money when every chore is done all week."],
 ["screen","How does screen time work?","Daily hours, and how many misses drop it next week."],
 ["practice","Start with a practice week?","A practice week pays the full amount while everyone learns the system."],
 ["exceptions","Any days that shouldn't count?","Sick days, travel, big events. Chores on these days are excused."],
 ["payout","Which day is payday?","The day you hand over the allowance."],
 ["review","Review and save","Nothing changes until you tap Save."]];
const whyFor=k=>window.ChoresHelp.whyFor(k);
const q=id=>document.getElementById(id);
const CL=()=>window.ChoreLib;
const qpick=(id)=>{const groups=[...new Set([...CL().CATALOG.map(c=>c.room),...CL().ROOM_CHORE_ROOMS])].map(r=>[r,CL().roomLabel(r,"")||r]).sort((a,b)=>a[1].localeCompare(b[1]));
 const opts=r=>[...CL().CATALOG.map((c,i)=>[c.name,String(i),c.room]).filter(x=>x[2]===r),...(CL().ROOM_CHORE_ROOMS.includes(r)?[[`Clean ${r==="Anywhere"?"a room":r.toLowerCase()} (whole room)`,"room:"+r,r]]:[])].sort((a,b)=>a[0].localeCompare(b[0]));
 return `<select id="${id}" class="qpick" aria-label="Add a common chore"><option value="">＋ Pick a common chore or a whole room…</option>${groups.map(([r,l])=>`<optgroup label="${esc(l)}">${opts(r).map(([n,v])=>`<option value="${esc(v)}">${esc(n)}</option>`).join("")}</optgroup>`).join("")}<optgroup label="Other"><option value="room:__custom">Other area (whole room)…</option><option value="custom">Your own chore (type a name)…</option></optgroup></select>`};
const roomSel=(attr,v)=>`<select ${attr} aria-label="Room"><option value="">Room (optional)</option>${CL().ROOMS.map(r=>`<option value="${esc(r)}" ${v===r?"selected":""}>${esc(CL().roomLabel(r,""))}</option>`).join("")}</select>`;
const dupBox=(chores)=>{const d=CL().findDuplicates(chores);if(!d.length)return"";return `<div id="dupwarn">${d.map(x=>`<div class="${x.kind==="duplicate"?"err":"warnline"}" role="${x.kind==="duplicate"?"alert":"status"}">${x.kind==="duplicate"?"⛔ Same chore twice":"⚠️ Possible duplicate"}: <b>${esc(x.la||x.a)}</b> and <b>${esc(x.lb||x.b)}</b>, ${esc(x.why)}. <button class="seg off" style="flex:none" data-jump="${x.ia}">Show first</button> <button class="seg off" style="flex:none" data-jump="${x.ib}">Show second</button>${x.kind==="duplicate"?" Change the room, time or days, or delete one.":" Fine if that's on purpose."}</div>`).join("")}</div>`};
const rpick=(id)=>`<select id="${id}" class="qpick" aria-label="Add a room chore"><option value="">＋ Add a whole-room chore…</option>${CL().ROOM_CHORE_ROOMS.map(r=>`<option value="${esc(r)}">Clean ${esc(r==="Anywhere"?"a room":r.toLowerCase())}</option>`).join("")}<option value="__custom">Other area…</option></select>`;
const addRoom=(list,v)=>{if(v==="__custom"){const n=(prompt("Which area? e.g. Playroom, Garage")||"").trim();if(!n)return false;list.push(CL().roomChore(list,"Anywhere",n))}else list.push(CL().roomChore(list,v));return true};
const chkUI=(c,attr)=>`<label class="wq" style="border:0;padding:0"><span class="mut">${c.roomChore?"Room chore: one check-off, counts as at most one miss. ":""}Checklist (optional guide shown to your child, one item per line)</span><textarea ${attr} rows="${Math.min(8,Math.max(2,(c.checklist||[]).length+1))}" maxlength="1000" placeholder="e.g. Toilet&#10;Sink and counter&#10;Mirror">${esc((c.checklist||[]).join("\n"))}</textarea></label>`;
// Add from the picker: if it would duplicate a visible chore, don't add it; jump to the existing one instead. Otherwise scroll to and highlight the new row.
const addChecked=(list,v,rerender)=>{const n0=list.length;if(v==="custom"){list.push({name:"New chore "+(list.length+1),days:[0,1,2,3,4,5,6],slots:[{label:"Evening"}],paused:false,deleted:false,howTo:"",deadline:"",note:""});rerender();jump(list.length-1,"Added a new chore. Give it a name, days and times.");return}if(v.startsWith("room:")){if(!addRoom(list,v.slice(5)))return}else addPick(list,v);if(list.length===n0)return;
 const n=list.length-1,base=x=>CL().baseName(x.name).toLowerCase(),dup=list.findIndex((c,j)=>j<n&&!c.deleted&&base(c)===base(list[n])&&(c.room||"")===(list[n].room||""));
 if(dup>=0){list.pop();rerender();jump(dup,"“"+list[dup].name+"” is already in the list. Here it is.");return}
 rerender();jump(n,"Added “"+list[n].name+"”. Set its days and times, then save.")};
const jump=(i,m)=>setTimeout(()=>{const el=document.getElementById("crow-"+i);if(el){el.scrollIntoView({behavior:"smooth",block:"center"});el.classList.add("flash");setTimeout(()=>el.classList.remove("flash"),2500)}(window.ChoresApp&&window.ChoresApp.toast||alert)(m)},50);
const addPick=(list,i)=>{const c=JSON.parse(JSON.stringify(CL().CATALOG[+i]));list.push({name:CL().uniqueName(list,c.name,c.room),room:c.room,days:c.days,slots:c.slots,paused:false,deleted:false,howTo:"",deadline:"",note:""})};

const get=(o,p)=>p.split(".").reduce((a,k)=>a==null?a:a[k],o);
const set=(o,p,v)=>{const k=p.split(".");for(let i=0;i<k.length-1;i++)o=o[k[i]];o[k.at(-1)]=v};
const DK="setupDraft.v1";let resumed=false;
let D0=null,OPENED=false; // OPENED: guardian opened Setup on purpose in this page load (not kept across reloads)
 // snapshot of the saved answers: a draft is only kept once something actually changed
const saveDraft=()=>{try{if(D&&!done&&JSON.stringify(D)!==D0)localStorage.setItem(DK,JSON.stringify({D,step,hid:info&&info.configured?info.household.id:null,at:Date.now()}))}catch{}};
const loadDraft=()=>{try{return JSON.parse(localStorage.getItem(DK)||"null")}catch{return null}};
const clearDraft=()=>{try{localStorage.removeItem(DK)}catch{}};
async function init(){await window.ChoresHelp.load();if(new URLSearchParams(location.search).get("fresh")){clearDraft();history.replaceState(null,"","/setup")}const r=await fetch("/api/setup",{cache:"no-store"});if(!r.ok){A.toast&&0;document.getElementById("app").innerHTML='<div class="card">Guardians only.</div>';return}
 info=await r.json();const h=info.configured?info.household:null;
 D={name:h?h.name:"",guardians:h?h.guardians.map(g=>({id:g.id,name:g.name,email:g.email,role:g.role})):[{name:"",email:(info.me&&info.me.email)||"",role:"parent"}],
  children:info.configured&&info.children.length?info.children.map(c=>({id:c.id,name:c.name,settings:cl(c.settings)})):[{name:"",settings:cl(info.defaults)}],confirmErase:""};
 orig=info.children.map(c=>({id:c.id,name:c.name}));D0=JSON.stringify(D);
 // Oct 24 2026: a household whose setup is saved never lands here by itself (refresh, PWA restore, old tab). Only a deliberate open from Settings (?open=1), or Reset/Start-over links.
 {const Q=new URLSearchParams(location.search);if(Q.get("open")||Q.get("wipe")||Q.get("reset")||Q.get("fresh"))OPENED=true;const deliberate=OPENED;
  if(info.configured&&info.setupStage!=="people"&&!deliberate&&!done){location.replace("/");return}
  if(Q.get("open"))history.replaceState(null,"","/setup")}
 if(info.setupStage==="people"&&step<3)step=3;
 const dr=loadDraft(),hid=info.configured?info.household.id:null;
 if(dr&&dr.D&&dr.hid===hid&&!resumed){return app(`<div class="card wiz" id="recover"><div class="wstep">Setup isn't finished</div><h1>Pick up where you left off?</h1>
  <p class="mut">Saved on this phone ${new Date(dr.at).toLocaleString("en-US",{timeZone:"America/New_York",month:"short",day:"numeric",hour:"numeric",minute:"2-digit"})} ET, at step ${dr.step+1} of ${STEPS.length} (${esc(STEPS[dr.step][1])})${dr.D.name?` for <b>${esc(dr.D.name)}</b>`:""}.</p>
  <button class="save" id="resume" style="width:100%;margin:10px 0">Resume setup</button><button class="seg off" id="discard" style="width:100%">Discard unsaved draft (your saved setup stays)</button><p class="note">Discarding only throws away the unsaved edits on this phone. Your saved settings, chores, history and check-offs are not touched.</p></div>`)}
 render()}
const num=(label,path,step=1)=>{const s=D.children[kid].settings;return `<label class="wq"><span>${label}</span><input type="number" inputmode="decimal" step="${step}" data-s="${path}" value="${esc(get(s,path))}"></label>`};
function tabs(){if(D.children.length<2)return"";return `<div class="wtabs" role="tablist" aria-label="Child">${D.children.map((c,i)=>`<button role="tab" aria-selected="${i===kid}" class="${i===kid?"on":""}" data-kid="${i}">${esc(c.name||"Child "+(i+1))}</button>`).join("")}</div>`}
function body(k){const c=D.children[kid],s=c&&c.settings;
 if(k==="household")return `<label class="wq"><span>Household name</span><input type="text" id="hname" data-d="name" maxlength="60" placeholder="e.g. The Rivera household" value="${esc(D.name)}"></label>`;
 if(k==="guardians")return D.guardians.map((g,i)=>`<div class="crow"><div class="row sp"><input type="text" data-g="${i}.name" placeholder="Name" aria-label="Guardian name" value="${esc(g.name)}">${D.guardians.length>1?`<button class="seg off" style="flex:none" data-gdel="${i}">Remove</button>`:""}</div>
   <input type="email" data-g="${i}.email" placeholder="Email (Google account)" aria-label="Guardian email" value="${esc(g.email)}" style="margin-top:6px;width:100%">
   <div class="slotb" role="group" aria-label="Role" style="margin-top:6px"><button class="${g.role==="parent"?"P":"off"}" data-grole="${i}.parent" aria-pressed="${g.role==="parent"}">Guardian (can edit)</button><button class="${g.role==="view"?"P":"off"}" data-grole="${i}.view" aria-pressed="${g.role==="view"}">View-only</button></div></div>`).join("")
   +`<button class="seg off" id="gadd">+ Add a guardian</button><p class="note">The app only stores this list. Who can actually sign in still comes from Cloudflare Access and the app's access lists, and those only the account owner can change.</p>`;
 if(k==="children")return D.children.map((c,i)=>`<div class="row sp crow"><input type="text" data-c="${i}" placeholder="Nickname or initial" maxlength="20" aria-label="Child ${i+1} name" value="${esc(c.name)}">${D.children.length>1?`<button class="seg off" style="flex:none" data-cdel="${i}">Remove</button>`:""}</div>`).join("")
   +`<button class="seg off" id="kadd">+ Add a child</button><p class="note">Use a <b>nickname or first initial</b>, not a full real name. Don't add photos, birthdays, phone numbers, school or location. New children start with suggested chores you can change in the next step.</p>`;
 if(k==="chores"){const live=s.chores.map((x,i)=>[x,i]).filter(([x])=>!x.deleted);
  return tabs()+dupBox(s.chores)+live.map(([ch,i])=>`<div class="crow" id="crow-${i}"><div class="row sp"><input type="text" data-ch="${i}.name" maxlength="80" aria-label="Chore name" value="${esc(ch.name)}"><button class="seg off" style="flex:none" data-chdel="${i}">Delete</button></div>${roomSel(`data-chroom="${i}"`,ch.room||"")}
   <div class="days" role="group" aria-label="Days">${DS.map((d,j)=>`<button class="${ch.days.includes(j)?"P":"off"}" data-chday="${i}.${j}" aria-pressed="${ch.days.includes(j)}">${d}</button>`).join("")}</div>
   <div class="slotb" role="group" aria-label="Times of day">${SL.map(([v,l])=>{const on=(ch.slots||[]).some(x=>x.label===v);return `<button class="${on?"P":"off"}" data-chslot="${i}.${v}" aria-pressed="${on}">${l}</button>`}).join("")}
   ${(ch.slots||[]).filter(x=>x.label==="Custom").map(x=>`<button class="E" data-chtdel="${i}.${x.time}">${x.time} ×</button>`).join("")}<input type="time" data-chtadd="${i}" aria-label="Add a set time"></div>
   <div class="mut">${(ch.slots||[]).length>1?ch.slots.length+" check-offs a day":"One check-off a day"}</div>${chkUI(ch,`data-chchk="${i}" aria-label="Checklist for ${esc(ch.name)}"`)}</div>`).join("")+`<div class="addbar" id="addbar" style="margin-top:12px"><div class="mut" style="margin-bottom:4px"><b>Add a chore:</b> a single chore, a whole room (e.g. Clean bathroom, with a checklist), or your own.</div><div class="row" style="gap:8px;flex-wrap:wrap">${qpick("wqpick")}<button class="seg off" id="chadd">+ Add your own chore</button></div></div>`}
 if(k==="groups"){const gs=s.groups||(s.groups=[]),live=s.chores.filter(x=>!x.deleted);
  return tabs()+gs.map((g,gi)=>`<div class="crow"><div class="row sp"><input type="text" data-grp="${gi}" maxlength="60" aria-label="Group name" value="${esc(g.name)}"><button class="seg off" style="flex:none" data-grpdel="${gi}">Remove</button></div>
   <div class="slotb" role="group" aria-label="How misses count"><button class="${g.mode==="one"?"P":"off"}" data-gmode="${gi}.one" aria-pressed="${g.mode==="one"}">Group counts as one miss</button><button class="${g.mode==="each"?"P":"off"}" data-gmode="${gi}.each" aria-pressed="${g.mode==="each"}">Each miss counts</button></div>
   <div class="days" role="group" aria-label="Chores in this group">${live.map(ch=>{const on=g.chores.includes(ch.name),other=gs.some((o,oi)=>oi!==gi&&o.chores.includes(ch.name));return `<button class="${on?"P":"off"}" data-gch="${gi}" data-gname="${esc(ch.name)}" aria-pressed="${on}" ${other?"disabled title='Already in another group'":""}>${esc(ch.name)}</button>`}).join("")}</div></div>`).join("")
   +`<button class="seg off" id="grpadd">+ Add a group</button>${gs.length?"":`<p class="note">No groups: every missed chore counts on its own.</p>`}`}
 if(k==="practice"){const on=(s.practiceWeeks||[]).includes(info.nextWeek);return tabs()+`<div class="slotb" role="group"><button class="${on?"P":"off"}" data-prac="1">Yes, practice week first</button><button class="${!on?"P":"off"}" data-prac="0">No, start for real</button></div>`
   +(on?`<p class="note">The week of <b>${A.md(info.nextWeek)}</b> pays the full $${esc(s.weekly)}. Misses show but nothing comes off and screen time doesn't change.</p>`:"")}
 if(k==="exceptions")return tabs()+(s.exceptions||[]).map((x,i)=>`<div class="row sp crow"><input type="date" data-exd="${i}" value="${esc(x.date)}" aria-label="Date"><input type="text" data-exr="${i}" maxlength="120" value="${esc(x.reason)}" aria-label="Reason" placeholder="Reason"><button class="seg off" style="flex:none" data-exdel="${i}">Remove</button></div>`).join("")
   +`<button class="seg off" id="exadd">+ Add a day</button>`;
 if(k==="allowance")return tabs()+num("Weekly allowance ($)","weekly")+num("Lowest weekly payout ($)","minPayout");
 if(k==="deductions")return tabs()+num("Money off per miss ($)","perMiss")+num("Most money off in a week ($)","deductionCap");
 if(k==="bonus")return tabs()+`<div class="slotb" role="group" aria-label="Bonus on or off"><button class="${s.bonus.enabled?"P":"off"}" data-bon="1">Yes, a bonus</button><button class="${!s.bonus.enabled?"P":"off"}" data-bon="0">No bonus</button></div>`+(s.bonus.enabled?num("Bonus amount ($)","bonus.amount"):"");
 if(k==="screen")return tabs()+num("Hours a day to start","screen.start",.5)+num("Most hours a day","screen.max",.5)+num("Misses in a week before it drops","screen.cutThreshold")+num("Hours it drops by","screen.cutHours",.5);
 if(k==="payout")return tabs()+`<div class="wdays" role="radiogroup" aria-label="Payday">${DL.map((d,j)=>`<button role="radio" aria-checked="${s.payoutDow===j}" class="${s.payoutDow===j?"P":"off"}" data-pay="${j}">${d}</button>`).join("")}</div>`;
 if(k==="review"){const removed=orig.filter(o=>!D.children.some(c=>c.id===o.id));
  return `<div class="rv"><div><b>Household:</b> ${esc(D.name)}</div><div><b>Guardians:</b> ${D.guardians.map(g=>`${esc(g.name)} (${g.role==="parent"?"Guardian (can edit)":"View-only"})`).join(", ")}</div>`
   +D.children.map(c=>{const s=c.settings,ch=s.chores.filter(x=>!x.deleted);return `<div class="card rvc"><b>${esc(c.name)}</b><div>${ch.length} chores, ${ch.reduce((n,x)=>n+Math.max(1,(x.slots||[]).length),0)} check-offs a day</div><div>$${s.weekly} a week, −$${s.perMiss} per miss (max −$${s.deductionCap}), never below $${s.minPayout}</div><div>Bonus: ${s.bonus.enabled?"$"+s.bonus.amount+" for a perfect week":"none"}</div><div>Screen time: ${s.screen.start} hr a day; drops ${s.screen.cutHours} hr after ${s.screen.cutThreshold} misses</div><div>Payday: ${DL[s.payoutDow]}</div>${(s.groups||[]).length?`<div>Groups: ${s.groups.map(g=>esc(g.name)+" ("+(g.mode==="one"?"one miss":"each counts")+")").join(", ")}</div>`:""}${(s.practiceWeeks||[]).includes(info.nextWeek)?"<div>Practice week first</div>":""}</div>`}).join("")
   +`<p class="note">Rules start the week of <b>${A.md(info.nextWeek)}</b> (next week), so this week doesn't change under anyone. Guardians are stored only; sign-in access needs the account owner's OK.</p>`
   +(removed.length?`<div class="card warn"><b>Removing: ${removed.map(r=>esc(r.name)).join(", ")}</b><p>Their history is kept and can come back later. To erase it for good, type DELETE below. Leave it blank to keep it.</p><input type="text" id="erase" aria-label="Type DELETE to erase" value="${esc(D.confirmErase)}" autocomplete="off"></div>`:"")+`</div>`}
 return ""}
function validate(k){
 if(k==="household"&&!D.name.trim())return"Please enter a household name.";
 if(k==="guardians"){for(const g of D.guardians){if(!g.name.trim())return"Each guardian needs a name.";if(!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(g.email.trim()))return`Check the email for ${g.name||"each guardian"}.`}
  if(!D.guardians.some(g=>g.role==="parent"))return"At least one guardian must be able to edit (Guardian, can edit).";
  const em=D.guardians.map(g=>g.email.trim().toLowerCase());if(new Set(em).size<em.length)return"The same email is listed twice.";
  const me=info.me&&info.me.email;if(me&&!D.guardians.some(g=>g.email.trim().toLowerCase()===me&&g.role==="parent"))return`Keep yourself (${me}) on the list as a Guardian who can edit, so you can still open this household.`;}
 if(k==="children"){if(D.children.some(c=>!c.name.trim()))return"Each child needs a nickname.";const bad=D.children.find(c=>/@|https?:|www\.|\d{3,}/i.test(c.name));if(bad)return"Use a nickname or initial only, no email, phone number or link.";}
 if(k==="chores"){for(const c of D.children){const l=c.settings.chores.filter(x=>!x.deleted);if(!l.length)return`${c.name} needs at least one chore.`;if(l.some(x=>!x.name.trim()))return"Every chore needs a name.";{const lg=l.find(x=>x.name.trim().length>80);if(lg)return`Chore name is too long (${lg.name.trim().length} characters, max 80): “${lg.name.trim().slice(0,30)}…”`;}if(l.some(x=>!x.days.length))return"Every chore needs at least one day.";if(l.some(x=>!(x.slots||[]).length))return"Every chore needs a time of day.";const dd=CL().findDuplicates(c.settings.chores).find(d=>d.kind==="duplicate");if(dd)return`${c.name}: “${dd.a}” and “${dd.b}” are the same chore (${dd.why}). Change one, or delete it.`}}
 if(k==="groups"){for(const c of D.children)for(const g of c.settings.groups||[]){if(!g.name.trim())return"Each group needs a name.";if(g.name.trim().length>60)return`Group name “${g.name.trim().slice(0,30)}…” is too long (max 60).`;if(!g.chores.length)return`Pick at least one chore for “${g.name}”, or remove it.`}}
 if(k==="allowance"){for(const c of D.children)if(c.settings.minPayout>c.settings.weekly)return`${c.name}: the lowest payout can't be more than the weekly allowance.`}
 return""}
function render(){saveDraft();if(!D){document.getElementById("app").innerHTML='<div class="card">Loading…</div>';return}
 if(kid>=D.children.length)kid=0;const [k,title,sub]=STEPS[step];
 const demo=!info.configured&&step===0&&SN&&SN.length?`<div class="card new" id="undobar">Just reset? <button class="seg off" id="rundo">Undo the last reset</button> <span class="mut">(${esc(SN[0].name||"household")}, ${new Date(SN[0].takenAt).toLocaleString("en-US",{timeZone:"America/New_York",month:"short",day:"numeric",hour:"numeric",minute:"2-digit"})} ET)</span></div>`:"";
 if(done){document.getElementById("app").innerHTML=`${demo}<div class="card wiz"><div class="wstep">All set</div><h1>Saved 🎉</h1><p>Rules start the week of <b>${A.md(done.effectiveFrom)}</b>.</p>${done.archived&&done.archived.length?`<p>Kept history for: ${esc(done.archived.join(", "))}.</p>`:""}${done.erased&&done.erased.length?`<p>Erased: ${esc(done.erased.join(", "))}.</p>`:""}<a class="save" href="/" id="wgo">Go to the chore board</a></div>`;return}
 document.getElementById("app").innerHTML=`${demo}<div class="hl"><a href="/help" class="helpl">? Help</a></div><div class="card wiz"><div class="wstep">${step<3?"Part 1 · People":"Part 2 · Chores & allowance"} · Step ${step+1} of ${STEPS.length}${info.configured&&info.setupStage!=="people"?" · rerun, current answers filled in":""}</div>
  ${step>=3&&info.setupStage==="people"?`<div class="card new" id="p1saved">✓ People saved for <b>${esc(D.name)}</b>. You, or another guardian signed in with their own email, can finish this part now or later. <a href="/" id="later2">Finish later</a></div>`:""}
  <div class="wbar" aria-hidden="true"><i style="width:${(step+1)/STEPS.length*100}%"></i></div><h1 id="wtitle">${title}</h1><p class="mut">${sub}</p>${whyFor(k)}
  ${err?`<div class="err" role="alert">${esc(err)}</div>`:""}<div class="wbody">${body(k)}</div>
  <div class="wnav">${step?`<button class="seg off" id="wback">Back</button>`:`<a class="seg off" href="${info.configured?"/settings":"/"}">${info.configured?"Cancel":"Later"}</a>`}${k==="review"?`<button class="save" id="wsave">Save</button>`:k==="children"?`<button class="save" id="wpeople">Save people &amp; continue</button>`:`<button class="save" id="wnext">Next</button>`}</div></div>`;
 const f=document.querySelector(".wbody input");if(f&&k==="household")f.focus()}
async function savePeople(){const b={stage:"people",name:D.name,guardians:D.guardians,children:D.children.map(c=>({id:c.id,name:c.name}))};
 const r=await fetch("/api/setup",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(b)});const j=await r.json().catch(()=>({}));
 if(!r.ok){err=j.error||("Couldn't save ("+r.status+")");render();return}
 const H=j.household;D.guardians.forEach((g,i)=>{if(H.guardians[i])g.id=H.guardians[i].id});D.children.forEach((c,i)=>{if(H.children[i])c.id=H.children[i].id});
 const r2=await fetch("/api/setup",{cache:"no-store"});if(r2.ok){const ni=await r2.json();info={...ni,setupStage:ni.setupStage||"done"}}
 toast("People saved ✓");step=3;kid=0;render();window.scrollTo(0,0)}
async function save(){err="";const b={name:D.name,guardians:D.guardians,children:D.children.map(c=>({id:c.id,name:c.name,settings:c.settings})),confirmErase:D.confirmErase.trim()||undefined,eraseIds:orig.filter(o=>!D.children.some(c=>c.id===o.id)).map(o=>o.id)};
 const r=await fetch("/api/setup",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(b)});const j=await r.json().catch(()=>({}));
 if(!r.ok){err=j.error||("Couldn't save ("+r.status+")");render();return}const rm=orig.filter(o=>!D.children.some(c=>c.id===o.id)).map(o=>o.name);if(!b.confirmErase&&rm.length)j.archived=[...new Set([...(j.archived||[]),...rm])];done=j;clearDraft();render()}
document.addEventListener("input",e=>{const i=e.target;if(!D)return;if(i.dataset.chchk!=null){D.children[kid].settings.chores[+i.dataset.chchk].checklist=i.value.split("\n");saveDraft();return}
 if(i.dataset.d)D[i.dataset.d]=i.value;else if(i.dataset.g){const[n,f]=i.dataset.g.split(".");D.guardians[+n][f]=i.value}
 else if(i.dataset.c!=null)D.children[+i.dataset.c].name=i.value;else if(i.dataset.ch){const[n,f]=i.dataset.ch.split("."),S2=D.children[kid].settings,old=S2.chores[+n][f];S2.chores[+n][f]=i.value;if(f==="name")(S2.groups||[]).forEach(g=>{g.chores=g.chores.map(x=>x===old?i.value:x)})}
 else if(i.dataset.s)set(D.children[kid].settings,i.dataset.s,Number(i.value));
 else if(i.dataset.grp!=null)D.children[kid].settings.groups[+i.dataset.grp].name=i.value;
 else if(i.dataset.stime)set(D.children[kid].settings,i.dataset.stime,i.value);else if(i.dataset.ssel)set(D.children[kid].settings,i.dataset.ssel,Number(i.value));
 else if(i.dataset.exd!=null)D.children[kid].settings.exceptions[+i.dataset.exd].date=i.value;else if(i.dataset.exr!=null)D.children[kid].settings.exceptions[+i.dataset.exr].reason=i.value;else if(i.id==="erase")D.confirmErase=i.value;saveDraft()});
document.addEventListener("change",e=>{const i=e.target;if(!D)return;const S3=D.children[kid]&&D.children[kid].settings;
 if(i.id==="wqpick"&&i.value!==""){const v=i.value;addChecked(S3.chores,v,()=>{err="";render()});return}
 if(i.dataset.chroom!=null){const c=S3.chores[+i.dataset.chroom];if(i.value)c.room=i.value;else delete c.room;render();return}
 if(i.dataset.chtadd!=null&&i.value){const ch=D.children[kid].settings.chores[+i.dataset.chtadd];if(!(ch.slots||[]).some(x=>x.time===i.value))ch.slots=[...(ch.slots||[]),{label:"Custom",time:i.value}];render()}});
document.addEventListener("keydown",e=>{if(e.key==="Enter"&&e.target.tagName==="INPUT"&&q("wnext")){e.preventDefault();q("wnext").click()}});
document.addEventListener("click",async e=>{const r=e.target.closest("#resume,#discard");if(r&&r.tagName==="BUTTON"){if(r.id==="resume"){const dr=loadDraft();resumed=true;if(dr){D=dr.D;step=Math.min(dr.step,STEPS.length-1)}render()}else{if(!confirm("Throw away the unsaved draft on this phone? Your saved setup, history and check-offs stay exactly as they are."))return;clearDraft();resumed=true;await init()}return}});
document.addEventListener("click",async e=>{const t=e.target.closest("button");if(!t||!D)return;const c=D.children[kid],s=c&&c.settings,d=t.dataset;
 if(t.id==="wnext"){err=validate(STEPS[step][0]);if(!err){step++;kid=0}render();window.scrollTo(0,0);return}
 if(t.id==="wback"){err="";step--;render();return}
 if(t.id==="wpeople"){err=validate("household")||validate("guardians")||validate("children");if(err){render();return}t.disabled=true;await savePeople();return}
 if(t.id==="wsave"){err=validate("chores")||validate("guardians")||validate("groups")||validate("allowance");if(err){render();return}t.disabled=true;await save();return}
 if(d.kid!=null)kid=+d.kid;
 else if(t.id==="gadd")D.guardians.push({name:"",email:"",role:"view"});else if(d.gdel!=null)D.guardians.splice(+d.gdel,1);
 else if(d.grole){const[n,r]=d.grole.split(".");D.guardians[+n].role=r}
 else if(t.id==="kadd"){D.children.push({name:"",settings:cl(info.defaults)})}
 else if(d.cdel!=null){const x=D.children[+d.cdel];if(x.id&&!confirm(`Remove ${x.name}? Their history is kept unless you choose to erase it on the last step.`))return;D.children.splice(+d.cdel,1)}
 else if(d.chday){const[i,j]=d.chday.split(".").map(Number),ch=s.chores[i];ch.days=ch.days.includes(j)?ch.days.filter(x=>x!==j):[...ch.days,j].sort()}
 else if(d.chslot){const[i,v]=d.chslot.split("."),ch=s.chores[+i];ch.slots=(ch.slots||[]).some(x=>x.label===v)?ch.slots.filter(x=>x.label!==v):[...(ch.slots||[]),{label:v}]}
 else if(d.chtdel){const[i,tm]=d.chtdel.split(/\.(.+)/),ch=s.chores[+i];ch.slots=ch.slots.filter(x=>!(x.label==="Custom"&&x.time===tm))}
 else if(d.chdel!=null){const ch=s.chores[+d.chdel];if(!confirm(`Delete "${ch.name}"? Its history is kept.`))return;ch.deleted=true;(s.groups||[]).forEach(g=>{g.chores=g.chores.filter(x=>x!==ch.name)})}
 else if(t.id==="chadd")s.chores.push({name:"New chore",days:[0,1,2,3,4,5,6],slots:[{label:"Evening"}],paused:false,deleted:false,howTo:"",deadline:"",note:""}),jump(s.chores.length-1,"Added a new chore. Give it a name, days and times.");
 else if(t.id==="grpadd"){(s.groups||(s.groups=[])).push({name:"Group "+((s.groups.length)+1),mode:"one",chores:[]})}
 else if(d.grpdel!=null)s.groups.splice(+d.grpdel,1);else if(d.gmode){const[i,m]=d.gmode.split(".");s.groups[+i].mode=m}
 else if(d.gch!=null){const g=s.groups[+d.gch],n=d.gname;g.chores=g.chores.includes(n)?g.chores.filter(x=>x!==n):[...g.chores,n]}
 else if(d.prac!=null){s.practiceWeeks=(s.practiceWeeks||[]).filter(w=>w!==info.nextWeek);if(d.prac==="1"){s.practiceWeeks.push(info.nextWeek);s.practicePayout=s.weekly}}
 else if(t.id==="exadd")(s.exceptions||(s.exceptions=[])).push({date:info.nextWeek,reason:"Sick",chores:[]});else if(d.exdel!=null)s.exceptions.splice(+d.exdel,1);
 else if(d.bon!=null)s.bonus.enabled=d.bon==="1";else if(d.pay!=null)s.payoutDow=+d.pay;else return;
 err="";render()});
// ---------- 'Start setup over' + Previous setups ----------
const U=new URLSearchParams(location.search);let SN=null,RS=U.get("wipe")?"wipe":U.get("reset")?"choice":null,typed="",backedUp=false,AR=null,ARone=null;
const app=h=>{document.getElementById("app").innerHTML=h};
const dbar=()=>"";
async function loadSnaps(){try{const r=await fetch("/api/reset-all/snapshots",{cache:"no-store"});SN=r.ok?(await r.json()).snapshots.filter(x=>x.why==="reset"):[]}catch{SN=[]}}
async function undoReset(){if(!SN||!SN.length)return toast("No reset to undo");if(!confirm(`Put back “${SN[0].name||"the household"}” as it was before the reset? Anything set up since then is saved as a snapshot first, then replaced.`))return;
 const r=await fetch("/api/reset-all/undo",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({id:SN[0].id})});const j=await r.json().catch(()=>({}));
 if(!r.ok)return toast("Couldn't undo: "+(j.error||r.status));toast("Restored ✓");location.href="/"}
function renderReset(){const back=`<a class="seg off" href="/settings">Cancel</a>`;
 if(RS==="wipe")return app(`<div class="card wiz warnbox" id="rwipe"><div class="wstep">Reset all data</div><h1>⚠️ Erase everything and start fresh?</h1>
  <p>This deletes <b>all</b> data for <b>${esc(info.household?info.household.name:"this household")}</b>: household, guardians, ${(info.household?info.household.children:[]).map(c=>esc(c.name)).join(", ")||"children"}, chores, rules, allowance, check-offs, payouts and the change log. The app goes back to the first-run setup interview.</p>
  <p class="note">A snapshot is saved on the server first, so a guardian can undo this.</p>
  <label class="wq" style="margin-top:14px"><span>Type RESET to confirm</span><input type="text" id="rtype" autocomplete="off" autocapitalize="characters" spellcheck="false" value="${esc(typed)}"></label>
  ${err?`<div class="err" role="alert">${esc(err)}</div>`:""}<div class="wnav">${back}<button class="save dangerbtn" id="rgo" ${typed==="RESET"?"":"disabled"}>Erase all data</button></div>
  ${SN&&SN.length?`<div class="mut" style="margin-top:12px">Last reset: ${new Date(SN[0].takenAt).toLocaleString("en-US",{timeZone:"America/New_York",month:"short",day:"numeric",hour:"numeric",minute:"2-digit"})} ET · <button class="seg off" id="rundo">Undo the last reset</button></div>`:""}</div>`);
 if(RS==="choice")return app(`${dbar()}<div class="card wiz" id="rchoice"><div class="wstep">Start setup over</div><h1>What should happen to the history?</h1><p class="mut">Both choices clear the current household, children, chores and rules, then start the setup interview fresh. The reset is recorded in the change log either way.</p>
  <button class="opt" id="rkeep"><b>Keep history</b><span>Save past weeks, check-offs, payouts and the change log under “Previous setups” (read-only). Recommended.</span></button>
  <button class="opt danger" id="rdel"><b>Delete history</b><span>Erase it for good. You can download a backup first.</span></button><div class="wnav">${back}</div></div>`);
 if(RS==="archive")return app(`${dbar()}<div class="card wiz" id="rarch"><div class="wstep">Start setup over · keep history</div><h1>Archive and start fresh?</h1>
  <p>Everything now in the app is saved under <b>Previous setups</b>. You can look at it any time, but not change it.</p><ul class="mut"><li>${(info.household?info.household.children:[]).map(c=>esc(c.name)).join(", ")||"No children"}: past weeks, check-offs, payouts</li><li>Settings history and change log</li></ul>
  <p class="note">Then the setup interview starts with blank answers.</p><div class="wnav"><button class="seg off" id="rback">Back</button><button class="save" id="rgo">Archive and start over</button></div></div>`);
 if(RS==="delete")return app(`${dbar()}<div class="card wiz warnbox" id="rdelw"><div class="wstep">Start setup over · delete history</div><h1>⚠️ This erases history for good</h1>
  <p>Past weeks, check-offs, payouts and settings history for <b>${(info.household?info.household.children:[]).map(c=>esc(c.name)).join(", ")}</b> will be deleted. This can't be undone. (Earlier “Previous setups” and the reset log are kept.)</p>
  <a class="seg off dl" id="rbackup" href="/api/backup" download>⬇ Download backup (JSON)</a>${backedUp?`<div class="mut" id="rbdone">✓ Backup downloaded</div>`:""}
  <label class="wq" style="margin-top:14px"><span>Type RESET to confirm</span><input type="text" id="rtype" autocomplete="off" autocapitalize="characters" value="${esc(typed)}"></label>
  ${err?`<div class="err" role="alert">${esc(err)}</div>`:""}<div class="wnav"><button class="seg off" id="rback">Back</button><button class="save dangerbtn" id="rgo" ${typed==="RESET"?"":"disabled"}>Delete and start over</button></div></div>`)}
async function doReset(mode){if(mode==="wipe"){const r=await fetch("/api/reset-all",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({confirm:typed})});const j=await r.json().catch(()=>({}));
  if(!r.ok){err=j.error||("Couldn't reset ("+r.status+")");renderReset();return}
  clearDraft();toast("All data erased. Snapshot saved.");history.replaceState(null,"","/setup");RS=null;err="";typed="";info=null;D=null;step=0;await loadSnaps();await init();return}
 const r=await fetch("/api/reset",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({mode,confirm:typed})});const j=await r.json().catch(()=>({}));
 if(!r.ok){err=j.error||("Couldn't reset ("+r.status+")");renderReset();return}
 toast(mode==="archive"?"Archived. Starting fresh.":"History deleted. Starting fresh.");history.replaceState(null,"","/setup");RS=null;err="";info=null;D=null;step=0;await init()}
async function renderArchives(){if(!AR){const r=await fetch("/api/archives",{cache:"no-store"});AR=r.ok?await r.json():{archives:[],resets:[]}}
 const fmt=t=>new Date(t).toLocaleString("en-US",{timeZone:"America/New_York",month:"short",day:"numeric",year:"numeric",hour:"numeric",minute:"2-digit"})+" ET";
 let h=`${dbar()}<div class="card wiz" id="prev"><div class="wstep">Read-only</div><h1>Previous setups</h1>`;
 if(ARone){h+=`<p><b>${esc(ARone.household?ARone.household.name:"")}</b> · archived ${fmt(ARone.takenAt)} by ${esc(ARone.by)}</p>`+ARone.children.map(c=>`<div class="card rvc"><b>${esc(c.name)}</b><table class="atab"><tr><th>Week of</th><th>Misses</th><th>Paid</th></tr>${c.weeks.filter(w=>w.misses||w.payout).map(w=>`<tr><td>${A.md(w.start)}</td><td>${w.misses}</td><td>$${w.payout}</td></tr>`).join("")}</table><div class="mut">${c.checkoffs.length} check-offs · ${c.settingsAudit.length} settings changes</div></div>`).join("")+`<button class="seg off" id="aback">← All previous setups</button>`}
 else h+=(AR.archives.length?AR.archives.map(a=>`<button class="opt" data-arch="${esc(a.id)}"><b>${esc(a.name)}</b><span>${esc(a.children.join(", "))} · archived ${fmt(a.takenAt)} by ${esc(a.by)}</span></button>`).join(""):`<p class="mut">No previous setups yet.</p>`)
  +`<div class="h" style="margin-top:14px">Reset log</div>`+(AR.resets.map(r=>`<div class="mut">${fmt(r.ts)} · ${esc(r.by)} · ${r.mode==="archive"?"kept history":"deleted history"} (${esc(r.children.join(", "))})</div>`).join("")||`<div class="mut">No resets yet.</div>`);
 app(h+`<div class="wnav" style="margin-top:12px"><a class="seg off" href="/settings">← Settings</a></div></div>`)}
document.addEventListener("click",async e=>{const t=e.target.closest("button,a");if(!t)return;
 if(t.id==="rkeep"){RS="archive";renderReset()}else if(t.id==="rdel"){RS="delete";typed="";err="";renderReset()}else if(t.id==="rback"){RS="choice";err="";renderReset()}
 else if(t.id==="rgo"&&RS){t.disabled=true;await doReset(RS==="wipe"?"wipe":RS==="archive"?"archive":"delete")}else if(t.id==="rundo"){await undoReset()}
 else if(t.id==="rbackup"){backedUp=true;setTimeout(renderReset,50)}
 else if(t.dataset&&t.dataset.arch){const r=await fetch("/api/archives/"+t.dataset.arch);ARone=r.ok?await r.json():null;renderArchives()}else if(t.id==="aback"){ARone=null;renderArchives()}});
document.addEventListener("input",e=>{if(e.target.id==="rtype"){typed=e.target.value.trim();const b=document.getElementById("rgo");if(b)b.disabled=typed!=="RESET"}});
window.renderSetup=async()=>{if(U.get("archives")){if(!info){const r=await fetch("/api/setup",{cache:"no-store"});info=r.ok?await r.json():{}}return renderArchives()}
 if(RS){const r=await fetch("/api/setup",{cache:"no-store"});if(!r.ok)return app('<div class="card">Guardians only.</div>');info=await r.json();await loadSnaps();if(!info.configured){RS=null;return init()}return renderReset()}
 if(!info){await loadSnaps();init()}else render()};
})();

document.addEventListener("click",e=>{const t=e.target.closest&&e.target.closest("[data-jump]");if(!t)return;e.preventDefault();const el=document.getElementById("crow-"+t.dataset.jump);if(el){el.scrollIntoView({behavior:"smooth",block:"center"});el.classList.add("flash");setTimeout(()=>el.classList.remove("flash"),2500)}});
