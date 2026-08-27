/* ============================================================
   tips.js - טיפים לייעול וחיסכון.
   שני מקורות: טיפים שמחושבים מהנתונים האמיתיים (החזקים),
   וקטלוג טיפים כלליים שמתחלף כדי שתמיד יהיה מה להראות.
   ============================================================ */

import { getState, categoryById } from './store.js';
import {
  monthKey, todayISO, daysBetween, categoryBreakdown, categoryAverage, detectRecurring,
  monthTotals, money, sum, addMonths, median,
} from './analytics.js';

/* ---------------- קטלוג כללי ---------------- */

const CATALOG = [
  { id:'g-fees',    t:'עמלות בנק זה הדבר הכי קל להוריד', b:'שיחה אחת למוקד ובקשה למסלול עמלות קבוע חוסכת בדרך כלל 20-40 ₪ בחודש. אם מסרבים, בקש לעבור למחלקת שימור. מעבר בנק היום נעשה אונליין תוך כמה ימים.' },
  { id:'g-cell',    t:'חבילת הסלולר שלך כנראה יקרה מדי', b:'המחיר שנקבע לפני שלוש שנים כמעט תמיד גבוה מהמחיר של היום. בדוק מה המחיר לחדשים באותה חברה ובקש להשוות. זה 20-60 ₪ בחודש בשיחה של עשר דקות.' },
  { id:'g-insure',  b:'ריכוז ביטוחים (רכב, דירה, בריאות) אצל סוכן אחד או השוואה שנתית באתר "הר הביטוח" חושפים כפילויות. אנשים רבים משלמים על שתי פוליסות שמכסות את אותו דבר.', t:'בדיקת ביטוחים פעם בשנה' },
  { id:'g-24h',     t:'כלל 24 השעות', b:'על כל קנייה לא מתוכננת מעל 200 ₪ — חכה יום. חלק גדול מהקניות פשוט לא קורות אחרי שהרגע עובר. זה לא ויתור, זה רק דחייה.' },
  { id:'g-auto',    t:'חיסכון שקורה לבד הוא היחיד ששורד', b:'הגדר הוראת קבע לחיסכון ליום שאחרי המשכורת, לא לסוף החודש. מה שנשאר בסוף החודש אף פעם לא נשאר.' },
  { id:'g-list',    t:'רשימה לסופר מורידה 15%-20%', b:'קנייה עם רשימה, אחרי אוכל, ובלי ילדים — שלושת המשתנים שהכי משפיעים על הסכום בקופה. גם מעבר למותג הפרטי באותם מוצרים בדיוק חוסך עשרות אחוזים.' },
  { id:'g-review',  t:'סקירת מנויים רבעונית', b:'פעם ברבעון עבור על כל החיובים הקבועים ושאל על כל אחד: "הייתי נרשם לזה היום במחיר הזה?". מה שלא — מבטלים. ההתנגדות הפסיכולוגית לבטל גבוהה בהרבה מהתועלת שבשירות.' },
  { id:'g-cash',    t:'מזומן למעטפות לקטגוריה הבעייתית', b:'לקטגוריה שבורחת (מסעדות, קניות) — משוך מזומן בתחילת החודש והשתמש רק בו. כשהמעטפה נגמרת, נגמר. זה עובד כי כאב התשלום במזומן גבוה מבכרטיס.' },
  { id:'g-buffer',  t:'קרן חירום לפני כל השקעה', b:'שלוש עד שש משכורות בפיקדון נזיל. בלי זה, כל תקלה ברכב הופכת להלוואה. עם זה, אפשר לקחת סיכונים חכמים במקום אחר.' },
  { id:'g-debt',    t:'סדר החזר חובות', b:'שלם קודם את החוב עם הריבית הגבוהה ביותר (בדרך כלל מסגרת עו״ש או אשראי חוץ־בנקאי), גם אם הוא לא הגדול ביותר. מתמטית זה תמיד עדיף.' },
  { id:'g-elect',   t:'מעבר לספק חשמל פרטי', b:'הנחות של 5%-20% על צריכת החשמל ניתנות בשיחה אחת ובלי החלפת תשתית. מי שלא בדק בשנתיים האחרונות כמעט בטוח משלם מחיר מלא.' },
  { id:'g-groc',    t:'חודש בלי לקנות אוכל בחוץ', b:'לא לתמיד — חודש. הסכום שמתגלה בסוף הוא בדרך כלל מפתיע, והוא הבסיס לתקציב ריאלי במקום למשאלה.' },
  { id:'g-price',   t:'השוואת מחירים לפני קנייה גדולה', b:'על כל קנייה מעל 500 ₪ — חמש דקות של השוואה באתרי השוואת מחירים. התשואה השעתית על חמש הדקות האלה גבוהה מכל עבודה.' },
  { id:'g-round',   t:'עיגול לחיסכון', b:'רוב הבנקים והאפליקציות מאפשרים לעגל כל עסקה למעלה ולהעביר את ההפרש לחיסכון. זה חיסכון שלא מרגישים בכלל ומצטבר ל-100-300 ₪ בחודש.' },
  { id:'g-renew',   t:'חידושים אוטומטיים הם המלכודת', b:'ביטוח, אנטי־וירוס, אחסון בענן, חדר כושר — כולם מחדשים לבד במחיר מלא. שים תזכורת ביומן שבועיים לפני כל חידוש שנתי.' },
  { id:'g-goal',    t:'תן ליעד שם', b:'"חיסכון" זה הפשטה. "טיול ליוון באוגוסט" זה משהו שקל לוותר בשבילו על משלוח. יעד עם שם ותאריך מכפיל את הסיכוי שהחיסכון ישרוד.' },
  { id:'g-fuel',    t:'תדלוק בשירות עצמי ומועדוני דלק', b:'ההפרש בין מלא לעצמי הוא כ-0.25 ₪ לליטר, ומועדוני הדלק מוסיפים הנחה. למי שמתדלק 150 ליטר בחודש זה כ-800 ₪ בשנה.' },
  { id:'g-sub-year',t:'מנוי שנתי במקום חודשי — רק אחרי שלושה חודשים', b:'שנתי זול ב-15%-25%, אבל רק אם באמת משתמשים. הכלל: עבור לשנתי רק בשירות שהשתמשת בו ברצף שלושה חודשים.' },
  { id:'g-food-w',  t:'בזבוז מזון הוא הוצאה שקופה', b:'משק בית ממוצע זורק כ-20% מהאוכל שהוא קונה. תכנון של שלוש ארוחות קדימה ובדיקת המקרר לפני הקנייה מחזירים חלק גדול מזה ישירות לכיס.' },
  { id:'g-kids',    t:'הוצאות ילדים: החוגים מצטברים בשקט', b:'שלושה חוגים בשלושים שקלים כל אחד הם 1,080 ₪ בחודש עם הציוד. שווה לבחור שניים שהילד באמת אוהב במקום ארבעה "כי כולם".' },
  { id:'g-check',   t:'חמש דקות בשבוע מספיקות', b:'לא צריך לנהל תקציב כל יום. חמש דקות בשבוע קבועות — לעבור על התנועות, לסווג, לקרוא התראות. מה שלא נבדק, לא משתפר.' },
  { id:'g-pension', t:'דמי ניהול בפנסיה הם ההוצאה הכי גדולה שלא רואים', b:'הפרש של 0.5% בדמי ניהול שווה מאות אלפי שקלים לאורך הקריירה. בקשה להוזלה מול הגוף המנהל, או מעבר, נעשית בטופס אחד.' },
];

