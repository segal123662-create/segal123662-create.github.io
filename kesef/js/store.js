/* ============================================================
   store.js - מצב האפליקציה והשמירה שלו.
   כל הנתונים נשמרים בדפדפן של המשתמש בלבד (localStorage).
   שום דבר לא נשלח לשרת - אין שרת.
   ============================================================ */

const KEY = 'kesef.state.v1';

export const EXPENSE_CATEGORIES = [
  { id:'food',      name:'מזון וסופר',        icon:'🛒' },
  { id:'dining',    name:'מסעדות ובתי קפה',   icon:'🍽️' },
  { id:'transport', name:'תחבורה ודלק',       icon:'🚗' },
  { id:'housing',   name:'דיור ומשכנתה',      icon:'🏠' },
  { id:'utilities', name:'חשבונות ותשתיות',   icon:'💡' },
  { id:'telecom',   name:'תקשורת ואינטרנט',   icon:'📱' },
  { id:'insurance', name:'ביטוח',             icon:'🛡️' },
  { id:'health',    name:'בריאות ותרופות',    icon:'💊' },
  { id:'education', name:'חינוך וילדים',      icon:'🎓' },
  { id:'shopping',  name:'קניות וביגוד',      icon:'🛍️' },
  { id:'leisure',   name:'בילוי ופנאי',       icon:'🎬' },
  { id:'subs',      name:'מנויים ודיגיטל',    icon:'🔁' },
  { id:'travel',    name:'חופשות ונסיעות',    icon:'✈️' },
  { id:'fees',      name:'עמלות וריבית',      icon:'🏦' },
  { id:'taxes',     name:'מסים וביטוח לאומי', icon:'🧾' },
  { id:'gifts',     name:'מתנות ותרומות',     icon:'🎁' },
  { id:'pets',      name:'חיות מחמד',         icon:'🐾' },
  { id:'savings',   name:'חיסכון והשקעות',    icon:'📈' },
  { id:'other',     name:'אחר',               icon:'📦' },
];

export const INCOME_CATEGORIES = [
  { id:'salary',    name:'משכורת',            icon:'💼' },
  { id:'business',  name:'הכנסה מעסק',        icon:'🏪' },
  { id:'benefits',  name:'קצבאות והחזרים',    icon:'🏛️' },
  { id:'invest',    name:'תשואות והשקעות',    icon:'📈' },
  { id:'rent-in',   name:'שכר דירה שמתקבל',   icon:'🔑' },
  { id:'gift-in',   name:'מתנות',             icon:'🎁' },
  { id:'other-in',  name:'אחר',               icon:'📦' },
];

export const ALL_CATEGORIES = [...EXPENSE_CATEGORIES, ...INCOME_CATEGORIES];

export function categoryById(id){
  return ALL_CATEGORIES.find(c => c.id === id)
      || { id:id || 'other', name:id || 'אחר', icon:'📦' };
}

function defaultState(){
  return {
    version: 1,
    settings: {
      currency: 'ILS',
      theme: 'auto',                 // auto | light | dark
      notifications: false,          // התראות דפדפן
      minPctChange: 5,               // אחוז שינוי מינימלי שמצדיק התראה על חיוב קבוע
      minAbsChange: 5,               // שקלים
      unusualFactor: 2.5,            // פי כמה מהחציון בקטגוריה נחשב חריג
      spikePct: 25,                  // אחוז חריגה מהממוצע שמפעיל התראת קטגוריה
      staleDays: 14,                 // אחרי כמה ימים בלי עדכון נתונים מזכירים
      tipsFrequencyDays: 7,          // כל כמה ימים טיפ חדש
      onboarded: false,
    },
    accounts: [
      { id:'acc-main', name:'חשבון עו״ש',   type:'bank' },
      { id:'acc-card', name:'כרטיס אשראי',  type:'card' },
    ],
    budgets: {},          // { categoryId: monthlyAmount }
    rules: {},            // { normalizedMerchant: categoryId }  - נלמד מהמשתמש
    tx: [],               // תנועות
    alerts: [],           // התראות שנשמרו (עם מצב נקרא/לא נקרא)
    recurringOverrides:{},// { recurringKey: {ignored:true, label:'...'} }
    tips: { lastShownAt:null, currentId:null, seen:[], saved:[], dismissed:[] },
    meta: { lastVisitAt:null, lastNotifiedAt:null, lastImportAt:null, createdAt:new Date().toISOString() },
  };
}

let state = defaultState();
const listeners = new Set();

/* ---------- טעינה ושמירה ---------- */

export function load(){
  try{
    const raw = localStorage.getItem(KEY);
    if (raw){
      const parsed = JSON.parse(raw);
      state = migrate({ ...defaultState(), ...parsed,
        settings: { ...defaultState().settings, ...(parsed.settings||{}) },
        meta:     { ...defaultState().meta,     ...(parsed.meta||{}) },
        tips:     { ...defaultState().tips,     ...(parsed.tips||{}) },
      });
    }
  }catch(err){
    console.warn('טעינת הנתונים נכשלה, מתחילים מחדש', err);
    state = defaultState();
  }
  return state;
}

function migrate(s){
  if (!Array.isArray(s.tx)) s.tx = [];
  if (!Array.isArray(s.alerts)) s.alerts = [];
  if (!Array.isArray(s.accounts) || !s.accounts.length) s.accounts = defaultState().accounts;
  if (!s.budgets || typeof s.budgets !== 'object') s.budgets = {};
  if (!s.rules || typeof s.rules !== 'object') s.rules = {};
  if (!s.recurringOverrides) s.recurringOverrides = {};
  s.tx = s.tx.filter(t => t && t.date && Number.isFinite(+t.amount));
  return s;
}

