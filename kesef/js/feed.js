/* ============================================================
   feed.js - קליטת תנועות מ-JSON.
   הצד השני של החיבור: כל מקור חיצוני - שירות Open Banking,
   סקריפט שרץ אצלך, ייצוא מאפליקציה אחרת - מייצר JSON,
   והמערכת קולטת אותו דרך אותו צינור של ה-CSV.

   הקובץ הזה לא מכיר שום ספק ולא מחזיק שום מפתח. הוא רק
   מזהה שמות שדות מקובלים וממיר אותם למבנה הפנימי.
   ============================================================ */

/* שמות שדה נרדפים. הסדר קובע עדיפות. */
const F = {
  date: ['date','valueDate','bookingDate','transactionDate','postingDate','operationDate',
         'executionDate','chargeDate','purchaseDate','datetime','timestamp','time',
         'תאריך','תאריך_עסקה','תאריך_חיוב'],
  amount: ['amount','sum','value','transactionAmount','billingAmount','originalAmount',
           'chargeAmount','instructedAmount','סכום','סכום_חיוב','סכום_עסקה'],
  debit: ['debitAmount','debit','withdrawal','חובה'],
  credit: ['creditAmount','credit','deposit','זכות'],
  merchant: ['merchantName','merchant','businessName','payee','counterparty','creditorName',
             'debtorName','description','narrative','details','remittanceInformation',
             'name','title','subject','text','שם_בית_עסק','בית_עסק','תיאור','פירוט'],
  indicator: ['creditDebitIndicator','direction','kind','type','transactionType','indicator','flow'],
  category: ['category','categoryName','categoryId','group','קטגוריה'],
  note: ['note','memo','comment','comments','additionalInformation','additionalInfo',
         'reference','endToEndId','הערה','הערות'],
  currency: ['currency','currencyCode','iso','מטבע'],
  account: ['accountId','accountNumber','account','iban','cardNumber','maskedPan','last4'],
  id: ['transactionId','entryReference','id','uuid','reference'],
};

/** קריאה לא תלוית רישיות, כולל שדות מקוננים בסגנון {amount:{amount,currency}} */
function pick(obj, names){
  const keys = Object.keys(obj);
  for (const name of names){
    const hit = keys.find(k => k.toLowerCase() === name.toLowerCase());
    if (hit === undefined) continue;
    const v = obj[hit];
    if (v === null || v === undefined || v === '') continue;
    return v;
  }
  return undefined;
}

/** ISO 20022 עוטף סכומים באובייקט. מחזיר {value, currency}. */
function unwrapAmount(raw){
  if (raw === null || raw === undefined) return { value:null, currency:null };
  if (typeof raw === 'object'){
    const inner = pick(raw, ['amount','value','sum']);
    return { value: toNumber(inner), currency: pick(raw, F.currency) ?? null };
  }
  return { value: toNumber(raw), currency: null };
}

function toNumber(raw){
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  let s = String(raw).replace(/[‎‏‪-‮]/g, '').trim();
  let neg = false;
  if (/^\(.*\)$/.test(s)){ neg = true; s = s.slice(1, -1); }
  if (/-\s*$/.test(s)){ neg = true; s = s.replace(/-\s*$/, ''); }
  if (/^\s*-/.test(s)){ neg = true; s = s.replace(/^\s*-/, ''); }
  s = s.replace(/[₪$€£\s ]/g, '').replace(/,/g, '');
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  return neg ? -n : n;
}

/** תאריך: ISO, חותמת זמן במילישניות, או פורמט מקומי יום/חודש/שנה. */
function toISODate(raw){
  if (raw === null || raw === undefined || raw === '') return null;

  if (typeof raw === 'number' || /^\d{10,13}$/.test(String(raw))){
    const n = Number(raw);
    const d = new Date(n < 1e11 ? n * 1000 : n);   // שניות או מילישניות
    return isNaN(d) ? null : fmt(d.getFullYear(), d.getMonth() + 1, d.getDate());
  }

  const s = String(raw).replace(/[‎‏]/g, '').trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return fmt(+m[1], +m[2], +m[3]);

  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/);
  if (m){
    let y = +m[3];
    if (y < 100) y += y > 70 ? 1900 : 2000;
    return fmt(y, +m[2], +m[1]);                    // בישראל: יום/חודש/שנה
  }

  const d = new Date(s);
  return isNaN(d) ? null : fmt(d.getFullYear(), d.getMonth() + 1, d.getDate());
}

