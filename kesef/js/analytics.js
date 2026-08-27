/* ============================================================
   analytics.js - חישובים על הנתונים: תאריכים, סיכומים חודשיים,
   פילוח קטגוריות וזיהוי חיובים קבועים.
   כל הפונקציות טהורות - מקבלות תנועות ומחזירות מספרים.
   ============================================================ */

import { normalizeMerchant, getState } from './store.js';

/* ---------------- תאריכים ---------------- */

export const MONTH_NAMES = ['ינואר','פברואר','מרץ','אפריל','מאי','יוני','יולי','אוגוסט','ספטמבר','אוקטובר','נובמבר','דצמבר'];

export function todayISO(){ return toISO(new Date()); }

export function toISO(d){
  const dt = (d instanceof Date) ? d : new Date(d);
  const p = n => String(n).padStart(2, '0');
  return `${dt.getFullYear()}-${p(dt.getMonth() + 1)}-${p(dt.getDate())}`;
}

export function monthKey(isoDate){ return String(isoDate).slice(0, 7); }

export function monthLabel(key, { short = false } = {}){
  const [y, m] = String(key).split('-').map(Number);
  const name = MONTH_NAMES[(m || 1) - 1] || '';
  return short ? `${name.slice(0, 3)}׳ ${String(y).slice(2)}` : `${name} ${y}`;
}

