/* ============================================================
   charts.js - גרפים ב-SVG ישיר, בלי ספריות חיצוניות.
   כללי העיצוב: קווים דקים, רשת עדינה, פער של 2px בין עמודות
   צמודות, מקרא תמיד כשיש שתי סדרות, ותווית ישירה רק במקום
   שבו היא באמת מוסיפה. לכל גרף יש גם תצוגת טבלה מקבילה.

   חשוב לגבי כיווניות: ה-SVG יורש direction:rtl מהעמוד, ולכן
   text-anchor מתהפך - "start" הוא הקצה הימני של הטקסט ו-"end"
   הוא הקצה השמאלי. הקוד כאן מציין direction במפורש כדי שההתנהגות
   לא תהיה תלויה בהורשה, ומשתמש בעוגנים לפי המשמעות ב-RTL.
   ============================================================ */

import { money, plain, monthLabel } from './analytics.js';
import { categoryById } from './store.js';

const NS = 'http://www.w3.org/2000/svg';

function el(name, attrs = {}, text){
  const n = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)){
    if (v === null || v === undefined) continue;
    n.setAttribute(k, String(v));
  }
  if (text !== undefined) n.textContent = text;
  return n;
}

function cssVar(name, fallback){
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

/** מדרגות "יפות" לציר הערכים. */
function niceTicks(max, count = 4){
  if (!(max > 0)) return { top:100, ticks:[0, 50, 100] };
  const raw = max / count;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= raw) || mag * 10;
  const top = Math.ceil(max / step) * step;
  const ticks = [];
  for (let v = 0; v <= top + 1e-6; v += step) ticks.push(v);
  return { top, ticks };
}

function shortMoney(v){
  const n = Math.abs(v);
  if (n >= 1000000) return (v / 1000000).toFixed(1).replace(/\.0$/, '') + ' מ׳';
  if (n >= 1000) return (v / 1000).toFixed(n >= 10000 ? 0 : 1).replace(/\.0$/, '') + ' אלף';
  return plain(v);
}

/* ---------------- תשתית תיאור כלים ---------------- */

/** מנקה את המכל מכל מה שאינו תיאור הכלים - כולל מצב "אין נתונים" קודם. */
function clearChart(wrap){
  [...wrap.children].forEach(n => { if (!n.classList.contains('tt')) n.remove(); });
}

function ensureTooltip(wrap){
  let tt = wrap.querySelector(':scope > .tt');
  if (!tt){
    tt = document.createElement('div');
    tt.className = 'tt';
    tt.setAttribute('role', 'status');
    wrap.appendChild(tt);
  }
  return tt;
}

function showTip(wrap, tt, html, x, y){
  tt.innerHTML = html;
  tt.classList.add('on');
  const w = wrap.getBoundingClientRect();
  const t = tt.getBoundingClientRect();
  let left = x - t.width / 2;
  left = Math.max(4, Math.min(left, w.width - t.width - 4));
  tt.style.left = left + 'px';
  tt.style.top = Math.max(4, y - t.height - 12) + 'px';
}

function hideTip(tt){ tt.classList.remove('on'); }

/* ============================================================
   1. עמודות מקובצות: הכנסות מול הוצאות לאורך חודשים
   שתי סדרות => מקרא חובה + תווית ישירה על הזוג האחרון.
   ============================================================ */

