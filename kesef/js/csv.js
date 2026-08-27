/* ============================================================
   csv.js - קריאת קבצי CSV מבנקים ומחברות אשראי בישראל.
   הקבצים האלה לא אחידים: יש קובצי כותרת מקדימים, יש עמודות
   "חובה"/"זכות" נפרדות, יש מינוס אחרי המספר, ויש תאריכים
   בשלושה פורמטים. הקוד כאן מנסה לזהות הכול לבד ומשאיר
   למשתמש אפשרות לתקן ידנית.
   ============================================================ */

/* ---------------- פענוח גולמי ---------------- */

/** מזהה את התו המפריד לפי השורה הצפופה ביותר. */
function sniffDelimiter(text){
  const lines = text.split(/\r?\n/).filter(l => l.trim()).slice(0, 12);
  const cands = [',', ';', '\t', '|'];
  let best = ',', bestScore = -1;
  for (const d of cands){
    const counts = lines.map(l => splitLine(l, d).length);
    const mode = counts.sort((a, b) => a - b)[Math.floor(counts.length / 2)] || 0;
    if (mode > bestScore){ bestScore = mode; best = d; }
  }
  return bestScore >= 2 ? best : ',';
}

function splitLine(line, delim){
  const out = [];
  let cur = '', inQ = false;
  for (let i = 0; i < line.length; i++){
    const ch = line[i];
    if (inQ){
      if (ch === '"'){
        if (line[i + 1] === '"'){ cur += '"'; i++; }
        else inQ = false;
      } else cur += ch;
    } else if (ch === '"'){ inQ = true; }
    else if (ch === delim){ out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur);
  return out.map(c => c.replace(/^﻿/, '').trim());
}

/** מפרק טקסט CSV למערך שורות, כולל תמיכה בשדות מרובי שורות בתוך גרשיים. */
export function parseCSV(text){
  const clean = String(text).replace(/^﻿/, '');
  const delim = sniffDelimiter(clean);
  const rows = [];
  let field = '', row = [], inQ = false;

  for (let i = 0; i < clean.length; i++){
    const ch = clean[i];
    if (inQ){
      if (ch === '"'){
        if (clean[i + 1] === '"'){ field += '"'; i++; }
        else inQ = false;
      } else field += ch;
      continue;
    }
    if (ch === '"'){ inQ = true; continue; }
    if (ch === delim){ row.push(field); field = ''; continue; }
    if (ch === '\r') continue;
    if (ch === '\n'){ row.push(field); rows.push(row); row = []; field = ''; continue; }
    field += ch;
  }
  row.push(field); rows.push(row);

  return rows
    .map(r => r.map(c => String(c).replace(/^﻿/, '').replace(/[‎‏‪-‮]/g, '').trim()))
    .filter(r => r.some(c => c !== ''));
}

/* ---------------- זיהוי שורת הכותרת ---------------- */

const HEADER_HINTS = ['תאריך','date','סכום','amount','חובה','זכות','debit','credit','תיאור','description','בית עסק','שם בית','פירוט','אסמכת','יתרה','balance','payee','merchant'];

/**
 * קובצי בנק ישראליים מתחילים לא פעם בכמה שורות כותרת ("תנועות בחשבון", מספר חשבון...).
 * מחפשים את השורה שהכי נראית ככותרת טבלה.
 */
export function findHeaderRow(rows){
  let best = 0, bestScore = -1;
  const limit = Math.min(rows.length, 25);
  for (let i = 0; i < limit; i++){
    const cells = rows[i].map(c => c.toLowerCase());
    if (cells.filter(Boolean).length < 2) continue;
    let score = 0;
    for (const c of cells){
      if (!c) continue;
      if (HEADER_HINTS.some(h => c.includes(h))) score += 2;
      if (!/\d/.test(c) && c.length <= 22) score += 0.25;
    }
    score += Math.min(cells.filter(Boolean).length, 8) * 0.2;
    if (score > bestScore){ bestScore = score; best = i; }
  }
  return best;
}

/* ---------------- מיפוי עמודות ---------------- */

const MAP_HINTS = {
  date:        ['תאריך העסקה','תאריך עסקה','תאריך ערך','תאריך','date','transaction date','value date'],
  chargeDate:  ['תאריך חיוב','תאריך החיוב','charge date','posting date'],
  merchant:    ['שם בית עסק','שם בית העסק','בית עסק','בית העסק','תיאור','תאור','פירוט','פרטים','סוג פעולה','תנועה','description','merchant','payee','details','narrative'],
  amount:      ['סכום חיוב','סכום החיוב','סכום עסקה','סכום העסקה','סכום בשקלים','סכום ₪','סכום','amount','sum','charge'],
  debit:       ['בחובה','חובה','debit','משיכות','חיוב'],
  credit:      ['בזכות','זכות','credit','הפקדות','זיכוי'],
  balance:     ['היתרה','יתרה','balance'],
  category:    ['קטגוריה','ענף','סוג','category'],
  note:        ['הערות','הערה','פירוט נוסף','notes','memo'],
  currency:    ['מטבע','מטבע חיוב','currency'],
};

function scoreHeader(cell, list){
  const c = String(cell).toLowerCase().trim();
  if (!c) return 0;
  for (let i = 0; i < list.length; i++){
    const h = list[i];
    if (c === h) return 100 - i;
    if (c.includes(h)) return 60 - i;
  }
  return 0;
}

/** מנחש איזו עמודה היא מה. מחזיר אינדקסים (או null). */
export function autoMap(headers){
  const map = {};
  const used = new Set();
  for (const field of ['date','chargeDate','merchant','amount','debit','credit','balance','category','note','currency']){
    let bestIdx = null, bestScore = 0;
    headers.forEach((h, i) => {
      if (used.has(i)) return;
      const sc = scoreHeader(h, MAP_HINTS[field]);
      if (sc > bestScore){ bestScore = sc; bestIdx = i; }
    });
    if (bestIdx !== null && bestScore > 0){ map[field] = bestIdx; used.add(bestIdx); }
    else map[field] = null;
  }
  // "יתרה" אינה סכום עסקה - אם בטעות נבחרה כסכום, מבטלים
  if (map.amount !== null && scoreHeader(headers[map.amount], MAP_HINTS.balance) > 0) map.amount = null;
  return map;
}

/* ---------------- פענוח ערכים ---------------- */

/** מספר מקובץ ישראלי: 1,234.56 · ‎1234.56- · (1,234.56) · ₪1,234 */
export function parseAmount(raw){
  if (raw === null || raw === undefined) return null;
  let s = String(raw).replace(/[‎‏‪-‮]/g, '').trim();
  if (!s) return null;
  let neg = false;
  if (/^\(.*\)$/.test(s)){ neg = true; s = s.slice(1, -1); }
  if (/-\s*$/.test(s)){ neg = true; s = s.replace(/-\s*$/, ''); }
  if (/^\s*-/.test(s)){ neg = true; s = s.replace(/^\s*-/, ''); }
  s = s.replace(/[₪$€£]/g, '').replace(/[\s ]/g, '');
  // אלפים בפסיק, עשרוני בנקודה. אם יש רק פסיק אחד ואחריו שתי ספרות - הוא העשרוני.
  if (/^\d{1,3}(\.\d{3})+,\d{1,2}$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d+,\d{1,2}$/.test(s)) s = s.replace(',', '.');
  else s = s.replace(/,/g, '');
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  return neg ? -n : n;
}

/** תאריך: DD/MM/YYYY · DD.MM.YY · YYYY-MM-DD · DD-MM-YYYY */
export function parseDate(raw){
  if (!raw) return null;
  const s = String(raw).replace(/[‎‏]/g, '').trim();

  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return iso(+m[1], +m[2], +m[3]);

  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/);
  if (m){
    let y = +m[3];
    if (y < 100) y += y > 70 ? 1900 : 2000;
    return iso(y, +m[2], +m[1]);   // בישראל: יום/חודש/שנה
  }

  const d = new Date(s);
  if (!isNaN(d)) return iso(d.getFullYear(), d.getMonth() + 1, d.getDate());
  return null;
}

