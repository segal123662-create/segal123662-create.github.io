/* ============================================================
   insights.js - מנוע ההתראות.
   רץ אחרי כל שינוי בנתונים, מחשב מחדש את כל ה"התפתחויות"
   וממזג אותן לרשימת ההתראות תוך שמירה על מצב נקרא/לא נקרא.
   ============================================================ */

import { getState, categoryById, normalizeMerchant } from './store.js';
import {
  monthKey, todayISO, daysBetween, monthTotals, monthPace, categoryBreakdown,
  categoryAverage, detectRecurring, upcomingRecurring, unusualTransactions,
  suspectedDuplicates, newMerchants, money, pct, monthLabel, sum, addMonths, lastMonths,
  changeIsSignificant,
} from './analytics.js';

/* דרגות חומרה - משמשות רק למצב (טוב/רע), אף פעם לא כזהות של סדרה בגרף. */
export const SEVERITY_ORDER = { critical:4, serious:3, warning:2, info:1, good:0 };

function A(id, type, severity, icon, title, text, extra = {}){
  return { id, type, severity, icon, title, text, date: todayISO(), ...extra };
}

/**
 * מחשב את כל ההתראות מהנתונים הנוכחיים.
 * מחזיר מערך של אובייקטי התראה עם מזהה יציב (כדי שמצב "נקרא" יישמר).
 */