export function monthlyColumns(wrap, series){
  clearChart(wrap);
  const tt = ensureTooltip(wrap);
  if (!series.length) return;

  const W = 760, H = 300;
  const padTop = 26, padBottom = 46, padRight = 62, padLeft = 12;
  const plotW = W - padRight - padLeft;
  const plotH = H - padTop - padBottom;

  const max = Math.max(...series.flatMap(s => [s.income, s.expense]), 1);
  const { top, ticks } = niceTicks(max);
  const y = v => padTop + plotH - (v / top) * plotH;

  const n = series.length;
  const slot = plotW / n;
  const barW = Math.max(5, Math.min(20, slot / 2 - 3));   // 2px פער בין העמודות הצמודות

  const c1 = cssVar('--series-1', '#2a78d6');
  const c2 = cssVar('--series-2', '#eb6834');
  const grid = cssVar('--grid', '#e6ecf1');
  const axis = cssVar('--axis', '#c6d3dd');
  const muted = cssVar('--axis-label', '#7d8b95');
  const ink = cssVar('--text-primary', '#16212c');

  const svg = el('svg', {
    viewBox:`0 0 ${W} ${H}`, width:'100%',
    role:'img', 'aria-label':'הכנסות מול הוצאות לפי חודש',
    style:'min-width:520px;direction:rtl',
  });
  svg.appendChild(el('title', {}, 'הכנסות מול הוצאות לפי חודש'));

  // רשת אופקית - קווי שיער מלאים, אף פעם מקווקוים
  for (const t of ticks){
    svg.appendChild(el('line', { x1:padLeft, x2:padLeft + plotW, y1:y(t), y2:y(t),
      stroke: t === 0 ? axis : grid, 'stroke-width':1 }));
    // ב-RTL עוגן end מציב את הקצה השמאלי של הטקסט בנקודה, כך שהוא
    // נמשך אל השוליים ולא אל תוך שטח הציור
    svg.appendChild(el('text', { x:W - padRight + 8, y:y(t) + 4, fill:muted,
      'font-size':11.5, 'text-anchor':'end', style:'font-variant-numeric:tabular-nums' }, shortMoney(t)));
  }

  series.forEach((s, i) => {
    const cx = padLeft + slot * i + slot / 2;
    const xIncome  = cx - barW - 1;
    const xExpense = cx + 1;

    for (const [x, val, color] of [[xIncome, s.income, c1], [xExpense, s.expense, c2]]){
      const h = Math.max(val > 0 ? 2 : 0, plotH - (y(val) - padTop));
      if (!h) continue;
      svg.appendChild(el('rect', { x, y:y(val), width:barW, height:h, rx:4, ry:4, fill:color }));
    }

    // תווית ציר: חודש
    svg.appendChild(el('text', { x:cx, y:H - padBottom + 18, fill:muted, 'font-size':11,
      'text-anchor':'middle' }, monthLabel(s.key, { short:true })));

    // תווית ישירה אחת בלבד, על הקבוצה האחרונה: שתי תוויות צמודות
    // היו נחתכות זו בזו, והמספרים עצמם ממילא מופיעים באריחים שמעל.
    if (i === n - 1 && (s.income > 0 || s.expense > 0)){
      const topY = Math.min(y(s.income), y(s.expense)) - 9;
      svg.appendChild(el('text', {
        x:cx, y:topY, 'text-anchor':'middle', 'font-size':11.5, 'font-weight':700,
        fill: s.net >= 0 ? cssVar('--good-text', '#046b04') : cssVar('--critical-text', '#a52626'),
      }, `${s.net >= 0 ? 'נותר' : 'חסר'} ${shortMoney(Math.abs(s.net))}`));
    }

    // אזור פגיעה רחב לעכבר ולמקלדת
    const hit = el('rect', { x:padLeft + slot * i, y:padTop, width:slot, height:plotH,
      fill:'transparent', tabindex:0, role:'button',
      'aria-label':`${monthLabel(s.key)}: הכנסות ${money(s.income)}, הוצאות ${money(s.expense)}` });
    const html = () =>
      `<div class="t">${monthLabel(s.key)}</div>
       <div class="r"><span class="k"><span class="sw" style="display:inline-block;width:10px;height:10px;border-radius:3px;background:${c1}"></span>הכנסות</span><span class="v">${money(s.income)}</span></div>
       <div class="r"><span class="k"><span class="sw" style="display:inline-block;width:10px;height:10px;border-radius:3px;background:${c2}"></span>הוצאות</span><span class="v">${money(s.expense)}</span></div>
       <div class="r"><span class="k">נותר</span><span class="v" style="color:${s.net >= 0 ? cssVar('--good-text', '#046b04') : cssVar('--critical-text', '#a52626')}">${money(s.net)}</span></div>`;
    const at = ev => {
      const r = wrap.getBoundingClientRect();
      const bx = ev.clientX !== undefined ? ev.clientX - r.left : (cx / W) * r.width;
      showTip(wrap, tt, html(), bx, ev.clientY !== undefined ? ev.clientY - r.top : r.height / 3);
    };
    hit.addEventListener('mousemove', at);
    hit.addEventListener('mouseenter', at);
    hit.addEventListener('focus', () => {
      const r = wrap.getBoundingClientRect();
      showTip(wrap, tt, html(), (cx / W) * r.width, r.height / 2);
    });
    hit.addEventListener('mouseleave', () => hideTip(tt));
    hit.addEventListener('blur', () => hideTip(tt));
    svg.appendChild(hit);
  });

  wrap.insertBefore(svg, tt);
}

