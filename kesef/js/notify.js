/* ============================================================
   notify.js - התראות אל מחוץ למסך.
   האתר סטטי ואין לו שרת, ולכן אין דחיפה אמיתית מהענן.
   מה שכן אפשר, ומה שמיושם כאן:
     1. התראת דפדפן כשהעמוד פתוח או פועל ברקע.
     2. התקנה כאפליקציה (PWA) + בדיקה תקופתית של ה-Service Worker
        בדפדפנים שתומכים ב-Periodic Background Sync.
     3. תקציר מוכן להעתקה לוואטסאפ או למייל, למי שרוצה
        לשלוח לעצמו או למישהו אחר.
   ============================================================ */

import { getState } from './store.js';
import { activeAlerts, SEVERITY_ORDER } from './insights.js';
import { money, monthLabel, monthKey, todayISO, monthTotals } from './analytics.js';

const DB_NAME = 'kesef-notify';
const STORE = 'meta';

/* ---------------- IndexedDB קטן ל-Service Worker ---------------- */

function idb(){
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbPut(key, value){
  try{
    const db = await idb();
    await new Promise((res, rej) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(value, key);
      tx.oncomplete = res; tx.onerror = () => rej(tx.error);
    });
    db.close();
  }catch(err){ /* דפדפן חוסם אחסון - לא קריטי */ }
}

/* ---------------- הרשאות ---------------- */

export function notificationsSupported(){
  return typeof Notification !== 'undefined';
}

export function permission(){
  return notificationsSupported() ? Notification.permission : 'unsupported';
}

export async function requestPermission(){
  if (!notificationsSupported()) return 'unsupported';
  try{ return await Notification.requestPermission(); }
  catch{ return Notification.permission; }
}

/* ---------------- Service Worker ---------------- */

export async function registerServiceWorker(){
  if (!('serviceWorker' in navigator)) return null;
  try{
    const reg = await navigator.serviceWorker.register('./sw.js', { scope:'./' });
    await enablePeriodicCheck(reg);
    return reg;
  }catch(err){
    console.info('רישום Service Worker נכשל (לא קריטי):', err.message);
    return null;
  }
}

/**
 * בדיקה תקופתית ברקע. נתמך היום בעיקר בכרום על אנדרואיד
 * ורק אחרי שהאפליקציה הותקנה למסך הבית.
 */
async function enablePeriodicCheck(reg){
  if (!reg || !('periodicSync' in reg)) return false;
  try{
    const status = await navigator.permissions.query({ name:'periodic-background-sync' });
    if (status.state !== 'granted') return false;
    await reg.periodicSync.register('kesef-check', { minInterval: 24 * 60 * 60 * 1000 });
    return true;
  }catch{ return false; }
}

export async function periodicCheckAvailable(){
  if (!('serviceWorker' in navigator)) return false;
  const reg = await navigator.serviceWorker.getRegistration();
  return !!(reg && 'periodicSync' in reg);
}

/* ---------------- שליחת התראה ---------------- */

const MIN_GAP_MS = 6 * 60 * 60 * 1000;   // לא יותר מהתראה אחת ל-6 שעות

/**
 * שולח התראת דפדפן על ההתפתחויות שטרם נקראו,
 * אם המשתמש אישר ואם עברה מספיק זמן מההתראה הקודמת.
 */
export async function pushPendingAlerts({ force = false } = {}){
  const st = getState();
  if (!st.settings.notifications || permission() !== 'granted') return false;

  const last = st.meta.lastNotifiedAt ? Date.parse(st.meta.lastNotifiedAt) : 0;
  if (!force && Date.now() - last < MIN_GAP_MS) return false;

  const pending = activeAlerts()
    .filter(a => !a.read && SEVERITY_ORDER[a.severity] >= SEVERITY_ORDER.warning)
    .sort((a, b) => SEVERITY_ORDER[b.severity] - SEVERITY_ORDER[a.severity]);

  if (!pending.length) return false;

  const head = pending[0];
  const title = pending.length === 1 ? head.title : `${pending.length} עדכונים בכספים שלך`;
  const body = pending.length === 1
    ? head.text
    : pending.slice(0, 3).map(a => `${a.icon} ${a.title}`).join('\n');

  await show(title, body);
  st.meta.lastNotifiedAt = new Date().toISOString();
  return true;
}