export function computeAlerts(){
  const st = getState();
  const tx = st.tx;
  const out = [];
  if (!tx.length) return out;

  const today = todayISO();
  const curKey = monthKey(today);
  const months = [...new Set(tx.map(t => monthKey(t.date)))].sort();
  const latestDataMonth = months[months.length - 1];
  const focusKey = latestDataMonth > curKey ? latestDataMonth : curKey;
  const prevKey = addMonths(focusKey, -1);
  const s = st.settings;

  /* ---------- 1. חיובים קבועים ---------- */
  const recurring = detectRecurring(tx).filter(r => !r.ignored);

  for (const r of recurring){
    const absDiff = Math.abs(r.diff);
    const changed = changeIsSignificant(r, s);
    const stamp = `${r.key}|${r.latestDate}`;

    if (changed && r.diff > 0){
      const sev = r.diffPct >= 25 || absDiff >= 100 ? 'critical' : 'serious';
      out.push(A(`rec-up|${stamp}`, 'recurring-up', sev, '📈',
        `החיוב הקבוע של ${r.label} עלה`,
        `החיוב האחרון היה ${money(r.latestAmount)} לעומת ${money(r.baseline)} בממוצע — עלייה של ${money(absDiff)} (${pct(r.diffPct)}). ` +
        `בקצב הזה זה ${money(absDiff * (365 / r.cadenceDays))} נוספים בשנה.`,
        { amount:absDiff, date:r.latestDate, tab:'recurring', ref:r.key }));
    }

    if (changed && r.diff < 0){
      out.push(A(`rec-down|${stamp}`, 'recurring-down', 'good', '📉',
        `החיוב הקבוע של ${r.label} ירד`,
        `${money(r.latestAmount)} במקום ${money(r.baseline)} — חיסכון של ${money(absDiff)} לכל חיוב, ` +
        `${money(absDiff * (365 / r.cadenceDays))} בשנה. שווה לוודא שלא בוטל שירות בטעות.`,
        { amount:absDiff, date:r.latestDate, tab:'recurring', ref:r.key }));
    }

    if (r.isNew){
      out.push(A(`rec-new|${r.key}`, 'recurring-new', 'info', '🆕',
        `זוהה חיוב קבוע חדש: ${r.label}`,
        `${money(r.latestAmount)} ב${r.cadenceLabel} — ${money(r.yearlyEquivalent)} בשנה. ` +
        `אם זה לא מוכר לך, כדאי לבדוק את זה מול הבנק או חברת האשראי.`,
        { amount:r.latestAmount, date:r.latestDate, tab:'recurring', ref:r.key }));
    }

    if (r.isOverdue && r.occurrences >= 3){
      out.push(A(`rec-stop|${r.key}|${r.latestDate}`, 'recurring-stopped', 'warning', '⏸️',
        `החיוב של ${r.label} לא הופיע כצפוי`,
        `היה אמור להיות מחויב בסביבות ${r.nextExpected} ולא נרשם. ` +
        `או שהשירות בוטל, או שהנתונים עדיין לא מעודכנים, או שהחיוב יגיע כפול בחודש הבא.`,
        { date:r.nextExpected, tab:'recurring', ref:r.key }));
    }

    if (r.installment && r.installment.n >= r.installment.total - 1){
      out.push(A(`rec-inst|${r.key}|${r.installment.n}`, 'installment-ending', 'good', '🏁',
        `התשלומים על ${r.label} מסתיימים`,
        `תשלום ${r.installment.n} מתוך ${r.installment.total}. מהחודש הבא ישתחררו ${money(r.latestAmount)} בחודש — ` +
        `הזדמנות טובה להפנות אותם לחיסכון לפני שהם "נעלמים".`,
        { amount:r.latestAmount, date:r.latestDate, tab:'recurring', ref:r.key }));
    }
  }

  /* חיובים צפויים בשבוע הקרוב */
  const soon = upcomingRecurring(recurring, 7);
  if (soon.length){
    const total = sum(soon.map(r => r.latestAmount));
    out.push(A(`rec-soon|${today}`, 'recurring-upcoming', 'info', '🗓️',
      `${soon.length} חיובים קבועים צפויים בשבוע הקרוב`,
      `סה״כ ${money(total)}: ${soon.slice(0, 5).map(r => `${r.label} (${money(r.latestAmount)})`).join(' · ')}` +
      (soon.length > 5 ? ` ועוד ${soon.length - 5}` : ''),
      { amount:total, tab:'recurring' }));
  }

  /* מנויים קטנים שמצטברים */
  const small = recurring.filter(r => r.latestAmount <= 60 && r.cadence === 'monthly');
  if (small.length >= 3){
    const yearly = sum(small.map(r => r.yearlyEquivalent));
    out.push(A(`subs-small|${small.length}|${Math.round(yearly)}`, 'small-subs', 'warning', '🧾',
      `${small.length} מנויים קטנים מצטברים ל-${money(yearly)} בשנה`,
      `כל אחד לבד נראה זניח: ${small.slice(0, 6).map(r => `${r.label} ${money(r.latestAmount)}`).join(' · ')}. ` +
      `ביחד זה ${money(yearly / 12)} בחודש. עבור עליהם ובטל את מה שלא היית מחדש היום.`,
      { amount:yearly, tab:'recurring' }));
  }

  /* ---------- 2. תקציב ---------- */
  const budgets = st.budgets || {};
  const curBreak = categoryBreakdown(tx, focusKey);
  for (const [catId, limit] of Object.entries(budgets)){
    if (!limit || limit <= 0) continue;
    const spent = curBreak.find(r => r.category === catId)?.total || 0;
    const ratio = spent / limit;
    const cat = categoryById(catId);
    if (ratio >= 1){
      out.push(A(`bud-over|${catId}|${focusKey}`, 'budget-exceeded', 'critical', '🚨',
        `חריגה מהתקציב: ${cat.name}`,
        `הוצאת ${money(spent)} מתוך תקציב של ${money(limit)} ל${monthLabel(focusKey)} — ` +
        `חריגה של ${money(spent - limit)} (${pct((ratio - 1) * 100)}).`,
        { amount:spent - limit, tab:'budget', ref:catId }));
    } else if (ratio >= 0.8){
      out.push(A(`bud-warn|${catId}|${focusKey}`, 'budget-warning', 'warning', '⚠️',
        `${cat.name} מתקרב לתקציב`,
        `נוצלו ${Math.round(ratio * 100)}% מהתקציב (${money(spent)} מתוך ${money(limit)}). נשארו ${money(limit - spent)}.`,
        { amount:limit - spent, tab:'budget', ref:catId }));
    }
  }

  /* ---------- 3. קפיצה בקטגוריה ---------- */
  for (const row of curBreak){
    const { avg, activeMonths } = categoryAverage(tx, row.category, focusKey, 3);
    if (activeMonths < 2 || avg <= 0) continue;
    const changePct = ((row.total - avg) / avg) * 100;
    const cat = categoryById(row.category);
    if (changePct >= s.spikePct && (row.total - avg) >= 100){
      out.push(A(`cat-up|${row.category}|${focusKey}`, 'category-spike', changePct >= 60 ? 'serious' : 'warning', '📊',
        `${cat.name}: הוצאה גבוהה מהרגיל`,
        `${money(row.total)} ב${monthLabel(focusKey)} לעומת ממוצע של ${money(avg)} בשלושת החודשים הקודמים — ` +
        `${money(row.total - avg)} יותר (${pct(changePct)}).`,
        { amount:row.total - avg, tab:'transactions', ref:row.category }));
    } else if (changePct <= -s.spikePct && (avg - row.total) >= 100){
      out.push(A(`cat-down|${row.category}|${focusKey}`, 'category-drop', 'good', '✅',
        `${cat.name}: ירידה יפה בהוצאה`,
        `${money(row.total)} ב${monthLabel(focusKey)} לעומת ממוצע של ${money(avg)} — ` +
        `${money(avg - row.total)} פחות (${pct(changePct)}). אם זה מכוון, שווה להעביר את ההפרש לחיסכון.`,
        { amount:avg - row.total, tab:'transactions', ref:row.category }));
    }
  }

  /* ---------- 4. הכנסות ---------- */
  const cur = monthTotals(tx, focusKey);
  const prev = monthTotals(tx, prevKey);
  if (prev.income > 0 && cur.income > 0){
    const d = ((cur.income - prev.income) / prev.income) * 100;
    if (d <= -10){
      out.push(A(`inc-down|${focusKey}`, 'income-drop', 'serious', '💸',
        'ההכנסות החודש נמוכות מהחודש שעבר',
        `${money(cur.income)} לעומת ${money(prev.income)} — ירידה של ${money(prev.income - cur.income)} (${pct(d)}). ` +
        `אם זה זמני, כדאי לצמצם הוצאות משתנות החודש.`,
        { amount:prev.income - cur.income, tab:'dashboard' }));
    } else if (d >= 10){
      out.push(A(`inc-up|${focusKey}`, 'income-rise', 'good', '💰',
        'ההכנסות החודש גבוהות מהרגיל',
        `${money(cur.income)} לעומת ${money(prev.income)} — ${money(cur.income - prev.income)} יותר (${pct(d)}). ` +
        `הרגע הכי טוב להעביר את התוספת לחיסכון הוא לפני שהיא נטמעת בהוצאות.`,
        { amount:cur.income - prev.income, tab:'dashboard' }));
    }
  }

  /* ---------- 5. קצב החודש ותחזית ---------- */
  const pace = monthPace(tx, focusKey);
  if (pace.isCurrent && pace.dayOfMonth >= 7 && cur.income > 0 && pace.projectedExpense > cur.income * 1.02){
    out.push(A(`pace|${focusKey}|${Math.round(pace.projectedExpense / 100)}`, 'month-pace', 'critical', '⏱️',
      'בקצב הנוכחי החודש ייסגר במינוס',
      `אחרי ${pace.dayOfMonth} ימים הוצאת ${money(cur.expense)}. בקצב הזה תסיים את החודש בכ-${money(pace.projectedExpense)} ` +
      `מול הכנסה של ${money(cur.income)} — פער של ${money(pace.projectedExpense - cur.income)}. ` +
      `כדי לאזן צריך לרדת ל-${money(Math.max(0, (cur.income - cur.expense) / Math.max(1, pace.daysInMonth - pace.dayOfMonth)))} ליום.`,
      { amount:pace.projectedExpense - cur.income, tab:'dashboard' }));
  }

  /* ---------- 6. שיעור חיסכון ---------- */
  if (cur.savingsRate !== null && prev.savingsRate !== null){
    const d = cur.savingsRate - prev.savingsRate;
    if (Math.abs(d) >= 8){
      const better = d > 0;
      out.push(A(`sav|${focusKey}|${Math.round(cur.savingsRate)}`, 'savings-rate', better ? 'good' : 'warning',
        better ? '🌱' : '🔻',
        `שיעור החיסכון ${better ? 'עלה' : 'ירד'} ל-${Math.round(cur.savingsRate)}%`,
        `בחודש שעבר: ${Math.round(prev.savingsRate)}%. ${better
          ? 'המשך ככה — כל אחוז כאן שווה יותר מכל טיפ.'
          : 'זה בדרך כלל סימן להוצאה חד-פעמית גדולה או לזחילה של הוצאות קבועות.'}`,
        { tab:'dashboard' }));
    }
  }

  /* ---------- 7. עסקאות חריגות ---------- */
  for (const u of unusualTransactions(tx, focusKey, s.unusualFactor).slice(0, 4)){
    out.push(A(`unu|${u.tx.id}`, 'unusual-tx', 'warning', '🔍',
      `עסקה חריגה: ${u.tx.merchant}`,
      `${money(u.tx.amount)} ב-${u.tx.date}, פי ${u.ratio.toFixed(1)} מהחיוב האופייני בקטגוריית ${categoryById(u.tx.category).name} ` +
      `(${money(u.median)}).`,
      { amount:u.tx.amount, date:u.tx.date, tab:'transactions', ref:u.tx.id }));
  }

  /* ---------- 8. חיוב כפול ---------- */
  for (const d of suspectedDuplicates(tx).filter(d => daysBetween(d.b.date, today) <= 60).slice(0, 4)){
    out.push(A(`dup|${d.a.id}|${d.b.id}`, 'duplicate-charge', 'serious', '👯',
      `חשד לחיוב כפול: ${d.b.merchant}`,
      `שני חיובים זהים של ${money(d.b.amount)} בהפרש של ${d.gap === 0 ? 'אותו יום' : `${d.gap} ימים`} ` +
      `(${d.a.date} ו-${d.b.date}). שווה לוודא מול בית העסק.`,
      { amount:d.b.amount, date:d.b.date, tab:'transactions', ref:d.b.id }));
  }

  /* ---------- 9. בית עסק חדש בסכום גבוה ---------- */
  const bigNew = newMerchants(tx, focusKey).filter(t => t.amount >= 400).slice(0, 3);
  for (const t of bigNew){
    out.push(A(`newm|${t.id}`, 'new-merchant', 'info', '🏷️',
      `הוצאה ראשונה ב${t.merchant}`,
      `${money(t.amount)} ב-${t.date}. זה בית עסק שלא הופיע קודם בנתונים שלך.`,
      { amount:t.amount, date:t.date, tab:'transactions', ref:t.id }));
  }

  /* ---------- 10. עמלות ---------- */
  const fees = sum(tx.filter(t => t.kind === 'expense' && t.category === 'fees' && monthKey(t.date) === focusKey).map(t => t.amount));
  if (fees >= 40){
    out.push(A(`fee|${focusKey}|${Math.round(fees)}`, 'fees', 'warning', '🏦',
      `שילמת ${money(fees)} עמלות ב${monthLabel(focusKey)}`,
      `זה ${money(fees * 12)} בשנה על כסף שלא קנה כלום. עמלות עו״ש ודמי כרטיס ניתנים למשא ומתן — ` +
      `שיחה אחת לבנק חוסכת בדרך כלל 30%-50% מזה.`,
      { amount:fees, tab:'transactions', ref:'fees' }));
  }

  /* ---------- 11. טריות הנתונים ---------- */
  const lastTxDate = tx.map(t => t.date).sort().pop();
  const staleFor = daysBetween(lastTxDate, today);
  if (staleFor >= s.staleDays){
    out.push(A(`stale|${lastTxDate}`, 'stale-data', 'warning', '🔄',
      `הנתונים לא עודכנו ${staleFor} ימים`,
      `התנועה האחרונה שרשומה היא מ-${lastTxDate}. ייבא קובץ חדש מהבנק או מחברת האשראי ` +
      `כדי שההתראות והתחזיות יישארו נכונות.`,
      { tab:'import' }));
  }

  /* ---------- 12. קטגוריות בלי תקציב ---------- */
  const topNoBudget = curBreak.filter(r => !budgets[r.category] && r.total >= 500).slice(0, 1);
  if (topNoBudget.length && Object.keys(budgets).length < 3){
    const r = topNoBudget[0];
    out.push(A(`nobud|${r.category}`, 'no-budget', 'info', '🎯',
      `אין תקציב ל${categoryById(r.category).name}`,
      `זו אחת הקטגוריות הגדולות שלך (${money(r.total)} ב${monthLabel(focusKey)}) והיא בלי תקרה. ` +
      `הגדרת תקציב היא מה שהופך את המערכת מדוח לכלי שמתריע בזמן.`,
      { amount:r.total, tab:'budget', ref:r.category }));
  }

  /* ---------- 13. סיכום שבועי ---------- */
  const week = tx.filter(t => daysBetween(t.date, today) >= 0 && daysBetween(t.date, today) < 7);
  if (week.length >= 3){
    const wkExp = sum(week.filter(t => t.kind === 'expense').map(t => t.amount));
    const wkInc = sum(week.filter(t => t.kind === 'income').map(t => t.amount));
    const weekStamp = today.slice(0, 8) + String(Math.ceil(Number(today.slice(8, 10)) / 7));
    out.push(A(`digest|${weekStamp}`, 'weekly-digest', 'info', '📋',
      'סיכום שבעת הימים האחרונים',
      `${week.length} תנועות · הוצאות ${money(wkExp)}${wkInc ? ` · הכנסות ${money(wkInc)}` : ''}. ` +
      `הקטגוריה הגדולה השבוע: ${topWeekCategory(week)}.`,
      { amount:wkExp, tab:'dashboard' }));
  }

  return out.sort((a, b) =>
    (SEVERITY_ORDER[b.severity] - SEVERITY_ORDER[a.severity]) || String(b.date).localeCompare(String(a.date)));
}