/* ============================================================
   2. עמודות אופקיות: פילוח קטגוריות.
   סדרה אחת => צבע אחד לכל העמודות, בלי מקרא, עם תווית ערך.
   ============================================================ */

export function categoryBars(wrap, rows, { max = 9 } = {}){
  clearChart(wrap);
  const tt = ensureTooltip(wrap);
  if (!rows.length) return;

  const data = rows.slice(0, max);
  const rest = rows.slice(max);
  if (rest.length){
    data.push({ category:'__rest', total:rest.reduce((s, r) => s + r.total, 0),
      count:rest.reduce((s, r) => s + r.count, 0), share:rest.reduce((s, r) => s + r.share, 0),
      label:`עוד ${rest.length} קטגוריות` });
  }

  const rowH = 36, W = 760;
  const H = data.length * rowH + 16;
  // ארבע עמודות מימין לשמאל: שם, עמודה, סכום, אחוז.
  // הסכום יושב בעמודה משלו ולא בתוך העמודה הצבעונית - טקסט לבן על
  // כחול לא עומד בניגודיות הנדרשת לטקסט, וסכום שנחתך הוא סכום שאבד.
  const labelW = 190, valueW = 96, pctW = 40, gap = 10;
  const barMaxW = W - labelW - valueW - pctW - gap * 3;
  const xValue = pctW + gap + valueW;
  const topVal = Math.max(...data.map(d => d.total), 1);

  const c1 = cssVar('--series-1', '#2a78d6');
  const ink = cssVar('--text-primary', '#16212c');
  const muted = cssVar('--axis-label', '#7d8b95');
  const track = cssVar('--surface-3', '#e3ebf1');

  const svg = el('svg', { viewBox:`0 0 ${W} ${H}`, width:'100%',
    role:'img', 'aria-label':'פילוח ההוצאות לפי קטגוריה', style:'min-width:520px;direction:rtl' });
  svg.appendChild(el('title', {}, 'פילוח ההוצאות לפי קטגוריה'));

  data.forEach((d, i) => {
    const cy = 8 + i * rowH + rowH / 2;
    const cat = d.category === '__rest' ? { name:d.label, icon:'➕' } : categoryById(d.category);
    const bw = Math.max(3, (d.total / topVal) * barMaxW);

    // שם הקטגוריה בצד ימין (כיוון הקריאה), העמודה גדלה שמאלה.
    // ב-RTL עוגן start מציב את הקצה הימני של הטקסט בנקודה.
    svg.appendChild(el('text', { x:W, y:cy + 5, 'text-anchor':'start', fill:ink,
      'font-size':13.5, 'font-weight':600 }, `${cat.icon} ${cat.name}`));

    const xEnd = W - labelW;                 // בסיס העמודה
    svg.appendChild(el('rect', { x:xEnd - barMaxW, y:cy - 10, width:barMaxW, height:20, rx:5, ry:5, fill:track, opacity:.55 }));
    svg.appendChild(el('rect', { x:xEnd - bw, y:cy - 10, width:bw, height:20, rx:5, ry:5, fill:c1 }));

    svg.appendChild(el('text', { x:xValue, y:cy + 5, 'text-anchor':'start', fill:ink,
      'font-size':13, 'font-weight':700, style:'font-variant-numeric:tabular-nums' }, money(d.total)));
    svg.appendChild(el('text', { x:0, y:cy + 5, 'text-anchor':'end', fill:muted,
      'font-size':11.5, style:'font-variant-numeric:tabular-nums' }, `${Math.round(d.share)}%`));

    const hit = el('rect', { x:0, y:cy - rowH / 2, width:W, height:rowH, fill:'transparent',
      tabindex:0, role:'button', 'aria-label':`${cat.name}: ${money(d.total)}, ${Math.round(d.share)} אחוז, ${d.count} תנועות` });
    const html = `<div class="t">${cat.icon} ${cat.name}</div>
       <div class="r"><span class="k">סכום</span><span class="v">${money(d.total)}</span></div>
       <div class="r"><span class="k">חלק מההוצאות</span><span class="v">${Math.round(d.share)}%</span></div>
       <div class="r"><span class="k">תנועות</span><span class="v">${d.count}</span></div>`;
    const at = ev => {
      const r = wrap.getBoundingClientRect();
      showTip(wrap, tt, html,
        ev.clientX !== undefined ? ev.clientX - r.left : r.width / 2,
        ev.clientY !== undefined ? ev.clientY - r.top : (cy / H) * r.height);
    };
    hit.addEventListener('mousemove', at);
    hit.addEventListener('mouseenter', at);
    hit.addEventListener('focus', () => {
      const r = wrap.getBoundingClientRect();
      showTip(wrap, tt, html, r.width / 2, (cy / H) * r.height);
    });
    hit.addEventListener('mouseleave', () => hideTip(tt));
    hit.addEventListener('blur', () => hideTip(tt));
    svg.appendChild(hit);
  });

  wrap.insertBefore(svg, tt);
}