function iso(y, m, d){
  if (!(y >= 1970 && y <= 2100) || !(m >= 1 && m <= 12) || !(d >= 1 && d <= 31)) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/* ---------------- הרכבת התנועות ---------------- */

/**
 * ממיר שורות גולמיות לתנועות לפי המיפוי.
 * signMode: 'auto' | 'negative-expense' | 'positive-expense'
 */
export function buildRows(rows, headerIdx, map, { signMode = 'auto' } = {}){
  const body = rows.slice(headerIdx + 1);
  const out = [];
  const errors = [];

  for (const r of body){
    const get = i => (i === null || i === undefined ? '' : (r[i] ?? ''));
    const date = parseDate(get(map.date)) || parseDate(get(map.chargeDate));
    if (!date) continue;                       // שורות סיכום ופסי הפרדה נופלים כאן

    let amount = null, kind = null;
    const debit  = map.debit  !== null ? parseAmount(get(map.debit))  : null;
    const credit = map.credit !== null ? parseAmount(get(map.credit)) : null;

    if (debit || credit){
      if (debit && Math.abs(debit) > 0){ amount = Math.abs(debit); kind = 'expense'; }
      else if (credit && Math.abs(credit) > 0){ amount = Math.abs(credit); kind = 'income'; }
    } else {
      const v = parseAmount(get(map.amount));
      if (v === null || v === 0) continue;
      amount = Math.abs(v);
      if (signMode === 'positive-expense') kind = v > 0 ? 'expense' : 'income';
      else if (signMode === 'negative-expense') kind = v < 0 ? 'expense' : 'income';
      else kind = v < 0 ? 'expense' : 'income';
    }

    if (amount === null || !Number.isFinite(amount) || amount === 0) continue;

    const merchant = String(get(map.merchant) || '').trim() || 'ללא שם';
    const note = [get(map.note), map.currency !== null ? get(map.currency) : '']
      .filter(x => x && !/^(ils|₪|שקל)$/i.test(x)).join(' · ');

    out.push({ date, amount, kind, merchant, note, rawCategory: String(get(map.category) || '').trim() });
  }
  return { rows: out, errors };
}

/**
 * מנחש איך לקרוא את הסימן: אם רוב הסכומים חיוביים ואין עמודת חובה/זכות,
 * סביר שמדובר בדוח כרטיס אשראי שבו כל שורה היא הוצאה.
 */
export function guessSignMode(rows, headerIdx, map){
  if (map.debit !== null || map.credit !== null) return 'auto';
  if (map.amount === null) return 'auto';
  const vals = rows.slice(headerIdx + 1, headerIdx + 200)
    .map(r => parseAmount(r[map.amount])).filter(v => v !== null && v !== 0);
  if (!vals.length) return 'auto';
  const negShare = vals.filter(v => v < 0).length / vals.length;
  return negShare < 0.15 ? 'positive-expense' : 'negative-expense';
}