/* ---------------- טיפים אישיים מהנתונים ---------------- */

function personalTips(){
  const st = getState();
  const tx = st.tx;
  const out = [];
  if (tx.length < 5) return out;

  const today = todayISO();
  const months = [...new Set(tx.map(t => monthKey(t.date)))].sort();
  const key = months[months.length - 1];
  const totals = monthTotals(tx, key);
  const breakdown = categoryBreakdown(tx, key);
  const recurring = detectRecurring(tx).filter(r => !r.ignored);

  /* הקטגוריה הגדולה שבאמת ניתן לצמצם - אין טעם להציע לחתוך רבע משכר דירה */
  const FIXED = new Set(['housing','taxes','savings','insurance','fees','education']);
  const top = breakdown.find(r => !FIXED.has(r.category));
  if (top && top.total >= 300){
    const cat = categoryById(top.category);
    out.push({
      id:`p-top-${top.category}-${key}`, personal:true, kicker:'מהנתונים שלך',
      t:`${cat.name} היא ההוצאה הגדולה שלך`,
      b:`${money(top.total)} — ${Math.round(top.share)}% מכלל ההוצאות. חיתוך של 25% דווקא כאן שווה יותר מלחסוך במקום אחר, כי הבסיס גדול.`,
      save:`חיסכון פוטנציאלי: ${money(top.total * 0.25 * 12)} בשנה`,
    });
  }

  /* המנוי היקר ביותר */
  const topSub = recurring.filter(r => ['subs','telecom','leisure','insurance'].includes(r.category))
    .sort((a, b) => b.yearlyEquivalent - a.yearlyEquivalent)[0];
  if (topSub){
    out.push({
      id:`p-sub-${topSub.key}`, personal:true, kicker:'חיוב קבוע',
      t:`${topSub.label} עולה לך ${money(topSub.yearlyEquivalent)} בשנה`,
      b:`${money(topSub.latestAmount)} ב${topSub.cadenceLabel}. זה סכום שקל לא לשים לב אליו כי הוא מפוצל. שיחה אחת של בקשת הנחה או מעבר לחבילה זולה יותר משנה את המספר הזה לצמיתות.`,
      save:`הורדה של 20% = ${money(topSub.yearlyEquivalent * 0.2)} בשנה`,
    });
  }

  /* מסעדות ומשלוחים מול סופר */
  const dining = breakdown.find(r => r.category === 'dining');
  const food = breakdown.find(r => r.category === 'food');
  if (dining && dining.total >= 400){
    const ratio = food?.total ? dining.total / food.total : null;
    out.push({
      id:`p-dining-${key}`, personal:true, kicker:'הרגל שמצטבר',
      t:`אכילה בחוץ ומשלוחים: ${money(dining.total)} החודש`,
      b: ratio && ratio > 0.5
        ? `זה ${Math.round(ratio * 100)}% מהסכום שאתה מוציא בסופר. שתי ארוחות פחות בשבוע מחוץ לבית מחזירות ${money(dining.total * 0.3)} בחודש בלי להרגיש כמו ויתור.`
        : `כל ארוחה לבד נראית קטנה. שתי ארוחות פחות בשבוע שוות ${money(dining.total * 0.3)} בחודש.`,
      save:`${money(dining.total * 0.3 * 12)} בשנה`,
    });
  }

  /* עמלות */
  const fees = breakdown.find(r => r.category === 'fees');
  if (fees && fees.total >= 25){
    out.push({
      id:`p-fees-${key}`, personal:true, kicker:'כסף שנעלם',
      t:`${money(fees.total)} עמלות החודש`,
      b:'עמלות עו״ש, דמי כרטיס וריבית מסגרת הן ההוצאה היחידה שלא קונה כלום. הבנקים מעניקים מסלול עמלות מוזל כמעט לכל מי שמבקש, במיוחד למי שמאיים לעבור.',
      save:`ביטול מחצית = ${money(fees.total * 6)} בשנה`,
    });
  }

  /* שיעור חיסכון */
  if (totals.income > 0){
    const rate = totals.savingsRate;
    if (rate !== null && rate < 10){
      out.push({
        id:`p-rate-${key}`, personal:true, kicker:'התמונה הגדולה',
        t: rate < 0 ? 'החודש הזה נסגר במינוס' : `שיעור החיסכון שלך הוא ${Math.round(rate)}%`,
        b:`מהכנסה של ${money(totals.income)} נשארו ${money(totals.net)}. היעד המקובל הוא 15%-20%. כדי להגיע ל-15% צריך להעביר ${money(totals.income * 0.15 - totals.net)} בחודש — זה בדרך כלל שתיים-שלוש החלטות, לא עשרים.`,
        save:`יעד: ${money(totals.income * 0.15)} בחודש`,
      });
    } else if (rate !== null && rate >= 20){
      out.push({
        id:`p-rate-good-${key}`, personal:true, kicker:'עובד יפה',
        t:`אתה חוסך ${Math.round(rate)}% מההכנסה`,
        b:`${money(totals.net)} מתוך ${money(totals.income)}. בשלב הזה השאלה כבר לא איך לחסוך אלא איפה הכסף שוכב: כסף שיושב בעו״ש מאבד ערך. פיקדון נזיל או קרן כספית זה מינימום.`,
        save:`${money(totals.net * 12)} בשנה`,
      });
    }
  }

  /* חיובים קבועים שעלו */
  const risen = recurring.filter(r => r.diff > 0 && r.diffPct >= 5).sort((a, b) => b.diff - a.diff)[0];
  if (risen){
    out.push({
      id:`p-risen-${risen.key}-${risen.latestDate}`, personal:true, kicker:'זחילת מחיר',
      t:`${risen.label} התייקר בשקט`,
      b:`מ-${money(risen.baseline)} ל-${money(risen.latestAmount)}. עליות קטנות בחיובים קבועים הן הדרך המרכזית שבה תקציב נשחק — הן לא מורגשות בחודש בודד ומצטברות לאורך שנה.`,
      save:`החזרה למחיר הקודם = ${money(risen.diff * (365 / risen.cadenceDays))} בשנה`,
    });
  }

  /* קטגוריה שעלתה מול הממוצע */
  for (const row of breakdown.slice(0, 6)){
    const { avg, activeMonths } = categoryAverage(tx, row.category, key, 3);
    if (activeMonths >= 2 && avg > 0 && row.total > avg * 1.4 && row.total - avg >= 200){
      out.push({
        id:`p-spike-${row.category}-${key}`, personal:true, kicker:'שינוי מגמה',
        t:`${categoryById(row.category).name} קפצה החודש`,
        b:`${money(row.total)} מול ממוצע של ${money(avg)}. אם זו הוצאה חד־פעמית זה בסדר גמור — אבל אם החודש הבא ייראה אותו דבר, זו כבר רמה חדשה שצריך לתקצב.`,
        save:`חזרה לממוצע = ${money(row.total - avg)} בחודש`,
      });
      break;
    }
  }

  /* מספר מנויים קטנים */
  const small = recurring.filter(r => r.latestAmount <= 60 && r.cadence === 'monthly');
  if (small.length >= 3){
    out.push({
      id:`p-small-${small.length}`, personal:true, kicker:'הצטברות שקטה',
      t:`${small.length} מנויים קטנים = ${money(sum(small.map(r => r.yearlyEquivalent)))} בשנה`,
      b:`${small.slice(0, 5).map(r => r.label).join(', ')}. אף אחד מהם לא מצדיק לבד מחשבה, ולכן אף אחד מהם לא נבדק. עבור עליהם עכשיו — זה לוקח חמש דקות פעם בשנה.`,
      save:`ביטול שלושה = ${money(sum(small.slice(0, 3).map(r => r.yearlyEquivalent)))} בשנה`,
    });
  }

  return out;
}