function topWeekCategory(week){
  const m = new Map();
  week.filter(t => t.kind === 'expense').forEach(t => m.set(t.category, (m.get(t.category) || 0) + t.amount));
  const top = [...m.entries()].sort((a, b) => b[1] - a[1])[0];
  return top ? `${categoryById(top[0]).name} (${money(top[1])})` : 'אין';
}

/**
 * ממזג את ההתראות המחושבות לרשימה השמורה:
 * חדשות נוספות כלא-נקראות, קיימות מתעדכנות ושומרות את מצב הקריאה,
 * וכאלה שכבר לא רלוונטיות מסומנות כהיסטוריה.
 * מחזיר את מספר ההתראות החדשות.
 */
export function refreshAlerts(){
  const st = getState();
  const computed = computeAlerts();
  const now = new Date().toISOString();
  const byId = new Map(st.alerts.map(a => [a.id, a]));
  const activeIds = new Set();
  let added = 0;

  for (const a of computed){
    activeIds.add(a.id);
    const prev = byId.get(a.id);
    if (prev){
      Object.assign(prev, a, { read:prev.read, createdAt:prev.createdAt, active:true });
    } else {
      st.alerts.push({ ...a, read:false, createdAt:now, active:true });
      added++;
    }
  }
  st.alerts.forEach(a => { if (!activeIds.has(a.id)) a.active = false; });

  // גיזום: שומרים היסטוריה סבירה בלבד
  st.alerts.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  if (st.alerts.length > 300){
    const keep = st.alerts.filter(a => a.active || !a.read).slice(0, 300);
    const rest = st.alerts.filter(a => !keep.includes(a)).slice(0, 100);
    st.alerts = [...keep, ...rest];
  }
  return added;
}

export function activeAlerts(){
  return getState().alerts.filter(a => a.active !== false);
}

export function unreadCount(){
  return getState().alerts.filter(a => !a.read && a.active !== false).length;
}

export function markAllRead(){
  getState().alerts.forEach(a => a.read = true);
}