/* ============================================================
   3. קו זעיר - היסטוריית סכומים של חיוב קבוע או של אריח נתון.
   סדרה אחת, בלי מקרא: הכותרת שליד הגרף היא השם שלו.
   ============================================================ */

export function sparkline(target, values, { color, height = 34, showLast = true } = {}){
  target.innerHTML = '';
  const vals = values.filter(Number.isFinite);
  if (vals.length < 2) return;

  const W = 120, H = height, pad = 4;
  const min = Math.min(...vals), max = Math.max(...vals);
  const span = (max - min) || Math.max(max, 1);
  const stroke = color || cssVar('--series-1', '#2a78d6');

  const x = i => pad + (i / (vals.length - 1)) * (W - pad * 2);
  const y = v => H - pad - ((v - min) / span) * (H - pad * 2);

  const svg = el('svg', { viewBox:`0 0 ${W} ${H}`, width:'100%', height:'100%',
    preserveAspectRatio:'none', role:'img',
    'aria-label':`מגמה: מ-${money(vals[0])} ל-${money(vals[vals.length - 1])}` });

  const d = vals.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  svg.appendChild(el('path', { d, fill:'none', stroke, 'stroke-width':2,
    'stroke-linejoin':'round', 'stroke-linecap':'round', 'vector-effect':'non-scaling-stroke' }));

  if (showLast){
    const last = vals.length - 1;
    // טבעת במשטח סביב הנקודה במקום מסגרת סביב הסימן
    svg.appendChild(el('circle', { cx:x(last), cy:y(vals[last]), r:4,
      fill:stroke, stroke:cssVar('--surface-1', '#fff'), 'stroke-width':2, 'vector-effect':'non-scaling-stroke' }));
  }
  target.appendChild(svg);
}

/* ---------------- מקרא ---------------- */

export function legend(target, items){
  target.innerHTML = items.map(it =>
    `<span class="li"><span class="sw" style="background:${it.color}"></span>${it.label}</span>`).join('');
}
