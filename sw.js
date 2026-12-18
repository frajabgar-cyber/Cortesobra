const CACHE='senalobra-013007-rce-identity';
const BASE=new URL('./',self.location.href);
const URLS=['./','./index.html','./geo.js?v=013007','./manifest.json','./manifest.json?v=rce1','./rce-icon.svg','./rce-icon-192.png','./rce-icon-512.png','./rce-icon-180.png',...Array.from({length:19},(_,i)=>'./app/part-'+String(i).padStart(2,'0')+'.txt?v=0872-1')];
self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(URLS.map(url=>new Request(new URL(url,BASE),{cache:url==='./'||url==='./index.html'?'reload':'default'})))).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('senalobra-')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{const r=e.request,u=new URL(r.url);if(r.method!=='GET'||u.origin!==BASE.origin||!u.pathname.startsWith(BASE.pathname))return;if(u.pathname===new URL('./index.html',BASE).pathname&&u.searchParams.has('__senalobra_check')){e.respondWith(fetch(r,{cache:'no-store'}));return}if(r.mode==='navigate'){e.respondWith(fetch(r,{cache:'no-store'}).then(v=>v.ok?v:caches.match(new URL('./index.html',BASE).href).then(c=>c||v)).catch(()=>caches.match(new URL('./index.html',BASE).href)));return}e.respondWith(caches.open(CACHE).then(c=>c.match(r)).then(v=>v||fetch(r)));});