function fmt(y, mo, d){
  if (!(y >= 1970 && y <= 2100) || !(mo >= 1 && mo <= 12) || !(d >= 1 && d <= 31)) return null;
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** האם המחוון אומר "כסף נכנס". מחזיר true/false, או null כשאין מחוון. */
function readIndicator(raw){
  if (raw === null || raw === undefined || raw === '') return null;
  const s = String(raw).toLowerCase().trim();
  if (/^(crdt|credit|income|in|inflow|deposit|receipt|זכות|הכנסה)$/.test(s)) return true;
  if (/^(dbit|debit|expense|out|outflow|withdrawal|payment|charge|purchase|חובה|הוצאה)$/.test(s)) return false;
  return null;
}

/** מוצא את מערך התנועות בתוך המעטפת, יהיה מבנה התשובה אשר יהיה. */
function extractList(payload){
  if (Array.isArray(payload)) return { list:payload, source:'מערך' };

  if (payload && typeof payload === 'object'){
    // Berlin Group / NextGenPSD2: transactions:{booked:[],pending:[]}
    const t = payload.transactions;
    if (t && !Array.isArray(t) && typeof t === 'object'){
      const merged = [...(t.booked || []), ...(t.pending || [])];
      if (merged.length) return { list:merged, source:'Berlin Group (booked + pending)' };
    }
    for (const key of ['transactions','data','items','results','records','entries','rows','list']){
      if (Array.isArray(payload[key])) return { list:payload[key], source:key };
    }
    // חשבונות שכל אחד מהם מחזיק תנועות משלו
    for (const key of ['accounts','cards']){
      if (Array.isArray(payload[key])){
        const merged = payload[key].flatMap(a => {
          const inner = extractList(a);
          return inner.list.map(x => ({ ...x, __account: a.id || a.accountId || a.name || a.maskedPan }));
        });
        if (merged.length) return { list:merged, source:key };
      }
    }
  }
  return { list:[], source:null };
}

export function looksLikeJSON(text){
  const t = String(text || '').trim();
  return t.startsWith('[') || t.startsWith('{');
}

/** גיבוי של המערכת עצמה, שצריך ללכת למסלול השחזור ולא לייבוא. */
export function isBackup(payload){
  return !!(payload && !Array.isArray(payload) && Array.isArray(payload.tx) && payload.version);
}

/**
 * ממיר JSON חיצוני לשורות במבנה שהייבוא מכיר:
 * { date, amount, kind, merchant, note, rawCategory }
 */
export function parseFeed(payload){
  const { list, source } = extractList(payload);
  const rows = [];
  const warnings = [];
  let skipped = 0;
  const currencies = new Set();

  for (const raw of list){
    if (!raw || typeof raw !== 'object'){ skipped++; continue; }

    const date = toISODate(pick(raw, F.date));
    if (!date){ skipped++; continue; }

    let value = null, incoming = readIndicator(pick(raw, F.indicator));

    const dv = unwrapAmount(pick(raw, F.debit));
    const cv = unwrapAmount(pick(raw, F.credit));
    if (dv.value){ value = Math.abs(dv.value); incoming = false; }
    else if (cv.value){ value = Math.abs(cv.value); incoming = true; }
    else {
      const av = unwrapAmount(pick(raw, F.amount));
      if (av.currency) currencies.add(String(av.currency).toUpperCase());
      if (av.value === null || av.value === 0){ skipped++; continue; }
      // בלי מחוון מפורש, הסימן הוא שקובע
      if (incoming === null) incoming = av.value > 0;
      value = Math.abs(av.value);
    }
    if (value === null || !Number.isFinite(value) || value === 0){ skipped++; continue; }

    const cur = pick(raw, F.currency);
    if (cur) currencies.add(String(cur).toUpperCase());

    const merchant = String(pick(raw, F.merchant) ?? '').trim() || 'ללא שם';
    const noteParts = [pick(raw, F.note), raw.__account].filter(Boolean).map(String);

    rows.push({
      date,
      amount: value,
      kind: incoming ? 'income' : 'expense',
      merchant,
      note: noteParts.join(' · '),
      rawCategory: String(pick(raw, F.category) ?? '').trim(),
    });
  }

  const foreign = [...currencies].filter(c => c && !['ILS','NIS','₪'].includes(c));
  if (foreign.length){
    warnings.push(`בקובץ יש סכומים במטבעות ${foreign.join(', ')}. הם נקלטו כמו שהם, בלי המרה לשקלים.`);
  }
  if (!list.length){
    warnings.push('לא נמצא מערך תנועות בקובץ. נתמכים מערך ישיר, או אובייקט עם transactions / data / items / accounts.');
  }
  if (skipped){
    warnings.push(`${skipped} רשומות דולגו כי חסר בהן תאריך או סכום.`);
  }

  return { rows, skipped, source, warnings };
}