/* ---------------- בחירה והצגה ---------------- */

/** כל הטיפים הרלוונטיים: אישיים קודם, אחר כך כלליים שלא נדחו. */
export function allTips(){
  const st = getState();
  const dismissed = new Set(st.tips.dismissed || []);
  const personal = personalTips().filter(t => !dismissed.has(t.id));
  const general = CATALOG
    .filter(t => !dismissed.has(t.id))
    .map(t => ({ ...t, personal:false, kicker:'טיפ כללי' }));
  return [...personal, ...general];
}

/**
 * טיפ התקופה. מתחלף אחת לכמה ימים לפי ההגדרה,
 * ומעדיף טיפ אישי שעוד לא הוצג.
 */
export function currentTip(){
  const st = getState();
  const tips = allTips();
  if (!tips.length) return null;

  const seen = new Set(st.tips.seen || []);
  const days = st.settings.tipsFrequencyDays || 7;
  const last = st.tips.lastShownAt;
  const stillFresh = last && daysBetween(String(last).slice(0, 10), todayISO()) < days;

  // טיפ אישי תמיד גובר על טיפ כללי ששמור מקודם: אם המשתמש הכניס נתונים
  // אחרי שנבחר טיפ כללי, אין סיבה להמשיך להראות לו עצה גנרית עד סוף השבוע.
  const pendingPersonal = tips.find(t => t.personal && !seen.has(t.id));
  if (stillFresh && st.tips.currentId){
    const found = tips.find(t => t.id === st.tips.currentId);
    if (found && (found.personal || !pendingPersonal)) return found;
  }

  const next = pendingPersonal
            || tips.find(t => !seen.has(t.id))
            || tips[0];

  st.tips.currentId = next.id;
  st.tips.lastShownAt = new Date().toISOString();
  st.tips.seen = [...new Set([...(st.tips.seen || []), next.id])].slice(-80);
  return next;
}

/** מאלץ החלפה לטיפ הבא. */
export function nextTip(){
  const st = getState();
  st.tips.lastShownAt = null;
  const cur = st.tips.currentId;
  const tips = allTips().filter(t => t.id !== cur);
  if (!tips.length) return currentTip();
  const seen = new Set(st.tips.seen || []);
  const next = tips.find(t => t.personal && !seen.has(t.id)) || tips.find(t => !seen.has(t.id)) || tips[0];
  st.tips.currentId = next.id;
  st.tips.lastShownAt = new Date().toISOString();
  st.tips.seen = [...new Set([...(st.tips.seen || []), next.id])].slice(-80);
  return next;
}

export function dismissTip(id){
  const st = getState();
  st.tips.dismissed = [...new Set([...(st.tips.dismissed || []), id])];
  if (st.tips.currentId === id) st.tips.lastShownAt = null;
}

export function toggleSaveTip(id){
  const st = getState();
  const saved = new Set(st.tips.saved || []);
  saved.has(id) ? saved.delete(id) : saved.add(id);
  st.tips.saved = [...saved];
  return saved.has(id);
}

export function isSaved(id){ return (getState().tips.saved || []).includes(id); }
