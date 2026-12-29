// 离线可用。每次发布的版本号不同，整套文件一起换新，不会新旧混用；新版在下次打开时生效
const CACHE='toeic-d42383ccc313',FILES=['./','bank.js','host.js','app.js','manifest.webmanifest','icon-180.png'];
self.addEventListener('install',e=>{self.skipWaiting();e.waitUntil(caches.open(CACHE).then(c=>c.addAll(FILES.map(f=>new Request(f,{cache:'reload'})))))});
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k.startsWith('toeic-')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>clients.claim()))); // 只清自己的旧版，同一网站还有别的页面
self.addEventListener('fetch',e=>{
  if(e.request.method!=='GET'||!e.request.url.startsWith(self.registration.scope))return;
  e.respondWith(caches.open(CACHE).then(async c=>{
    const hit=await c.match(e.request,{ignoreSearch:true});if(hit)return hit;
    const r=await fetch(e.request);if(r.ok)await c.put(e.request,r.clone());return r;
  }));
});