async function show(title, body){
  const opts = {
    body, icon:'./icon.svg', badge:'./icon.svg', lang:'he', dir:'rtl',
    tag:'kesef-update', renotify:true, data:{ url: location.href },
  };
  try{
    const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : null;
    if (reg && reg.showNotification) await reg.showNotification(title, opts);
    else new Notification(title, opts);
  }catch(err){
    try{ new Notification(title, opts); }catch{ /* לא נורא */ }
  }
}

/** שולח התראת בדיקה, כדי שהמשתמש יראה שזה עובד. */
export async function sendTestNotification(){
  if (permission() !== 'granted') return false;
  await show('ההתראות פועלות ✅', 'מכאן והלאה תקבל עדכון על כל שינוי בחיובים הקבועים, חריגה מתקציב או התפתחות אחרת.');
  return true;
}

/* ---------------- תקציר לשיתוף ---------------- */

/** בונה טקסט תמציתי שאפשר להעתיק לוואטסאפ, למייל או לפתק. */
export function buildDigestText(){
  const st = getState();
  const today = todayISO();
  const months = [...new Set(st.tx.map(t => monthKey(t.date)))].sort();
  const key = months[months.length - 1] || monthKey(today);
  const t = monthTotals(st.tx, key);
  // מעדיפים את מה שטרם נקרא; אם הכול נקרא, מציגים את ההתפתחויות
  // הפעילות החשובות ביותר - תקציר ריק לא עוזר לאף אחד
  const bySeverity = (a, b) => SEVERITY_ORDER[b.severity] - SEVERITY_ORDER[a.severity];
  const unread = activeAlerts().filter(a => !a.read).sort(bySeverity);
  const alerts = (unread.length ? unread : activeAlerts().sort(bySeverity)).slice(0, 8);

  const lines = [
    `📊 סיכום כספים · ${monthLabel(key)}`,
    ``,
    `הכנסות: ${money(t.income)}`,
    `הוצאות: ${money(t.expense)}`,
    `נותר: ${money(t.net)}${t.savingsRate !== null ? ` (${Math.round(t.savingsRate)}% חיסכון)` : ''}`,
  ];
  if (alerts.length){
    lines.push('', 'התפתחויות:');
    alerts.forEach(a => lines.push(`${a.icon} ${a.title}`));
  }
  lines.push('', `נכון ל-${today}`);
  return lines.join('\n');
}

export function whatsappLink(text){
  return 'https://wa.me/?text=' + encodeURIComponent(text);
}

export function mailtoLink(text){
  return 'mailto:?subject=' + encodeURIComponent('סיכום כספים') + '&body=' + encodeURIComponent(text);
}

/**
 * שומר תקציר קצר ב-IndexedDB כדי שה-Service Worker יוכל לקרוא
 * אותו כשהוא מתעורר לבדיקה תקופתית, בלי גישה ל-localStorage.
 */
export async function syncDigestForWorker(){
  const st = getState();
  const pending = activeAlerts().filter(a => !a.read);
  const top = pending.sort((a, b) => SEVERITY_ORDER[b.severity] - SEVERITY_ORDER[a.severity])[0];
  await idbPut('digest', {
    updatedAt: Date.now(),
    enabled: !!st.settings.notifications,
    unread: pending.length,
    lastTxDate: st.tx.map(t => t.date).sort().pop() || null,
    staleDays: st.settings.staleDays,
    title: top ? top.title : null,
    text: top ? top.text : null,
    icon: top ? top.icon : '📊',
  });
}