let saveTimer = null;
export function save({ immediate = false } = {}){
  const write = () => {
    try{
      localStorage.setItem(KEY, JSON.stringify(state));
    }catch(err){
      console.error('שמירת הנתונים נכשלה', err);
      emit('storage-error', err);
    }
  };
  if (immediate){ clearTimeout(saveTimer); write(); return; }
  clearTimeout(saveTimer);
  saveTimer = setTimeout(write, 250);
}

export function getState(){ return state; }

export function replaceState(next){
  state = migrate({ ...defaultState(), ...next });
  save({ immediate:true });
  emit('change');
}

/* ---------- מנוי לשינויים ---------- */

export function subscribe(fn){ listeners.add(fn); return () => listeners.delete(fn); }
function emit(reason, payload){ listeners.forEach(fn => fn(reason, payload)); }
export function commit(reason = 'change', payload){ save(); emit(reason, payload); }

/* ---------- עזרי מזהה וטקסט ---------- */

export function uid(prefix = 't'){
  return prefix + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
}

/** מנרמל שם בית עסק כדי שאפשר יהיה לזהות שהוא אותו אחד גם כשהניסוח משתנה. */
export function normalizeMerchant(raw){
  return String(raw || '')
    .replace(/[‎‏‪-‮]/g, '')          // סימני כיווניות
    .replace(/תשלום\s*\d+\s*(מתוך|\/)\s*\d+/g, ' ')        // "תשלום 3 מתוך 12"
    .replace(/\d+\s*תשלומים?/g, ' ')
    .replace(/(מס['׳]?\s*)?אסמכת[אה]\s*\S+/g, ' ')
    .replace(/כרטיס\s*\d+/g, ' ')
    .replace(/\b\d{4,}\b/g, ' ')                           // מספרי אסמכתה ארוכים
    .replace(/[*#|]/g, ' ')
    .replace(/[-–—_,.]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/** חתימה לזיהוי כפילויות בייבוא: תאריך + סכום + שם מנורמל. */
export function txHash(t){
  return [t.date, Math.round(Math.abs(+t.amount) * 100), normalizeMerchant(t.merchant)].join('|');
}

/* ---------- פעולות על תנועות ---------- */

export function addTx(tx){
  const rec = {
    id: uid('tx'),
    date: tx.date,
    amount: Math.abs(+tx.amount),
    kind: tx.kind === 'income' ? 'income' : 'expense',
    category: tx.category || 'other',
    merchant: (tx.merchant || '').trim() || 'ללא שם',
    note: tx.note || '',
    accountId: tx.accountId || state.accounts[0]?.id || 'acc-main',
    installment: tx.installment || null,
    createdAt: new Date().toISOString(),
  };
  rec.hash = txHash(rec);
  state.tx.push(rec);
  return rec;
}

export function updateTx(id, patch){
  const t = state.tx.find(x => x.id === id);
  if (!t) return null;
  Object.assign(t, patch);
  t.amount = Math.abs(+t.amount);
  t.hash = txHash(t);
  return t;
}

export function removeTx(id){
  const i = state.tx.findIndex(x => x.id === id);
  if (i >= 0) state.tx.splice(i, 1);
}

/** שומר את הבחירה של המשתמש כדי לסווג אוטומטית את אותו בית עסק בפעם הבאה. */
export function learnRule(merchant, categoryId){
  const key = normalizeMerchant(merchant);
  if (key && categoryId) state.rules[key] = categoryId;
}

/* ---------- מיון ושליפה ---------- */

export function sortedTx(){
  return [...state.tx].sort((a, b) =>
    a.date === b.date ? (b.createdAt || '').localeCompare(a.createdAt || '') : b.date.localeCompare(a.date));
}

export function accountName(id){
  return state.accounts.find(a => a.id === id)?.name || 'לא משויך';
}

/* ---------- ייצוא וייבוא גיבוי ---------- */

export function exportJSON(){
  return JSON.stringify({ ...state, exportedAt:new Date().toISOString() }, null, 2);
}

export function importJSON(text, { merge = false } = {}){
  const incoming = JSON.parse(text);
  if (!incoming || !Array.isArray(incoming.tx)) throw new Error('הקובץ אינו גיבוי תקין של המערכת');
  if (!merge){ replaceState(incoming); return { added: incoming.tx.length, skipped: 0 }; }

  const existing = new Map();
  state.tx.forEach(t => existing.set(t.hash || txHash(t), (existing.get(t.hash || txHash(t)) || 0) + 1));
  let added = 0, skipped = 0;
  const batch = new Map();
  incoming.tx.forEach(t => {
    const h = t.hash || txHash(t);
    batch.set(h, (batch.get(h) || 0) + 1);
    if ((existing.get(h) || 0) >= batch.get(h)){ skipped++; return; }
    state.tx.push({ ...t, id: uid('tx'), hash: h });
    added++;
  });
  Object.assign(state.budgets, incoming.budgets || {});
  Object.assign(state.rules, incoming.rules || {});
  commit('import');
  return { added, skipped };
}

export function wipe(){
  localStorage.removeItem(KEY);
  state = defaultState();
  save({ immediate:true });
  emit('change');
}
