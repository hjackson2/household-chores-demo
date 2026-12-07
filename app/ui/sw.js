const V="__V__",C="chores-"+V,SHELL=["/","/app.css?v="+V,"/app.js?v="+V,"/queue.js?v="+V,"/help.js?v="+V,"/help.json?v="+V,"/manifest.webmanifest","/icon-192.png","/apple-touch-icon.png"];
self.addEventListener("install",e=>{self.skipWaiting();e.waitUntil(caches.open(C).then(c=>c.addAll(SHELL)).catch(()=>{}))}); // new builds take over on the next load (code is network-first anyway)
self.addEventListener("activate",e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==C).map(x=>caches.delete(x)))).then(()=>self.clients.claim())));
self.addEventListener("message",e=>{if(e.data==="SKIP_WAITING")self.skipWaiting()});
self.addEventListener("fetch",e=>{const u=new URL(e.request.url);
  if(e.request.method!=="GET"||u.origin!==location.origin||u.pathname.startsWith("/api/"))return; // API always live
  // Navigations: never mask an Access login redirect with a cached shell
  if(e.request.mode==="navigate"){e.respondWith(fetch(e.request,{redirect:"manual"}).catch(()=>caches.match("/",{ignoreSearch:true})));return}
  e.respondWith(fetch(e.request).then(r=>{if(r.ok){const cp=r.clone();caches.open(C).then(c=>c.put(e.request,cp))}return r}).catch(()=>caches.match(e.request,{ignoreSearch:u.pathname==="/"})))});
// Alerts: text-only, vibrating notification; tap opens (or focuses) the app.
self.addEventListener("push",e=>{let d={};try{d=e.data?e.data.json():{}}catch{d={body:e.data&&e.data.text()}}
  const body=String(d.body||"A chore needs attention.").slice(0,200),tag=String(d.tag||"chores");
  e.waitUntil(self.registration.showNotification(String(d.title||"Chores").slice(0,60),{body,tag,renotify:false,vibrate:[200,100,200,100,300],icon:"/icon-192.png",badge:"/icon-192.png",data:{url:"/"}}))});
self.addEventListener("notificationclick",e=>{e.notification.close();const url=new URL("/",self.location.origin).href;
  e.waitUntil(self.clients.matchAll({type:"window",includeUncontrolled:true}).then(ws=>{for(const w of ws){if(w.url.startsWith(self.location.origin)&&"focus"in w){w.navigate&&w.navigate(url).catch(()=>{});return w.focus()}}return self.clients.openWindow(url)}))});