export function addMonths(key, delta){
  const [y, m] = String(key).split('-').map(Number);
  const d = new Date(y, (m - 1) + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** מספר החודשים בין שני מפתחות חודש. */
export function monthDistance(aKey, bKey){
  const [ay, am] = String(aKey).split('-').map(Number);
  const [by, bm] = String(bKey).split('-').map(Number);
  return (by - ay) * 12 + (bm - am);
}

export function daysBetween(aISO, bISO){
  return Math.round((Date.parse(bISO + 'T00:00:00') - Date.parse(aISO + 'T00:00:00')) / 86400000);
}

export function shiftDays(isoDate, n){
  const d = new Date(isoDate + 'T00:00:00');
  d.setDate(d.getDate() + n);
  return toISO(d);
}

export function daysInMonth(key){
  const [y, m] = String(key).split('-').map(Number);
  return new Date(y, m, 0).getDate();
}

/* ---------------- עיצוב מספרים ---------------- */

const ils = new Intl.NumberFormat('he-IL', { style:'currency', currency:'ILS', maximumFractionDigits:0 });
const ils2 = new Intl.NumberFormat('he-IL', { style:'currency', currency:'ILS', minimumFractionDigits:2, maximumFractionDigits:2 });
const num = new Intl.NumberFormat('he-IL', { maximumFractionDigits:0 });

export function money(n, { cents = false } = {}){
  const v = Number(n) || 0;
  return cents ? ils2.format(v) : ils.format(Math.round(v));
}
export function plain(n){ return num.format(Math.round(Number(n) || 0)); }
export function pct(n, digits = 0){
  const v = Number(n) || 0;
  return `${v >= 0 ? '' : '−'}${Math.abs(v).toFixed(digits)}%`;
}

export function median(arr){
  const a = arr.filter(Number.isFinite).slice().sort((x, y) => x - y);
  if (!a.length) return 0;
  const mid = a.length >> 1;
  return a.length % 2 ? a[mid] : (a[mid - 1] + a[mid]) / 2;
}

export function sum(arr){ return arr.reduce((s, x) => s + (Number(x) || 0), 0); }

/* ---------------- סיכומים ---------------- */

export function monthsPresent(tx){
  const set = new Set(tx.map(t => monthKey(t.date)));
  return [...set].sort();
}

/** רשימת חודשים רציפה שמסתיימת בחודש שנבחר. */
export function lastMonths(endKey, count){
  const out = [];
  for (let i = count - 1; i >= 0; i--) out.push(addMonths(endKey, -i));
  return out;
}

export function monthTotals(tx, key){
  let income = 0, expense = 0, n = 0;
  for (const t of tx){
    if (monthKey(t.date) !== key) continue;
    n++;
    if (t.kind === 'income') income += t.amount; else expense += t.amount;
  }
  return { key, income, expense, net: income - expense, count: n,
           savingsRate: income > 0 ? ((income - expense) / income) * 100 : null };
}

export function monthSeries(tx, keys){ return keys.map(k => monthTotals(tx, k)); }

/** פילוח לפי קטגוריה בחודש נתון, ממוין מהגבוה לנמוך. */
export function categoryBreakdown(tx, key, kind = 'expense'){
  const map = new Map();
  for (const t of tx){
    if (t.kind !== kind || monthKey(t.date) !== key) continue;
    const cur = map.get(t.category) || { category:t.category, total:0, count:0 };
    cur.total += t.amount; cur.count++;
    map.set(t.category, cur);
  }
  const rows = [...map.values()].sort((a, b) => b.total - a.total);
  const grand = sum(rows.map(r => r.total));
  rows.forEach(r => r.share = grand ? (r.total / grand) * 100 : 0);
  return rows;
}

/** ממוצע חודשי בקטגוריה על פני N החודשים שקדמו לחודש שנבחר. */
export function categoryAverage(tx, categoryId, endKey, months = 3){
  const keys = lastMonths(addMonths(endKey, -1), months);
  const totals = keys.map(k => sum(
    tx.filter(t => t.kind === 'expense' && t.category === categoryId && monthKey(t.date) === k).map(t => t.amount)
  ));
  const active = totals.filter(v => v > 0);
  return { avg: active.length ? sum(totals) / totals.length : 0, months: keys, totals, activeMonths: active.length };
}

/** קצב ההוצאה בחודש הנוכחי ותחזית לסופו. */
export function monthPace(tx, key){
  const totals = monthTotals(tx, key);
  const today = todayISO();
  const isCurrent = monthKey(today) === key;
  const dim = daysInMonth(key);
  const dayOfMonth = isCurrent ? Number(today.slice(8, 10)) : dim;
  const ratio = dayOfMonth / dim;
  return {
    ...totals, isCurrent, dayOfMonth, daysInMonth: dim,
    projectedExpense: ratio > 0 ? totals.expense / ratio : totals.expense,
    projectedNet: (isCurrent ? totals.income / Math.max(ratio, .2) : totals.income) - (ratio > 0 ? totals.expense / ratio : totals.expense),
  };
}

/* ---------------- זיהוי חיובים קבועים ---------------- */

const CADENCES = [
  { id:'weekly',    label:'שבועי',      days:7,   min:5,   max:9 },
  { id:'biweekly',  label:'דו-שבועי',   days:14,  min:12,  max:18 },
  { id:'monthly',   label:'חודשי',      days:30,  min:24,  max:38 },
  { id:'bimonthly', label:'דו-חודשי',   days:61,  min:50,  max:74 },
  { id:'quarterly', label:'רבעוני',     days:91,  min:80,  max:104 },
  { id:'yearly',    label:'שנתי',       days:365, min:330, max:400 },
];

function classifyCadence(gapMedian){
  return CADENCES.find(c => gapMedian >= c.min && gapMedian <= c.max) || null;
}

/** שם לתצוגה בלי סימוני תשלומים ומספרי אסמכתה. */
function cleanLabel(raw){
  return String(raw || '')
    .replace(/תשלום\s*\d+\s*(מתוך|\/)\s*\d+/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim() || String(raw || '');
}

/** גודל הקבוצה הגדולה ביותר של סכומים שנמצאים בטווח 10% זה מזה. */
function amountCluster(amounts){
  let best = 0;
  for (const a of amounts){
    const tol = Math.max(2, Math.abs(a) * 0.10);
    const n = amounts.filter(b => Math.abs(b - a) <= tol).length;
    if (n > best) best = n;
  }
  return { count:best, share: amounts.length ? best / amounts.length : 0 };
}

/**
 * חיוב חודשי אמיתי יורד בערך באותו יום בחודש. קנייה מזדמנת מפוזרת
 * על פני כל החודש. הבדיקה מחפשת יום מרכזי שסביבו מצטופפים רוב החיובים,
 * ומתחשבת בגלישה בין סוף חודש לתחילת החודש הבא.
 */
function dayOfMonthTight(dates, tolerance = 4){
  const days = dates.map(d => Number(d.slice(8, 10)));
  if (days.length < 2) return true;
  const near = (a, b) => { const raw = Math.abs(a - b); return Math.min(raw, 30.44 - raw); };
  let best = 0;
  for (const c of days){
    const n = days.filter(d => near(d, c) <= tolerance).length;
    if (n > best) best = n;
  }
  return best / days.length >= 0.8;
}

/** הקטגוריה של החיוב האחרון בקבוצה. */
function latest0Category(byDate){
  return byDate[byDate.length - 1].items[0].category;
}

/** מספר החיובים המרבי באותו חודש קלנדרי. */
function maxPerMonth(dates){
  const m = new Map();
  dates.forEach(d => m.set(d.slice(0, 7), (m.get(d.slice(0, 7)) || 0) + 1));
  return Math.max(0, ...m.values());
}

/** כמה הופעות דרושות כדי להכריז על חיוב קבוע, לפי תדירותו. */
const MIN_OCCURRENCES = { weekly:4, biweekly:3, monthly:3, bimonthly:2, quarterly:2, yearly:2 };

/**
 * קטגוריות שבהן חיוב קבוע בסכום משתנה הוא דבר רגיל: חשמל, מים, ארנונה,
 * מסים, עמלות. בכל שאר הקטגוריות - סופר, מסעדות, קניות, דלק - סכום
 * שקופץ בכל פעם אומר שזו סתם חנות שבמקרה מבקרים בה במרווח דומה,
 * ולא מנוי. שם נדרש סכום יציב כדי להיכנס לרשימה.
 */
const VARIABLE_AMOUNT_OK = new Set(['utilities','housing','telecom','insurance','taxes','fees','health','education','savings']);

/**
 * מקבץ תנועות לפי בית עסק ומחזיר את אלה שמתנהגות כמו חיוב קבוע.
 *
 * הסינון כאן מחמיר בכוונה. קנייה בסופר שלוש פעמים בחודש היא לא מנוי,
 * ולכן נדרשים גם מרווחים עקביים וגם חיוב אחד לכל היותר בכל חודש
 * (בתדירות חודשית ומעלה). יציבות הסכום נמדדת בנפרד: חשבון חשמל הוא
 * חיוב קבוע לכל דבר, גם כשהסכום שלו משתנה - ולכן הוא מסומן
 * amountStable=false במקום להיפסל.
 */
export function detectRecurring(tx, { kind = 'expense' } = {}){
  const groups = new Map();
  for (const t of tx){
    if (t.kind !== kind) continue;
    const key = normalizeMerchant(t.merchant);
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(t);
  }

  const overrides = getState().recurringOverrides || {};
  const today = todayISO();
  const out = [];

  for (const [key, items] of groups){
    if (items.length < 2) continue;
    items.sort((a, b) => a.date.localeCompare(b.date));

    // מאחדים תנועות של אותו יום - חיוב אחד שפוצל אינו שני מחזורים
    const byDate = [];
    for (const t of items){
      const last = byDate[byDate.length - 1];
      if (last && last.date === t.date){ last.amount += t.amount; last.items.push(t); }
      else byDate.push({ date:t.date, amount:t.amount, items:[t] });
    }
    if (byDate.length < 2) continue;

    const gaps = [];
    for (let i = 1; i < byDate.length; i++) gaps.push(daysBetween(byDate[i - 1].date, byDate[i].date));
    const gapMed = median(gaps);
    const cadence = classifyCadence(gapMed);
    if (!cadence) continue;
    if (byDate.length < (MIN_OCCURRENCES[cadence.id] || 3)) continue;

    // עקביות המרווחים: לפחות שלושה רבעים מהם קרובים לחציון
    const tolerance = Math.max(4, gapMed * 0.30);
    const consistent = gaps.filter(g => Math.abs(g - gapMed) <= tolerance).length;
    if (consistent / gaps.length < 0.75) continue;

    // חנות שמבקרים בה כמה פעמים בחודש איננה מנוי
    const perMonth = maxPerMonth(byDate.map(d => d.date));
    const monthlyOrSlower = ['monthly','bimonthly','quarterly','yearly'].includes(cadence.id);
    if (monthlyOrSlower && perMonth > 1) continue;
    if (!monthlyOrSlower && perMonth > 5) continue;

    // חיוב חודשי ומעלה חייב לרדת בערך באותו יום בחודש
    if (monthlyOrSlower && cadence.id !== 'yearly' && !dayOfMonthTight(byDate.map(d => d.date))) continue;

    const amounts = byDate.map(d => d.amount);
    const cluster = amountCluster(amounts);
    // "יציב" דורש גם שיעור וגם מסה: שניים מתוך שלושה זה מקרה, לא דפוס
    const amountStable = cluster.share >= 0.5 && cluster.count >= 3;

    // חיוב שהסכום שלו קופץ בכל פעם (חנות שבמקרה מבקרים בה פעם בחודש)
    // נכנס לרשימה רק אם התאריכים שלו כמו שעון לאורך זמן. כך חשבון החשמל
    // נשאר, וקנייה מזדמנת שנפלה על מרווח דומה לא הופכת ל"מנוי".
    if (!amountStable){
      if (!VARIABLE_AMOUNT_OK.has(latest0Category(byDate))) continue;
      if (byDate.length < 5) continue;
      if (consistent !== gaps.length) continue;
    }

    const latest = byDate[byDate.length - 1];
    const priorAmounts = amounts.slice(0, -1);
    const baseline = median(priorAmounts.length ? priorAmounts : amounts);
    const diff = latest.amount - baseline;
    const diffPct = baseline ? (diff / baseline) * 100 : 0;

    const nextExpected = shiftDays(latest.date, Math.round(gapMed));
    const daysLate = daysBetween(nextExpected, today);
    const installment = latest.items.find(i => i.installment)?.installment || null;

    out.push({
      key,
      label: overrides[key]?.label || cleanLabel(latest.items[0].merchant),
      ignored: !!overrides[key]?.ignored,
      category: latest.items[0].category,
      accountId: latest.items[0].accountId,
      cadence: cadence.id,
      cadenceLabel: cadence.label,
      cadenceDays: Math.round(gapMed),
      occurrences: byDate.length,
      history: byDate.map(d => ({ date:d.date, amount:d.amount })),
      amounts,
      amountStable,
      baseline,
      latestAmount: latest.amount,
      latestDate: latest.date,
      firstDate: byDate[0].date,
      diff, diffPct,
      nextExpected,
      daysUntilNext: -daysLate,
      isOverdue: daysLate > Math.max(7, gapMed * 0.25),
      isNew: daysBetween(byDate[0].date, today) <= gapMed * 3.5,
      installment,
      monthlyEquivalent: latest.amount * (30.44 / Math.max(gapMed, 1)),
      yearlyEquivalent: latest.amount * (365 / Math.max(gapMed, 1)),
    });
  }

  return out.sort((a, b) => b.monthlyEquivalent - a.monthlyEquivalent);
}

/**
 * האם השינוי האחרון בחיוב קבוע מצדיק התראה.
 * חיוב שהסכום שלו משתנה מטבעו (חשמל, מים) מקבל סף גבוה יותר,
 * אחרת הוא היה מדליק נורה כל חודש בלי שקרה דבר.
 * אותה פונקציה משמשת גם את מנוע ההתראות וגם את התצוגה,
 * כדי שלא יופיע בממשק "עלה" בלי שנשלחה על כך התראה.
 */
export function changeIsSignificant(r, settings){
  const pctGate = r.amountStable ? settings.minPctChange : Math.max(25, settings.minPctChange * 4);
  const absGate = r.amountStable ? settings.minAbsChange : Math.max(50, settings.minAbsChange * 5);
  return Math.abs(r.diff) >= absGate && Math.abs(r.diffPct) >= pctGate;
}

/** חיובים קבועים שצפויים בטווח הימים הקרוב. */
export function upcomingRecurring(recurring, days = 14){
  const today = todayISO();
  return recurring
    .filter(r => !r.ignored && !r.isOverdue)
    .map(r => ({ ...r, inDays: daysBetween(today, r.nextExpected) }))
    .filter(r => r.inDays >= 0 && r.inDays <= days)
    .sort((a, b) => a.inDays - b.inDays);
}

/* ---------------- חריגות ---------------- */

/** תנועות שגדולות באופן חריג ביחס לחציון בקטגוריה שלהן. */
export function unusualTransactions(tx, key, factor = 2.5){
  const byCat = new Map();
  for (const t of tx){
    if (t.kind !== 'expense') continue;
    if (!byCat.has(t.category)) byCat.set(t.category, []);
    byCat.get(t.category).push(t.amount);
  }
  const meds = new Map();
  for (const [cat, arr] of byCat) meds.set(cat, { med: median(arr), n: arr.length });

  return tx
    .filter(t => t.kind === 'expense' && monthKey(t.date) === key)
    .map(t => {
      const m = meds.get(t.category);
      if (!m || m.n < 5 || m.med <= 0) return null;
      const ratio = t.amount / m.med;
      return ratio >= factor && t.amount >= 150 ? { tx:t, ratio, median:m.med } : null;
    })
    .filter(Boolean)
    .sort((a, b) => b.tx.amount - a.tx.amount);
}

/** חיובים זהים באותו בית עסק בהפרש של עד 3 ימים - חשד לחיוב כפול. */
export function suspectedDuplicates(tx, withinDays = 3){
  const byKey = new Map();
  for (const t of tx){
    if (t.kind !== 'expense') continue;
    const k = normalizeMerchant(t.merchant) + '|' + Math.round(t.amount * 100);
    if (!byKey.has(k)) byKey.set(k, []);
    byKey.get(k).push(t);
  }
  const out = [];
  for (const items of byKey.values()){
    if (items.length < 2) continue;
    items.sort((a, b) => a.date.localeCompare(b.date));
    for (let i = 1; i < items.length; i++){
      const gap = daysBetween(items[i - 1].date, items[i].date);
      if (gap <= withinDays) out.push({ a:items[i - 1], b:items[i], gap });
    }
  }
  return out.sort((x, y) => y.b.date.localeCompare(x.b.date));
}

/** בתי עסק שמופיעים לראשונה בחודש הנבחר. */
export function newMerchants(tx, key){
  const firstSeen = new Map();
  for (const t of tx){
    if (t.kind !== 'expense') continue;
    const k = normalizeMerchant(t.merchant);
    if (!firstSeen.has(k) || t.date < firstSeen.get(k).date) firstSeen.set(k, t);
  }
  return [...firstSeen.values()]
    .filter(t => monthKey(t.date) === key)
    .sort((a, b) => b.amount - a.amount);
}
