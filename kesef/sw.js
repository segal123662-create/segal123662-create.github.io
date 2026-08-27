/* ============================================================
   sw.js - Service Worker.
   שני תפקידים: שמירת האפליקציה במטמון כדי שתעבוד גם בלי רשת,
   ובדיקה תקופתית ששולחת התראה כשיש התפתחות שלא נקראה.
   ============================================================ */

const CACHE = 'kesef-v1';
const ASSETS = [
  './', './index.html', './css/app.css', './icon.svg', './manifest.webmanifest',
  './js/app.js', './js/store.js', './js/analytics.js', './js/insights.js',
  './js/tips.js', './js/charts.js', './js/csv.js', './js/categorize.js', './js/notify.js',
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE)
      .then(c => c.addAll(ASSETS).catch(() => null))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

/* רשת קודם, מטמון כגיבוי - כדי שעדכון קוד יגיע מיד. */
self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  event.respondWith(
    fetch(req)
      .then(res => {
        const copy = res.clone();
        caches.open(CACHE).then(c => c.put(req, copy)).catch(() => {});
        return res;
      })
      .catch(() => caches.match(req).then(hit => hit || caches.match('./index.html')))
  );
});

/* ---------------- בדיקה תקופתית ---------------- */

function readDigest(){
  return new Promise(resolve => {
    let done = false;
    const finish = v => { if (!done){ done = true; resolve(v); } };
    try{
      const req = indexedDB.open('kesef-notify', 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains('meta')) req.result.createObjectStore('meta');
      };
      req.onerror = () => finish(null);
      req.onsuccess = () => {
        const db = req.result;
        try{
          const tx = db.transaction('meta', 'readonly');
          const get = tx.objectStore('meta').get('digest');
          get.onsuccess = () => { finish(get.result || null); db.close(); };
          get.onerror = () => { finish(null); db.close(); };
        }catch{ finish(null); }
      };
    }catch{ finish(null); }
  });
}

async function runCheck(){
  const d = await readDigest();
  if (!d || !d.enabled) return;

  if (d.unread > 0 && d.title){
    await self.registration.showNotification(
      d.unread === 1 ? d.title : `${d.unread} עדכונים בכספים שלך`,
      {
        body: d.unread === 1 ? d.text : `${d.icon} ${d.title}`,
        icon:'./icon.svg', badge:'./icon.svg', lang:'he', dir:'rtl',
        tag:'kesef-update', renotify:true, data:{ url:'./' },
      }
    );
    return;
  }

  if (d.lastTxDate){
    const days = Math.round((Date.now() - Date.parse(d.lastTxDate + 'T00:00:00')) / 86400000);
    if (days >= (d.staleDays || 14)){
      await self.registration.showNotification('הנתונים שלך לא עודכנו', {
        body:`התנועה האחרונה היא מלפני ${days} ימים. ייבוא קובץ חדש ישאיר את ההתראות מדויקות.`,
        icon:'./icon.svg', badge:'./icon.svg', lang:'he', dir:'rtl', tag:'kesef-stale',
        data:{ url:'./' },
      });
    }
  }
}

self.addEventListener('periodicsync', event => {
  if (event.tag === 'kesef-check') event.waitUntil(runCheck());
});

self.addEventListener('sync', event => {
  if (event.tag === 'kesef-check') event.waitUntil(runCheck());
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type:'window', includeUncontrolled:true });
    const hit = all.find(c => c.url.includes('/kesef'));
    if (hit) return hit.focus();
    return self.clients.openWindow('./');
  })());
});
