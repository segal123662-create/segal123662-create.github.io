/* ============================================================
   app.js - חיבור הכול: ניווט, ציור המסכים ותגובה לפעולות.
   ============================================================ */

import * as S from './store.js';
import {
  getState, save, commit, categoryById, EXPENSE_CATEGORIES, INCOME_CATEGORIES,
  ALL_CATEGORIES, normalizeMerchant, txHash, uid,
} from './store.js';
import {
  money, pct, plain, monthKey, monthLabel, todayISO, addMonths, lastMonths, daysBetween,
  shiftDays, monthTotals, monthSeries, categoryBreakdown, categoryAverage, monthPace,
  detectRecurring, upcomingRecurring, sum, median, monthsPresent, changeIsSignificant, monthDistance,
} from './analytics.js';
import { guessCategory, looksLikeIncome, parseInstallment } from './categorize.js';
import { refreshAlerts, activeAlerts, unreadCount, markAllRead, SEVERITY_ORDER } from './insights.js';
import { currentTip, nextTip, allTips, dismissTip, toggleSaveTip, isSaved } from './tips.js';
import { monthlyColumns, categoryBars, sparkline, legend } from './charts.js';
import * as N from './notify.js';
import { parseCSV, findHeaderRow, autoMap, buildRows, guessSignMode, parseAmount, parseDate } from './csv.js';
import { looksLikeJSON, isBackup, parseFeed } from './feed.js';

/* ---------------- עזרים ---------------- */

const $  = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

/** בריחה מ-HTML. כל טקסט שמגיע מהמשתמש או מקובץ עובר דרך כאן. */
function esc(v){
  return String(v ?? '').replace(/[&<>"']/g, c =>
    ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
}

function cssVar(name, fallback){
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

let toastTimer = null;
function toast(msg){
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('on'), 3200);
}

function confirmDialog(title, text, yesLabel = 'אישור'){
  return new Promise(resolve => {
    const dlg = $('#dlg-confirm');
    $('#cf-title').textContent = title;
    $('#cf-text').textContent = text;
    $('#cf-yes').textContent = yesLabel;
    dlg.addEventListener('close', () => resolve(dlg.returnValue === 'yes'), { once:true });
    dlg.showModal();
  });
}

function statTile({ label, value, delta, deltaClass, note, small }){
  return `<div class="stat">
    <div class="lbl">${esc(label)}</div>
    <div class="val${small ? ' sm' : ''}">${esc(value)}</div>
    ${delta ? `<div class="delta ${deltaClass || ''}">${delta}</div>` : ''}
    ${note ? `<div class="delta">${note}</div>` : ''}
  </div>`;
}

/**
 * חץ + מילה, אף פעם לא צבע לבד - כך שמי שלא מבחין בצבעים
 * עדיין קורא את הכיוון.
 */
function deltaLine(curr, prev, { goodWhenUp = true, unit = 'money' } = {}){
  if (!Number.isFinite(prev) || prev === 0) return { html:'<span class="muted">אין חודש קודם להשוואה</span>', cls:'' };
  const diff = curr - prev;
  const p = (diff / Math.abs(prev)) * 100;
  if (Math.abs(p) < 0.5) return { html:'<span class="arrow">→</span> ללא שינוי מהחודש שעבר', cls:'' };
  const up = diff > 0;
  const good = up === goodWhenUp;
  const val = unit === 'money' ? money(Math.abs(diff)) : `${Math.abs(p).toFixed(0)}%`;
  return {
    html:`<span class="arrow">${up ? '▲' : '▼'}</span> ${up ? 'עלייה' : 'ירידה'} של ${esc(val)} (${esc(pct(p))}) מהחודש שעבר`,
    cls: good ? (up ? 'up-good' : 'down-good') : (up ? 'up-bad' : 'down-bad'),
  };
}

/* ---------------- מצב הממשק ---------------- */

const ui = {
  tab: 'dashboard',
  month: null,
  txLimit: 60,
  filters: { q:'', from:'', to:'', kind:'', cat:'', acc:'' },
  imp: null,
  editingTx: null,
  deferredInstall: null,
};

/* ---------------- ניווט ---------------- */

const TABS = ['dashboard','transactions','recurring','budget','alerts','tips','import','settings'];

function goto(tab, opts = {}){
  if (!TABS.includes(tab)) tab = 'dashboard';
  ui.tab = tab;
  $$('.tab').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === tab)));
  TABS.forEach(t => { $('#p-' + t).hidden = (t !== tab); });
  if (location.hash.slice(1) !== tab) history.replaceState(null, '', '#' + tab);
  renderTab(tab);
  if (!opts.keepScroll) window.scrollTo({ top:0, behavior:'instant' in window ? 'auto' : 'auto' });
}

function renderTab(tab){
  switch (tab){
    case 'dashboard':    renderDashboard(); break;
    case 'transactions': renderTransactions(); break;
    case 'recurring':    renderRecurring(); break;
    case 'budget':       renderBudget(); break;
    case 'alerts':       renderAlerts(); break;
    case 'tips':         renderTips(); break;
    case 'import':       renderImport(); break;
    case 'settings':     renderSettings(); break;
  }
}

/* ---------------- ריענון גלובלי ---------------- */

function refreshAll({ recompute = true } = {}){
  const st = getState();
  if (recompute) refreshAlerts();
  save();
  updateBadges();
  $('#onboard').hidden = st.tx.length > 0;
  ensureMonth();
  renderTab(ui.tab);
  N.syncDigestForWorker();
}

function updateBadges(){
  const n = unreadCount();
  for (const elm of [$('#badge-alerts'), $('#pill-alerts')]){
    elm.textContent = n > 99 ? '99+' : String(n);
    elm.hidden = n === 0;
  }
}

function ensureMonth(){
  const months = monthsPresent(getState().tx);
  const cur = monthKey(todayISO());
  const list = months.length ? months : [cur];
  if (!ui.month || !list.includes(ui.month)) ui.month = list[list.length - 1];
  const sel = $('#dash-month');
  const wanted = list.slice().reverse();
  const sig = wanted.join(',');
  if (sel.dataset.sig !== sig){
    sel.innerHTML = wanted.map(k => `<option value="${k}">${esc(monthLabel(k))}</option>`).join('');
    sel.dataset.sig = sig;
  }
  sel.value = ui.month;
}

/* ============================================================
   לוח מחוונים
   ============================================================ */

function renderDashboard(){
  const st = getState();
  const tx = st.tx;
  const key = ui.month || monthKey(todayISO());
  const cur = monthTotals(tx, key);
  const prev = monthTotals(tx, addMonths(key, -1));
  const pace = monthPace(tx, key);

  $('#dash-sub').textContent = tx.length
    ? `${monthLabel(key)} · ${cur.count} תנועות · סה״כ ${plain(tx.length)} תנועות במערכת`
    : 'עדיין אין נתונים. אפשר לייבא קובץ או לטעון נתוני הדגמה.';

  /* --- אריחי נתון --- */
  const dInc = deltaLine(cur.income, prev.income, { goodWhenUp:true });
  const dExp = deltaLine(cur.expense, prev.expense, { goodWhenUp:false });
  const rate = cur.savingsRate;
  const prevRate = prev.savingsRate;

  $('#dash-stats').innerHTML = [
    statTile({ label:'הכנסות', value:money(cur.income), delta:dInc.html, deltaClass:dInc.cls }),
    statTile({ label:'הוצאות', value:money(cur.expense), delta:dExp.html, deltaClass:dExp.cls }),
    statTile({
      label:'נותר בסוף החודש', value:money(cur.net),
      delta: pace.isCurrent && pace.dayOfMonth < pace.daysInMonth
        ? `<span class="arrow">◔</span> תחזית להוצאה: ${esc(money(pace.projectedExpense))} עד סוף החודש`
        : `<span class="arrow">${cur.net >= 0 ? '✓' : '!'}</span> ${cur.net >= 0 ? 'החודש נסגר בפלוס' : 'החודש נסגר במינוס'}`,
      deltaClass: cur.net >= 0 ? 'up-good' : 'up-bad',
    }),
    statTile({
      label:'שיעור חיסכון', value: rate === null ? '—' : `${Math.round(rate)}%`,
      delta: (rate === null || prevRate === null)
        ? '<span class="muted">צריך הכנסות בשני חודשים</span>'
        : `<span class="arrow">${rate >= prevRate ? '▲' : '▼'}</span> ${rate >= prevRate ? 'עלה' : 'ירד'} מ-${Math.round(prevRate)}% בחודש שעבר`,
      deltaClass: (rate === null || prevRate === null) ? '' : (rate >= prevRate ? 'up-good' : 'down-bad'),
    }),
  ].join('');

  /* --- תצוגה מקדימה של התראות --- */
  const top = activeAlerts().filter(a => !a.read)
    .sort((a, b) => SEVERITY_ORDER[b.severity] - SEVERITY_ORDER[a.severity]).slice(0, 3);
  $('#card-alerts-preview').hidden = top.length === 0;
  $('#dash-alerts').innerHTML = top.map(a => alertHTML(a, { compact:true })).join('');

  /* --- גרף חודשי --- */
  // חלון של עד שנים־עשר חודשים, אבל בלי חודשים ריקים לפני התנועה הראשונה:
  // רבע גרף ריק לא מוסיף מידע, רק מצמצם את העמודות שכן יש בהן משהו.
  const firstMonth = monthsPresent(tx)[0];
  const span = firstMonth ? Math.max(1, monthDistance(firstMonth, key) + 1) : 1;
  const keys = lastMonths(key, Math.min(12, Math.max(3, span)));
  const series = monthSeries(tx, keys);
  legend($('#legend-months'), [
    { label:'הכנסות', color:cssVar('--series-1', '#2a78d6') },
    { label:'הוצאות', color:cssVar('--series-2', '#eb6834') },
  ]);
  monthlyColumns($('#chart-months'), series);
  $('#table-months').innerHTML = `<div class="tablescroll"><table class="dt">
    <caption class="sr-only">הכנסות והוצאות לפי חודש</caption>
    <thead><tr><th>חודש</th><th class="num">הכנסות</th><th class="num">הוצאות</th><th class="num">נותר</th><th class="num">תנועות</th></tr></thead>
    <tbody>${series.slice().reverse().map(s => `<tr>
      <td>${esc(monthLabel(s.key))}</td>
      <td class="num">${esc(money(s.income))}</td>
      <td class="num">${esc(money(s.expense))}</td>
      <td class="num ${s.net >= 0 ? 'pos' : 'neg'}">${esc(money(s.net))}</td>
      <td class="num">${s.count}</td></tr>`).join('')}</tbody></table></div>`;

  /* --- פילוח קטגוריות --- */
  const rows = categoryBreakdown(tx, key);
  const wrapCats = $('#chart-cats');
  if (!rows.length){
    wrapCats.innerHTML = '<div class="empty"><span class="big">🗂️</span>אין הוצאות בחודש הזה</div>';
    $('[data-table="table-cats"]').hidden = true;
    $('#table-cats').innerHTML = '';
  } else {
    $('[data-table="table-cats"]').hidden = false;
    categoryBars(wrapCats, rows);
    $('#table-cats').innerHTML = `<div class="tablescroll"><table class="dt">
      <caption class="sr-only">הוצאות לפי קטגוריה</caption>
      <thead><tr><th>קטגוריה</th><th class="num">סכום</th><th class="num">חלק</th><th class="num">תנועות</th><th class="num">ממוצע 3 חודשים</th></tr></thead>
      <tbody>${rows.map(r => {
        const { avg } = categoryAverage(tx, r.category, key, 3);
        return `<tr>
          <td>${esc(categoryById(r.category).icon)} ${esc(categoryById(r.category).name)}</td>
          <td class="num">${esc(money(r.total))}</td>
          <td class="num">${Math.round(r.share)}%</td>
          <td class="num">${r.count}</td>
          <td class="num">${avg ? esc(money(avg)) : '—'}</td></tr>`;
      }).join('')}</tbody></table></div>`;
  }

  /* --- טיפ --- */
  const tip = currentTip();
  save();
  $('#dash-tip').innerHTML = tip ? tipHTML(tip, { showActions:false })
    : '<p class="muted">הוסף נתונים כדי לקבל טיפים מותאמים.</p>';

  /* --- חיובים צפויים --- */
  const rec = detectRecurring(tx).filter(r => !r.ignored);
  const soon = upcomingRecurring(rec, 14);
  $('#dash-upcoming').innerHTML = soon.length
    ? `<div class="tablescroll"><table class="dt" style="min-width:0">
        <tbody>${soon.slice(0, 8).map(r => `<tr>
          <td>${esc(r.label)}<div class="small muted">${esc(categoryById(r.category).name)}</div></td>
          <td class="num">${esc(money(r.latestAmount))}</td>
          <td class="num"><span class="chip ${r.inDays <= 3 ? 'warn' : ''}">${r.inDays === 0 ? 'היום' : `בעוד ${r.inDays} ימים`}</span></td>
        </tr>`).join('')}</tbody></table></div>
        <p class="small muted" style="margin-top:8px">סה״כ צפוי: <strong>${esc(money(sum(soon.map(r => r.latestAmount))))}</strong></p>`
    : '<div class="empty"><span class="big">🗓️</span>אין חיובים קבועים צפויים בשבועיים הקרובים</div>';

  /* --- הוצאות גדולות --- */
  const big = tx.filter(t => t.kind === 'expense' && monthKey(t.date) === key)
    .sort((a, b) => b.amount - a.amount).slice(0, 5);
  $('#dash-top').innerHTML = big.length
    ? `<div class="tablescroll"><table class="dt" style="min-width:0"><tbody>${big.map(t => `<tr>
        <td>${esc(t.merchant)}<div class="small muted">${esc(t.date)} · ${esc(categoryById(t.category).name)}</div></td>
        <td class="num neg">${esc(money(t.amount))}</td></tr>`).join('')}</tbody></table></div>`
    : '<div class="empty"><span class="big">📭</span>אין הוצאות בחודש הזה</div>';
}

/* ============================================================
   תנועות
   ============================================================ */

function filteredTx(){
  const f = ui.filters;
  const q = f.q.trim().toLowerCase();
  return S.sortedTx().filter(t => {
    if (f.kind && t.kind !== f.kind) return false;
    if (f.cat && t.category !== f.cat) return false;
    if (f.acc && t.accountId !== f.acc) return false;
    if (f.from && t.date < f.from) return false;
    if (f.to && t.date > f.to) return false;
    if (q){
      const hay = `${t.merchant} ${t.note} ${categoryById(t.category).name} ${t.amount}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function renderTransactions(){
  fillCategorySelect($('#f-cat'), { includeAll:true, selected:ui.filters.cat });
  fillAccountSelect($('#f-acc'), { includeAll:true, selected:ui.filters.acc });

  const rows = filteredTx();
  const inc = sum(rows.filter(t => t.kind === 'income').map(t => t.amount));
  const exp = sum(rows.filter(t => t.kind === 'expense').map(t => t.amount));

  $('#tx-sub').textContent = `${plain(rows.length)} תנועות מוצגות מתוך ${plain(getState().tx.length)}`;
  $('#tx-stats').innerHTML = [
    statTile({ label:'הכנסות בסינון', value:money(inc), small:true }),
    statTile({ label:'הוצאות בסינון', value:money(exp), small:true }),
    statTile({ label:'הפרש', value:money(inc - exp), small:true }),
    statTile({ label:'ממוצע להוצאה', value:money(rows.filter(t => t.kind === 'expense').length ? exp / rows.filter(t => t.kind === 'expense').length : 0), small:true }),
  ].join('');

  const shown = rows.slice(0, ui.txLimit);
  $('#tx-table').innerHTML = rows.length ? `<div class="tablescroll"><table class="dt">
    <caption class="sr-only">רשימת התנועות</caption>
    <thead><tr>
      <th>תאריך</th><th>בית עסק</th><th>קטגוריה</th><th>חשבון</th><th class="num">סכום</th><th></th>
    </tr></thead>
    <tbody>${shown.map(t => `<tr>
      <td class="num nowrap">${esc(t.date)}</td>
      <td>${esc(t.merchant)}${t.note ? `<div class="small muted">${esc(t.note)}</div>` : ''}${t.installment ? `<div class="small muted">תשלום ${t.installment.n}/${t.installment.total}</div>` : ''}</td>
      <td class="nowrap">${esc(categoryById(t.category).icon)} ${esc(categoryById(t.category).name)}</td>
      <td class="small muted nowrap">${esc(S.accountName(t.accountId))}</td>
      <td class="num ${t.kind === 'income' ? 'pos' : 'neg'}">${t.kind === 'income' ? '+' : '−'}${esc(money(t.amount, { cents:true }))}</td>
      <td><div class="rowbtns"><button class="btn btn-sm btn-ghost" data-edit="${esc(t.id)}">עריכה</button></div></td>
    </tr>`).join('')}</tbody></table></div>`
    : `<div class="empty"><span class="big">🔎</span>אין תנועות שמתאימות לסינון</div>`;

  $('#tx-more').hidden = rows.length <= ui.txLimit;
}

function fillCategorySelect(sel, { includeAll = false, kind = null, selected = '' } = {}){
  const groups = kind === 'income' ? [['הכנסות', INCOME_CATEGORIES]]
    : kind === 'expense' ? [['הוצאות', EXPENSE_CATEGORIES]]
    : [['הוצאות', EXPENSE_CATEGORIES], ['הכנסות', INCOME_CATEGORIES]];
  sel.innerHTML = (includeAll ? '<option value="">כל הקטגוריות</option>' : '')
    + groups.map(([label, list]) =>
        `<optgroup label="${esc(label)}">${list.map(c =>
          `<option value="${esc(c.id)}">${esc(c.icon)} ${esc(c.name)}</option>`).join('')}</optgroup>`).join('');
  sel.value = selected;
}

function fillAccountSelect(sel, { includeAll = false, selected = '' } = {}){
  const st = getState();
  sel.innerHTML = (includeAll ? '<option value="">כל החשבונות</option>' : '')
    + st.accounts.map(a => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('');
  sel.value = selected || (includeAll ? '' : st.accounts[0]?.id || '');
}

/* ============================================================
   חיובים קבועים
   ============================================================ */

function renderRecurring(){
  const st = getState();
  const all = detectRecurring(st.tx);
  const live = all.filter(r => !r.ignored);
  const monthly = sum(live.map(r => r.monthlyEquivalent));
  const risen  = live.filter(r => r.diff > 0 && changeIsSignificant(r, st.settings));
  const fallen = live.filter(r => r.diff < 0 && changeIsSignificant(r, st.settings));

  $('#rec-stats').innerHTML = [
    statTile({ label:'חיובים קבועים שזוהו', value:plain(live.length), small:true }),
    statTile({ label:'עלות חודשית מצטברת', value:money(monthly), small:true }),
    statTile({ label:'עלות שנתית', value:money(monthly * 12), small:true }),
    statTile({
      label:'שינויים אחרונים', value:`${risen.length} ↑ / ${fallen.length} ↓`, small:true,
      note: risen.length ? `<span class="arrow">▲</span> ${esc(money(sum(risen.map(r => r.diff))))} תוספת לחיוב`
                         : '<span class="muted">אין עליות מעל הסף</span>',
    }),
  ].join('');

  if (!all.length){
    $('#rec-list').innerHTML = `<div class="empty"><span class="big">🔁</span>
      עדיין לא זוהו חיובים קבועים.<br><span class="small">צריך לפחות שתי הופעות של אותו בית עסק במרווח קבוע. ייבוא של שלושה חודשי נתונים בדרך כלל מספיק.</span></div>`;
    return;
  }

  $('#rec-list').innerHTML = all.map(r => {
    const changed = changeIsSignificant(r, st.settings);
    const chip = r.ignored ? '<span class="chip">מוחרג</span>'
      : changed && r.diff > 0 ? `<span class="chip bad">▲ עלה ב-${esc(money(r.diff))} (${esc(pct(r.diffPct))})</span>`
      : changed && r.diff < 0 ? `<span class="chip good">▼ ירד ב-${esc(money(-r.diff))} (${esc(pct(r.diffPct))})</span>`
      : '<span class="chip">יציב</span>';
    const status = r.isOverdue ? `<span class="chip warn">⏸️ לא הופיע מאז ${esc(r.latestDate)}</span>`
      : `<span class="chip info">🗓️ הבא: ${esc(r.nextExpected)}</span>`;
    return `<div class="rec" data-rec="${esc(r.key)}"${r.ignored ? ' style="opacity:.55"' : ''}>
      <div class="mid">
        <div class="nm">${esc(categoryById(r.category).icon)} ${esc(r.label)}</div>
        <div class="sub">${esc(r.cadenceLabel)} · ${r.occurrences} חיובים · ${esc(categoryById(r.category).name)}
          ${r.installment ? ` · תשלום ${r.installment.n}/${r.installment.total}` : ''}</div>
        <div class="btnrow" style="margin-top:6px">${chip} ${status}</div>
      </div>
      <div class="spark" data-spark="${esc(r.key)}"></div>
      <div style="text-align:end">
        <div class="amt">${esc(money(r.latestAmount))}</div>
        <div class="sub">${esc(money(r.yearlyEquivalent))} בשנה</div>
      </div>
      <div class="rowbtns">
        <button class="btn btn-sm btn-ghost" data-rec-filter="${esc(r.key)}">תנועות</button>
        <button class="btn btn-sm btn-ghost" data-rec-ignore="${esc(r.key)}">${r.ignored ? 'החזרה' : 'התעלמות'}</button>
      </div>
    </div>`;
  }).join('');

  all.forEach(r => {
    const target = $(`[data-spark="${CSS.escape(r.key)}"]`);
    if (!target) return;
    const color = r.diff > 0 ? cssVar('--status-critical', '#d03b3b')
      : r.diff < 0 ? cssVar('--status-good', '#0ca30c')
      : cssVar('--series-1', '#2a78d6');
    sparkline(target, r.history.map(h => h.amount), { color });
  });
}

/* ============================================================
   תקציב
   ============================================================ */

function renderBudget(){
  const st = getState();
  const key = ui.month || monthKey(todayISO());
  const rows = categoryBreakdown(st.tx, key);
  const budgets = st.budgets || {};
  const budgeted = Object.entries(budgets).filter(([, v]) => v > 0);
  const totalBudget = sum(budgeted.map(([, v]) => v));
  const spentInBudgeted = sum(budgeted.map(([c]) => rows.find(r => r.category === c)?.total || 0));

  $('#budget-stats').innerHTML = [
    statTile({ label:`תקציב כולל · ${monthLabel(key)}`, value:money(totalBudget), small:true }),
    statTile({ label:'נוצל עד כה', value:money(spentInBudgeted), small:true,
      note: totalBudget ? `${Math.round((spentInBudgeted / totalBudget) * 100)}% מהתקציב` : '<span class="muted">עוד לא הוגדר תקציב</span>' }),
    statTile({ label:'נשאר', value:money(Math.max(0, totalBudget - spentInBudgeted)), small:true,
      note: totalBudget && spentInBudgeted > totalBudget
        ? `<span class="arrow">!</span> חריגה של ${esc(money(spentInBudgeted - totalBudget))}` : '' }),
  ].join('');

  const meters = budgeted.map(([cat, limit]) => {
    const spent = rows.find(r => r.category === cat)?.total || 0;
    const ratio = limit ? spent / limit : 0;
    const cls = ratio >= 1 ? 'over' : ratio >= 0.8 ? 'warn' : '';
    const icon = ratio >= 1 ? '🚨' : ratio >= 0.8 ? '⚠️' : '✅';
    const word = ratio >= 1 ? 'חריגה' : ratio >= 0.8 ? 'קרוב לתקרה' : 'בתוך התקציב';
    const c = categoryById(cat);
    return `<div class="meter">
      <div class="top"><span class="nm">${esc(c.icon)} ${esc(c.name)}</span>
        <span class="nums">${esc(money(spent))} מתוך ${esc(money(limit))}</span></div>
      <div class="track"><div class="fill ${cls}" style="width:${Math.min(100, ratio * 100).toFixed(1)}%"></div></div>
      <div class="note">${icon} ${word} · ${Math.round(ratio * 100)}%${ratio >= 1 ? ` · ${esc(money(spent - limit))} מעל` : ` · נשארו ${esc(money(limit - spent))}`}</div>
    </div>`;
  }).join('');

  $('#budget-meters').innerHTML = meters
    || `<div class="empty"><span class="big">🎯</span>עוד לא הוגדרו תקציבים.<br>
        <span class="small">אפשר להתחיל מהצעה אוטומטית לפי הממוצע שלך בשלושת החודשים האחרונים.</span></div>`;

  $('#budget-editor').innerHTML = `<div class="tablescroll"><table class="dt">
    <thead><tr><th>קטגוריה</th><th class="num">ממוצע 3 חודשים</th><th class="num">החודש</th><th class="num" style="width:150px">תקרה חודשית</th></tr></thead>
    <tbody>${EXPENSE_CATEGORIES.map(c => {
      const { avg } = categoryAverage(st.tx, c.id, key, 3);
      const spent = rows.find(r => r.category === c.id)?.total || 0;
      return `<tr>
        <td>${esc(c.icon)} ${esc(c.name)}</td>
        <td class="num muted">${avg ? esc(money(avg)) : '—'}</td>
        <td class="num">${spent ? esc(money(spent)) : '—'}</td>
        <td class="num"><input type="number" min="0" step="10" data-budget="${esc(c.id)}"
          value="${budgets[c.id] || ''}" placeholder="ללא" style="min-height:36px;padding:5px 8px" aria-label="תקציב ל${esc(c.name)}"></td>
      </tr>`;
    }).join('')}</tbody></table></div>`;
}

/* ============================================================
   התראות
   ============================================================ */

const SEV_LABEL = { critical:'דורש טיפול', serious:'חשוב', warning:'שווה מבט', info:'לידיעה', good:'חדשות טובות' };

function alertHTML(a, { compact = false } = {}){
  return `<div class="alert sev-${esc(a.severity)}${a.read ? '' : ' unread'}" data-alert="${esc(a.id)}">
    <span class="ico" aria-hidden="true">${esc(a.icon)}</span>
    <div class="bd">
      <div class="ttl">${a.read ? '' : '<span class="dot" title="לא נקרא"></span>'}${esc(a.title)}
        <span class="chip ${a.severity === 'good' ? 'good' : a.severity === 'critical' || a.severity === 'serious' ? 'bad' : a.severity === 'warning' ? 'warn' : 'info'}">${esc(SEV_LABEL[a.severity] || '')}</span>
        ${a.active === false ? '<span class="chip">היסטוריה</span>' : ''}</div>
      <div class="txt">${esc(a.text)}</div>
      ${compact ? '' : `<div class="meta">
        <span>${esc(String(a.createdAt || a.date).slice(0, 10))}</span>
        ${a.amount ? `<span>סכום: ${esc(money(a.amount))}</span>` : ''}
        ${a.tab ? `<button class="btn btn-sm btn-ghost" data-alert-goto="${esc(a.tab)}" data-alert-ref="${esc(a.ref || '')}">מעבר</button>` : ''}
        ${a.read ? '' : `<button class="btn btn-sm btn-ghost" data-alert-read="${esc(a.id)}">סימון כנקרא</button>`}
      </div>`}
    </div>
  </div>`;
}

function renderAlerts(){
  const mode = $('#a-filter').value || 'active';
  const sev = $('#a-sev').value || '';
  let list = getState().alerts.slice();
  if (mode === 'active') list = list.filter(a => a.active !== false);
  if (mode === 'unread') list = list.filter(a => !a.read && a.active !== false);
  if (sev) list = list.filter(a => a.severity === sev);
  list.sort((a, b) =>
    (Number(a.read) - Number(b.read)) ||
    (SEVERITY_ORDER[b.severity] - SEVERITY_ORDER[a.severity]) ||
    String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

  $('#alerts-list').innerHTML = list.length
    ? list.map(a => alertHTML(a)).join('')
    : `<div class="card"><div class="empty"><span class="big">🎉</span>
        אין התראות פתוחות. כשמשהו ישתנה — חיוב קבוע שיעלה, חריגה מתקציב, עסקה חריגה — זה יופיע כאן.</div></div>`;
}

/* ============================================================
   טיפים
   ============================================================ */

function tipHTML(t, { showActions = true } = {}){
  return `<div class="tip" data-tip="${esc(t.id)}">
    <div class="kicker">${esc(t.kicker || (t.personal ? 'מהנתונים שלך' : 'טיפ כללי'))}</div>
    <h4>${esc(t.t)}</h4>
    <p>${esc(t.b)}</p>
    ${t.save ? `<div class="save">💰 ${esc(t.save)}</div>` : ''}
    ${showActions ? `<div class="btnrow" style="margin-top:12px">
      <button class="btn btn-sm" data-tip-save="${esc(t.id)}">${isSaved(t.id) ? '★ שמור' : '☆ שמירה'}</button>
      <button class="btn btn-sm btn-ghost" data-tip-hide="${esc(t.id)}">הסתרה</button>
    </div>` : ''}
  </div>`;
}

function renderTips(){
  const cur = currentTip();
  save();
  $('#tips-current').innerHTML = cur ? tipHTML(cur)
    : '<p class="muted">אין טיפים להצגה. אפשר לאפס בהגדרות.</p>';
  const rest = allTips().filter(t => !cur || t.id !== cur.id);
  $('#tips-all').innerHTML = rest.length ? rest.map(t => tipHTML(t)).join('')
    : '<p class="muted">עברת על כל הטיפים. יופיעו חדשים כשהנתונים ישתנו.</p>';
}

/* ============================================================
   הגדרות
   ============================================================ */

function renderSettings(){
  const st = getState();
  const s = st.settings;
  $('#set-notif').checked = !!s.notifications;
  $('#set-pct').value = s.minPctChange;
  $('#set-abs').value = s.minAbsChange;
  $('#set-spike').value = s.spikePct;
  $('#set-unusual').value = s.unusualFactor;
  $('#set-stale').value = s.staleDays;
  $('#set-tipdays').value = s.tipsFrequencyDays;
  $('#set-theme').value = s.theme || 'auto';

  const perm = N.permission();
  $('#notif-status').innerHTML = perm === 'unsupported'
    ? 'הדפדפן הזה לא תומך בהתראות. אפשר להשתמש בתקציר לוואטסאפ או למייל.'
    : perm === 'granted' ? '✅ הדפדפן אישר התראות.'
    : perm === 'denied' ? '🚫 ההתראות חסומות בהגדרות הדפדפן לאתר הזה. יש לאפשר אותן ידנית בהגדרות האתר בדפדפן.'
    : 'טרם התבקש אישור. סימון התיבה יבקש אותו.';

  $('#acc-list').innerHTML = `<div class="tablescroll"><table class="dt" style="min-width:0">
    <tbody>${st.accounts.map(a => `<tr>
      <td>${a.type === 'card' ? '💳' : a.type === 'cash' ? '💵' : '🏦'} ${esc(a.name)}</td>
      <td class="num small muted">${plain(st.tx.filter(t => t.accountId === a.id).length)} תנועות</td>
      <td><button class="btn btn-sm btn-ghost" data-acc-del="${esc(a.id)}" ${st.accounts.length <= 1 ? 'disabled' : ''}>מחיקה</button></td>
    </tr>`).join('')}</tbody></table></div>`;

  $('#bank-connect').innerHTML = `
    <p><strong>מה עובד היום, בלי שום התקנה:</strong> ייצוא CSV מהאזור האישי בבנק או בחברת האשראי וגרירה למסך הייבוא.
    זה לוקח כדקה בחודש, והמערכת מזהה כפילויות ולא מייבאת פעמיים את אותה תנועה.</p>
    <p><strong>למה אין כאן חיבור אוטומטי לבנק:</strong> משיכה אוטומטית של תנועות דורשת שרת שמחזיק את ההרשאה מול הבנק,
    ורישיון של "ספק שירות מידע פיננסי" מרשות שוק ההון לפי חוק שירות מידע פיננסי. אתר סטטי לא יכול לעשות את זה,
    וגם לא כדאי שיעשה — זה היה אומר שהסיסמאות שלך יושבות אצל מישהו.</p>
    <p><strong>אבל יש נקודת חיבור מוכנה:</strong> מסך הייבוא קולט גם JSON, כולל המבנה של
    Berlin Group / Open Banking. כל רכיב צד־שרת שמושך תנועות מהספק וכותב קובץ JSON —
    פונקציה ללא שרת, סקריפט שרץ על המחשב, או אוטומציה מתוזמנת — מזרים ישירות לכאן,
    עם דילוג אוטומטי על כפילויות. המפתחות נשארים שם, והמערכת הזאת נשארת בלי סודות.</p>
    <p><strong>מה שלא ייכנס לכאן לעולם:</strong> <code>client_secret</code> או מפתח API.
    אתר סטטי מגיש את כל הקוד שלו לכל מי שנכנס אליו — מפתח שנכתב כאן גלוי בכלי הפיתוח
    ובהיסטוריית הקוד הפומבית. זו לא החמרה, זו פשוט הדרך שבה דפדפנים עובדים.</p>`;
}

/* ============================================================
   ייבוא
   ============================================================ */

function renderImport(){
  fillAccountSelect($('#imp-account'), { selected:getState().accounts[0]?.id });
}

const MAP_FIELDS = [
  ['date', 'תאריך העסקה'],
  ['merchant', 'בית עסק / תיאור'],
  ['amount', 'סכום'],
  ['debit', 'חובה (הוצאה)'],
  ['credit', 'זכות (הכנסה)'],
  ['note', 'הערה'],
];

/** מפצל בין קובץ CSV לקובץ JSON שהגיע ממקור חיצוני. */
function startImport(text){
  if (looksLikeJSON(text)) return startJsonImport(text);
  return startCsvImport(text);
}

/**
 * ייבוא מ-JSON: פלט של שירות Open Banking, של סקריפט שרץ אצל המשתמש,
 * או ייצוא מאפליקציה אחרת. אין כאן שלב מיפוי עמודות - השדות מזוהים לפי שמם.
 */
function startJsonImport(text){
  let payload;
  try{ payload = JSON.parse(text); }
  catch(err){ toast('הקובץ אינו JSON תקין'); return; }

  if (isBackup(payload)){
    toast('זה קובץ גיבוי של המערכת — השתמש בכפתור "שחזור מגיבוי"');
    return;
  }

  const { rows, skipped, source, warnings } = parseFeed(payload);
  if (!rows.length){
    $('#imp-map-card').hidden = false;
    $('#imp-map').innerHTML = '';
    $('#imp-preview').innerHTML = `<div class="empty"><span class="big">⚠️</span>
      לא זוהתה אף תנועה בקובץ.</div>` +
      warnings.map(w => `<p class="small muted">${esc(w)}</p>`).join('');
    $('#btn-import-go').disabled = true;
    return;
  }

  ui.imp = { kind:'json', parsed:rows, skipped, source, warnings };
  $('#imp-map').innerHTML = `<p class="small muted" style="grid-column:1/-1;margin:0">
    זוהה מבנה <strong>${esc(source || 'לא ידוע')}</strong> · ${plain(rows.length)} תנועות.
    שמות השדות זוהו אוטומטית, אין צורך במיפוי עמודות.</p>`;
  $('#imp-sign').closest('.field').hidden = true;
  $('#imp-map-card').hidden = false;
  $('#imp-result-card').hidden = true;
  previewImport();
  $('#imp-map-card').scrollIntoView({ behavior:'smooth', block:'start' });
}

function startCsvImport(text){
  let rows;
  try{ rows = parseCSV(text); }
  catch(err){ toast('לא הצלחתי לקרוא את הקובץ'); return; }
  if (rows.length < 2){ toast('הקובץ ריק או לא בפורמט CSV'); return; }

  const headerIdx = findHeaderRow(rows);
  const headers = rows[headerIdx];
  const map = autoMap(headers);
  const signMode = guessSignMode(rows, headerIdx, map);
  ui.imp = { kind:'csv', rows, headerIdx, headers, map, signMode };

  $('#imp-map').innerHTML = MAP_FIELDS.map(([field, label]) => `
    <div class="field">
      <label for="map-${field}">${esc(label)}</label>
      <select id="map-${field}" data-map="${field}">
        <option value="">— אין —</option>
        ${headers.map((h, i) => `<option value="${i}"${map[field] === i ? ' selected' : ''}>${esc(h || `עמודה ${i + 1}`)}</option>`).join('')}
      </select>
    </div>`).join('');
  $('#imp-sign').value = signMode;
  $('#imp-sign').closest('.field').hidden = false;
  $('#imp-map-card').hidden = false;
  $('#imp-result-card').hidden = true;
  previewImport();
  $('#imp-map-card').scrollIntoView({ behavior:'smooth', block:'start' });
}

function readMapFromUI(){
  const map = { ...ui.imp.map };
  $$('[data-map]').forEach(sel => {
    const v = sel.value;
    map[sel.dataset.map] = v === '' ? null : Number(v);
  });
  ui.imp.map = map;
  ui.imp.signMode = $('#imp-sign').value;
  return map;
}

function previewImport(){
  if (!ui.imp) return;
  if (ui.imp.kind === 'csv'){
    const map = readMapFromUI();
    ui.imp.parsed = buildRows(ui.imp.rows, ui.imp.headerIdx, map, { signMode:ui.imp.signMode }).rows;
  }
  const parsed = ui.imp.parsed || [];

  if (!parsed.length){
    $('#imp-preview').innerHTML = `<div class="empty"><span class="big">⚠️</span>
      לא זוהתה אף שורה תקינה. בדוק שעמודת התאריך והסכום נבחרו נכון.</div>`;
    $('#btn-import-go').disabled = true;
    return;
  }
  $('#btn-import-go').disabled = false;

  const existing = new Map();
  getState().tx.forEach(t => { const h = t.hash || txHash(t); existing.set(h, (existing.get(h) || 0) + 1); });
  const batch = new Map();
  let dupes = 0;
  parsed.forEach(r => {
    const h = txHash(r);
    batch.set(h, (batch.get(h) || 0) + 1);
    if ((existing.get(h) || 0) >= batch.get(h)) dupes++;
  });

  const inc = parsed.filter(r => r.kind === 'income');
  const exp = parsed.filter(r => r.kind === 'expense');
  const dates = parsed.map(r => r.date).sort();

  $('#imp-preview').innerHTML = `
    ${(ui.imp.warnings || []).map(w => `<p class="small muted">⚠️ ${esc(w)}</p>`).join('')}
    <div class="grid k4" style="margin-bottom:12px">
      ${statTile({ label:'שורות שזוהו', value:plain(parsed.length), small:true })}
      ${statTile({ label:'חדשות לייבוא', value:plain(parsed.length - dupes), small:true,
        note: dupes ? `${plain(dupes)} כפילויות ידולגו` : 'אין כפילויות' })}
      ${statTile({ label:'הוצאות', value:money(sum(exp.map(r => r.amount))), small:true, note:`${exp.length} שורות` })}
      ${statTile({ label:'הכנסות', value:money(sum(inc.map(r => r.amount))), small:true, note:`${inc.length} שורות` })}
    </div>
    <p class="small muted">טווח התאריכים: ${esc(dates[0])} עד ${esc(dates[dates.length - 1])}</p>
    <div class="tablescroll"><table class="dt">
      <thead><tr><th>תאריך</th><th>בית עסק</th><th>קטגוריה משוערת</th><th class="num">סכום</th></tr></thead>
      <tbody>${parsed.slice(0, 8).map(r => {
        const kind = r.kind === 'expense' && looksLikeIncome(r.merchant) ? 'income' : r.kind;
        const cat = guessCategory(r.merchant, kind);
        return `<tr>
          <td class="num">${esc(r.date)}</td>
          <td>${esc(r.merchant)}</td>
          <td>${esc(categoryById(cat).icon)} ${esc(categoryById(cat).name)}</td>
          <td class="num ${kind === 'income' ? 'pos' : 'neg'}">${kind === 'income' ? '+' : '−'}${esc(money(r.amount, { cents:true }))}</td>
        </tr>`;
      }).join('')}</tbody></table></div>
    ${parsed.length > 8 ? `<p class="small muted">ועוד ${plain(parsed.length - 8)} שורות.</p>` : ''}`;
}

function commitImport(){
  if (!ui.imp?.parsed?.length) return;
  const st = getState();
  const accountId = $('#imp-account').value || st.accounts[0]?.id;

  const existing = new Map();
  st.tx.forEach(t => { const h = t.hash || txHash(t); existing.set(h, (existing.get(h) || 0) + 1); });
  const batch = new Map();

  let added = 0, skipped = 0;
  const byCat = new Map();

  for (const r of ui.imp.parsed){
    const h = txHash(r);
    batch.set(h, (batch.get(h) || 0) + 1);
    if ((existing.get(h) || 0) >= batch.get(h)){ skipped++; continue; }

    const kind = r.kind === 'expense' && looksLikeIncome(r.merchant) ? 'income' : r.kind;
    const category = guessCategory(r.merchant, kind);
    S.addTx({
      date:r.date, amount:r.amount, kind, category, merchant:r.merchant,
      note:r.note, accountId, installment:parseInstallment(r.merchant + ' ' + (r.note || '')),
    });
    byCat.set(category, (byCat.get(category) || 0) + 1);
    added++;
  }

  st.meta.lastImportAt = new Date().toISOString();
  const before = st.alerts.length;
  refreshAll();
  const newAlerts = st.alerts.filter(a => !a.read && a.active !== false).length;

  $('#imp-map-card').hidden = true;
  $('#imp-result-card').hidden = false;
  $('#imp-result').innerHTML = `
    <div class="grid k3" style="margin-bottom:12px">
      ${statTile({ label:'תנועות שנוספו', value:plain(added), small:true })}
      ${statTile({ label:'כפילויות שדולגו', value:plain(skipped), small:true, note:'זוהו לפי תאריך, סכום ושם' })}
      ${statTile({ label:'התראות פתוחות', value:plain(newAlerts), small:true })}
    </div>
    <p>הסיווג האוטומטי חילק את התנועות כך:</p>
    <div class="tablescroll"><table class="dt" style="min-width:0"><tbody>
      ${[...byCat.entries()].sort((a, b) => b[1] - a[1]).map(([c, n]) =>
        `<tr><td>${esc(categoryById(c).icon)} ${esc(categoryById(c).name)}</td><td class="num">${n}</td></tr>`).join('')}
    </tbody></table></div>
    <p class="small muted" style="margin-top:10px">
      סיווג שגוי? תקן אותו במסך התנועות — המערכת תזכור את התיקון ותחיל אותו על אותו בית עסק בייבוא הבא.</p>
    <div class="btnrow" style="margin-top:12px">
      <button class="btn btn-primary btn-sm" data-goto="dashboard">ללוח המחוונים</button>
      <button class="btn btn-sm" data-goto="alerts">להתראות (${newAlerts})</button>
    </div>`;

  ui.imp = null;
  $('#imp-file').value = '';
  toast(`יובאו ${added} תנועות${skipped ? `, ${skipped} כפילויות דולגו` : ''}`);
}

/* ============================================================
   חלונית תנועה
   ============================================================ */

function openTxDialog(id = null){
  const st = getState();
  ui.editingTx = id;
  const t = id ? st.tx.find(x => x.id === id) : null;

  $('#dlg-tx-title').textContent = t ? 'עריכת תנועה' : 'תנועה חדשה';
  $('#btn-tx-del').hidden = !t;
  $('#tx-kind').value = t?.kind || 'expense';
  $('#tx-date').value = t?.date || todayISO();
  $('#tx-amount').value = t ? t.amount : '';
  $('#tx-merchant').value = t?.merchant || '';
  $('#tx-note').value = t?.note || '';
  fillAccountSelect($('#tx-acc'), { selected:t?.accountId });
  fillCategorySelect($('#tx-cat'), { kind:$('#tx-kind').value, selected:t?.category || '' });
  if (!t) $('#tx-cat').value = 'other';
  $('#tx-hint').textContent = t
    ? 'שינוי הקטגוריה נשמר גם ככלל לבית העסק הזה בייבוא הבא.'
    : 'הקטגוריה מנוחשת אוטומטית לפי שם בית העסק.';

  const names = [...new Set(st.tx.map(x => x.merchant))].slice(0, 400);
  $('#merchant-list').innerHTML = names.map(n => `<option value="${esc(n)}"></option>`).join('');

  $('#dlg-tx').showModal();
}

function saveTxDialog(){
  const kind = $('#tx-kind').value;
  const date = $('#tx-date').value;
  const amount = Number($('#tx-amount').value);
  const merchant = $('#tx-merchant').value.trim();
  const category = $('#tx-cat').value;
  const accountId = $('#tx-acc').value;
  const note = $('#tx-note').value.trim();

  if (!date || !(amount > 0) || !merchant){ toast('צריך תאריך, סכום ושם בית עסק'); return; }

  if (ui.editingTx){
    S.updateTx(ui.editingTx, { date, amount, kind, category, merchant, note, accountId });
    toast('התנועה עודכנה');
  } else {
    S.addTx({ date, amount, kind, category, merchant, note, accountId,
      installment:parseInstallment(merchant + ' ' + note) });
    toast('התנועה נוספה');
  }
  S.learnRule(merchant, category);
  ui.editingTx = null;
  refreshAll();
}

/* ============================================================
   ייצוא CSV
   ============================================================ */

function exportCSV(){
  const rows = filteredTx();
  if (!rows.length){ toast('אין מה לייצא'); return; }
  const head = ['תאריך','סוג','בית עסק','קטגוריה','חשבון','סכום','הערה'];
  const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const body = rows.map(t => [
    t.date, t.kind === 'income' ? 'הכנסה' : 'הוצאה', t.merchant,
    categoryById(t.category).name, S.accountName(t.accountId),
    (t.kind === 'income' ? '' : '-') + t.amount.toFixed(2), t.note || '',
  ].map(q).join(','));
  download('﻿' + [head.map(q).join(','), ...body].join('\r\n'),
    `כספים-תנועות-${todayISO()}.csv`, 'text/csv;charset=utf-8');
  toast(`יוצאו ${rows.length} תנועות`);
}

function download(text, filename, type = 'application/json'){
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/* ============================================================
   נתוני הדגמה
   ============================================================ */

function buildDemoData(){
  const today = new Date();
  const rnd = (a, b) => a + Math.random() * (b - a);
  const pick = arr => arr[Math.floor(Math.random() * arr.length)];
  const out = [];
  const push = (d, merchant, amount, kind = 'expense', note = '') =>
    out.push({ date:d, merchant, amount:Math.round(amount * 100) / 100, kind, note });

  const MONTHS = 9;
  for (let m = MONTHS - 1; m >= 0; m--){
    const base = new Date(today.getFullYear(), today.getMonth() - m, 1);
    const y = base.getFullYear(), mo = base.getMonth();
    const dim = new Date(y, mo + 1, 0).getDate();
    const day = d => `${y}-${String(mo + 1).padStart(2, '0')}-${String(Math.min(d, dim)).padStart(2, '0')}`;
    const isLast = m === 0;
    const maxDay = isLast ? Math.min(today.getDate(), dim) : dim;
    const rday = () => Math.max(1, Math.floor(rnd(1, maxDay)));

    /* הכנסות */
    push(day(Math.min(10, maxDay)), 'העברת משכורת · מעסיק', 14200 + rnd(-300, 300), 'income');
    if (m % 3 === 0 && maxDay >= 20) push(day(20), 'החזר מס · רשות המסים', rnd(400, 900), 'income');

    /* חיובים קבועים - אחד מהם מתייקר בחודשיים האחרונים */
    const cell = m <= 1 ? 89.9 : 69.9;
    push(day(Math.min(2, maxDay)), 'סלקום', cell);
    push(day(Math.min(3, maxDay)), 'בזק אינטרנט', 99.9);
    push(day(Math.min(4, maxDay)), 'נטפליקס', 54.9);
    push(day(Math.min(4, maxDay)), 'ספוטיפיי משפחתי', 32.9);
    push(day(Math.min(5, maxDay)), 'חברת החשמל', 320 + rnd(-70, 120));
    push(day(Math.min(6, maxDay)), 'הראל ביטוח רכב', 268);
    push(day(Math.min(7, maxDay)), 'הולמס פלייס', 249);
    push(day(Math.min(8, maxDay)), 'עיריית תל אביב ארנונה', 412);
    push(day(Math.min(9, maxDay)), 'שכר דירה', 5400);
    if (maxDay >= 11) push(day(11), 'אלטשולר שחם קרן השתלמות', 1000);
    if (maxDay >= 12) push(day(12), 'עמלת ניהול חשבון', rnd(18, 34));
    if (maxDay >= 13 && m <= 5) push(day(13), `ביתילי רהיטים תשלום ${6 - m} מתוך 12`, 291, 'expense', 'ספה');

    /* משתנות */
    const supers = ['שופרסל דיל','רמי לוי','ויקטורי','אושר עד','יוחננוף'];
    for (let i = 0; i < 4; i++) push(day(rday()), pick(supers), rnd(180, 640));
    const rests = ['ארומה','מקדונלדס','וולט משלוח','פיצה האט','לנדוור','שווארמה הכרם'];
    const restCount = isLast ? 9 : Math.floor(rnd(4, 8));   // החודש האחרון גבוה - כדי שתופיע התראת קפיצה
    for (let i = 0; i < restCount; i++) push(day(rday()), pick(rests), rnd(45, 190));
    for (let i = 0; i < 3; i++) push(day(rday()), pick(['פז דלק','סונול','דור אלון']), rnd(180, 330));
    if (Math.random() < .7) push(day(rday()), pick(['סופר פארם','בית מרקחת כללית']), rnd(60, 240));
    if (Math.random() < .5) push(day(rday()), pick(['קסטרו','פוקס','טרמינל איקס','איקאה']), rnd(150, 780));
    if (Math.random() < .4) push(day(rday()), pick(['יס פלאנט','סינמה סיטי','אסקייפ רום']), rnd(90, 260));
    if (Math.random() < .3) push(day(rday()), 'פנגו חניה', rnd(20, 70));
  }

  /* חיוב כפול מכוון, כדי להדגים את זיהוי הכפילות */
  const last = new Date(today.getFullYear(), today.getMonth(), Math.max(1, today.getDate() - 3));
  const ld = `${last.getFullYear()}-${String(last.getMonth() + 1).padStart(2, '0')}-${String(last.getDate()).padStart(2, '0')}`;
  push(ld, 'איקאה', 349.9);
  push(shiftDays(ld, 1), 'איקאה', 349.9);

  return out;
}

function loadDemo(){
  const st = getState();
  const accountId = st.accounts[0]?.id;
  const cardId = st.accounts.find(a => a.type === 'card')?.id || accountId;
  for (const r of buildDemoData()){
    const kind = r.kind === 'expense' && looksLikeIncome(r.merchant) ? 'income' : r.kind;
    const category = guessCategory(r.merchant, kind);
    S.addTx({ ...r, kind, category, note:r.note,
      accountId: kind === 'income' || /שכר דירה|ארנונה|חשמל|קרן השתלמות|עמלת/.test(r.merchant) ? accountId : cardId,
      installment: parseInstallment(r.merchant) });
  }
  st.budgets = { food:2200, dining:700, transport:900, shopping:600, leisure:400 };
  refreshAll();
  goto('dashboard');
  toast('נטענו נתוני הדגמה של תשעה חודשים');
}

/* ============================================================
   קישור אירועים
   ============================================================ */

function bind(){
  /* --- ניווט --- */
  $$('.tab').forEach(b => b.addEventListener('click', () => goto(b.dataset.tab)));
  window.addEventListener('hashchange', () => goto(location.hash.slice(1) || 'dashboard'));

  document.addEventListener('click', ev => {
    const t = ev.target.closest('[data-goto]');
    if (t){ goto(t.dataset.goto); return; }
  });

  /* --- כפתורי הכותרת --- */
  $('#btn-add').addEventListener('click', () => openTxDialog());
  $('#btn-add-2').addEventListener('click', () => openTxDialog());
  $('#btn-alerts').addEventListener('click', () => goto('alerts'));
  $('#btn-theme').addEventListener('click', () => {
    const order = ['auto','light','dark'];
    const s = getState().settings;
    s.theme = order[(order.indexOf(s.theme || 'auto') + 1) % 3];
    applyTheme();
    save();
    toast(`ערכת צבעים: ${{ auto:'לפי המכשיר', light:'בהירה', dark:'כהה' }[s.theme]}`);
    renderTab(ui.tab);
  });

  /* --- לוח מחוונים --- */
  $('#dash-month').addEventListener('change', e => { ui.month = e.target.value; renderTab(ui.tab); });

  document.addEventListener('click', ev => {
    const btn = ev.target.closest('[data-table]');
    if (!btn) return;
    const panel = document.getElementById(btn.dataset.table);
    const open = panel.hidden;
    panel.hidden = !open;
    btn.setAttribute('aria-expanded', String(open));
    btn.textContent = open ? 'הסתרת הטבלה' : 'הצגה כטבלה';
  });

  /* --- תנועות --- */
  const fmap = { '#f-search':'q', '#f-from':'from', '#f-to':'to', '#f-kind':'kind', '#f-cat':'cat', '#f-acc':'acc' };
  for (const [sel, key] of Object.entries(fmap)){
    $(sel).addEventListener('input', e => { ui.filters[key] = e.target.value; ui.txLimit = 60; renderTransactions(); });
  }
  $('#f-clear').addEventListener('click', () => {
    ui.filters = { q:'', from:'', to:'', kind:'', cat:'', acc:'' };
    Object.keys(fmap).forEach(sel => { $(sel).value = ''; });
    ui.txLimit = 60;
    renderTransactions();
  });
  $('#btn-more').addEventListener('click', () => { ui.txLimit += 100; renderTransactions(); });
  $('#btn-export-csv').addEventListener('click', exportCSV);

  document.addEventListener('click', ev => {
    const b = ev.target.closest('[data-edit]');
    if (b) openTxDialog(b.dataset.edit);
  });

  /* --- חלונית תנועה --- */
  $('#tx-kind').addEventListener('change', e => {
    fillCategorySelect($('#tx-cat'), { kind:e.target.value });
    const m = $('#tx-merchant').value;
    if (m) $('#tx-cat').value = guessCategory(m, e.target.value);
  });
  $('#tx-merchant').addEventListener('change', e => {
    if (!ui.editingTx || !$('#tx-cat').value) {
      const g = guessCategory(e.target.value, $('#tx-kind').value);
      if (g) $('#tx-cat').value = g;
    }
  });
  $('#dlg-tx').addEventListener('close', async () => {
    const v = $('#dlg-tx').returnValue;
    if (v === 'save') saveTxDialog();
    else if (v === 'delete'){
      const id = ui.editingTx;
      if (id && await confirmDialog('מחיקת תנועה', 'התנועה תימחק לצמיתות. להמשיך?', 'מחיקה')){
        S.removeTx(id); refreshAll(); toast('התנועה נמחקה');
      }
      ui.editingTx = null;
    } else ui.editingTx = null;
  });

  /* --- חיובים קבועים --- */
  document.addEventListener('click', ev => {
    const ig = ev.target.closest('[data-rec-ignore]');
    if (ig){
      const k = ig.dataset.recIgnore;
      const st = getState();
      st.recurringOverrides[k] = { ...(st.recurringOverrides[k] || {}), ignored: !st.recurringOverrides[k]?.ignored };
      refreshAll();
      return;
    }
    const fl = ev.target.closest('[data-rec-filter]');
    if (fl){
      const rec = detectRecurring(getState().tx).find(r => r.key === fl.dataset.recFilter);
      ui.filters = { q:rec ? rec.label : '', from:'', to:'', kind:'', cat:'', acc:'' };
      $('#f-search').value = ui.filters.q;
      goto('transactions');
    }
  });

  /* --- תקציב --- */
  document.addEventListener('change', ev => {
    const inp = ev.target.closest('[data-budget]');
    if (!inp) return;
    const st = getState();
    const v = Number(inp.value);
    if (v > 0) st.budgets[inp.dataset.budget] = v;
    else delete st.budgets[inp.dataset.budget];
    refreshAlerts(); save(); updateBadges();
    renderBudget();
  });
  $('#btn-budget-suggest').addEventListener('click', async () => {
    if (!await confirmDialog('הצעת תקציב', 'תיקבע תקרה לכל קטגוריה לפי הממוצע שלך בשלושת החודשים האחרונים, בתוספת 10%. תקציבים קיימים יידרסו. להמשיך?', 'קביעת תקציב')) return;
    const st = getState();
    const key = ui.month || monthKey(todayISO());
    let n = 0;
    for (const c of EXPENSE_CATEGORIES){
      const { avg, activeMonths } = categoryAverage(st.tx, c.id, key, 3);
      if (activeMonths >= 2 && avg >= 100){ st.budgets[c.id] = Math.round((avg * 1.1) / 10) * 10; n++; }
    }
    refreshAll();
    toast(`נקבעו תקציבים ל-${n} קטגוריות`);
  });

  /* --- התראות --- */
  $('#a-filter').addEventListener('change', renderAlerts);
  $('#a-sev').addEventListener('change', renderAlerts);
  $('#btn-read-all').addEventListener('click', () => { markAllRead(); save(); updateBadges(); renderAlerts(); toast('כל ההתראות סומנו כנקראו'); });
  $('#btn-share-digest').addEventListener('click', openDigest);

  document.addEventListener('click', ev => {
    const r = ev.target.closest('[data-alert-read]');
    if (r){
      const a = getState().alerts.find(x => x.id === r.dataset.alertRead);
      if (a) a.read = true;
      save(); updateBadges(); renderAlerts(); N.syncDigestForWorker();
      return;
    }
    const g = ev.target.closest('[data-alert-goto]');
    if (g){
      const tab = g.dataset.alertGoto, ref = g.dataset.alertRef;
      if (tab === 'transactions' && ref){
        const tx = getState().tx.find(t => t.id === ref);
        ui.filters = { q:tx ? tx.merchant : '', from:'', to:'', kind:'', cat: tx ? '' : ref, acc:'' };
        $('#f-search').value = ui.filters.q;
      }
      goto(tab);
    }
  });

  /* --- טיפים --- */
  $('#btn-next-tip').addEventListener('click', () => { nextTip(); save(); renderTips(); });
  document.addEventListener('click', ev => {
    const s = ev.target.closest('[data-tip-save]');
    if (s){ const on = toggleSaveTip(s.dataset.tipSave); save(); renderTips(); renderDashboard(); toast(on ? 'הטיפ נשמר' : 'הטיפ הוסר מהשמורים'); return; }
    const h = ev.target.closest('[data-tip-hide]');
    if (h){ dismissTip(h.dataset.tipHide); save(); renderTips(); toast('הטיפ הוסתר'); }
  });

  /* --- ייבוא --- */
  $('#imp-file').addEventListener('change', async e => {
    const file = e.target.files?.[0];
    if (!file) return;
    startImport(await readFileText(file));
  });
  $('#btn-paste-go').addEventListener('click', () => {
    const v = $('#imp-paste').value.trim();
    if (!v){ toast('אין טקסט להדבקה'); return; }
    startImport(v);
  });
  $('#imp-map').addEventListener('change', previewImport);
  $('#imp-sign').addEventListener('change', previewImport);
  $('#btn-import-go').addEventListener('click', commitImport);
  $('#btn-import-cancel').addEventListener('click', () => {
    ui.imp = null; $('#imp-map-card').hidden = true; $('#imp-file').value = '';
    $('#imp-sign').closest('.field').hidden = false;
  });

  for (const id of ['#btn-backup','#btn-backup-2']){
    $(id).addEventListener('click', () => {
      download(S.exportJSON(), `כספים-גיבוי-${todayISO()}.json`);
      toast('הגיבוי הורד');
    });
  }
  $('#restore-file').addEventListener('change', async e => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    const merge = await confirmDialog('שחזור מגיבוי',
      'לאחד את הגיבוי עם הנתונים הקיימים (בלי לאבד כלום), או להחליף את הכול? "אישור" מאחד.', 'איחוד');
    try{
      const res = S.importJSON(await readFileText(file), { merge });
      refreshAll();
      toast(merge ? `אוחדו ${res.added} תנועות, ${res.skipped} כפולות דולגו` : 'הנתונים שוחזרו');
    }catch(err){ toast('הקובץ אינו גיבוי תקין'); }
  });
  $('#btn-demo').addEventListener('click', loadDemo);
  $('#btn-demo-2').addEventListener('click', loadDemo);

  /* --- הגדרות --- */
  $('#set-notif').addEventListener('change', async e => {
    const st = getState();
    if (e.target.checked){
      const p = await N.requestPermission();
      if (p !== 'granted'){
        e.target.checked = false;
        st.settings.notifications = false;
        toast(p === 'denied' ? 'הדפדפן חוסם התראות לאתר הזה' : 'ההרשאה לא ניתנה');
      } else {
        st.settings.notifications = true;
        await N.registerServiceWorker();
        await N.sendTestNotification();
        toast('ההתראות הופעלו');
      }
    } else {
      st.settings.notifications = false;
      toast('ההתראות כובו');
    }
    save(); renderSettings(); N.syncDigestForWorker();
  });
  $('#btn-test-notif').addEventListener('click', async () => {
    if (N.permission() !== 'granted'){ toast('צריך קודם לאשר התראות'); return; }
    await N.sendTestNotification();
  });
  $('#btn-install').addEventListener('click', async () => {
    if (!ui.deferredInstall){
      toast('בדפדפן הזה מתקינים דרך התפריט: "הוספה למסך הבית"');
      return;
    }
    ui.deferredInstall.prompt();
    const res = await ui.deferredInstall.userChoice;
    if (res.outcome === 'accepted') toast('המערכת הותקנה');
    ui.deferredInstall = null;
  });

  const setNum = (sel, key, min, max) => $(sel).addEventListener('change', e => {
    const v = Number(e.target.value);
    if (Number.isFinite(v) && v >= min && v <= max) getState().settings[key] = v;
    else e.target.value = getState().settings[key];
    refreshAll();
  });
  setNum('#set-pct', 'minPctChange', 1, 100);
  setNum('#set-abs', 'minAbsChange', 1, 500);
  setNum('#set-spike', 'spikePct', 5, 200);
  setNum('#set-unusual', 'unusualFactor', 1.5, 10);
  setNum('#set-stale', 'staleDays', 3, 90);
  setNum('#set-tipdays', 'tipsFrequencyDays', 1, 60);

  $('#set-theme').addEventListener('change', e => {
    getState().settings.theme = e.target.value;
    applyTheme(); save(); renderTab(ui.tab);
  });

  $('#btn-add-acc').addEventListener('click', () => {
    const name = $('#acc-name').value.trim();
    if (!name){ toast('צריך שם'); return; }
    getState().accounts.push({ id:uid('acc'), name, type:$('#acc-type').value });
    $('#acc-name').value = '';
    refreshAll();
    toast('החשבון נוסף');
  });
  document.addEventListener('click', async ev => {
    const d = ev.target.closest('[data-acc-del]');
    if (!d) return;
    const st = getState();
    const id = d.dataset.accDel;
    const n = st.tx.filter(t => t.accountId === id).length;
    if (!await confirmDialog('מחיקת חשבון',
      n ? `לחשבון משויכות ${n} תנועות. הן יעברו לחשבון הראשון ברשימה. להמשיך?` : 'למחוק את החשבון?', 'מחיקה')) return;
    st.accounts = st.accounts.filter(a => a.id !== id);
    const fallback = st.accounts[0]?.id;
    st.tx.forEach(t => { if (t.accountId === id) t.accountId = fallback; });
    refreshAll();
  });

  $('#btn-wipe').addEventListener('click', async () => {
    if (!await confirmDialog('מחיקת כל הנתונים',
      'כל התנועות, התקציבים, הכללים וההתראות יימחקו מהדפדפן הזה. אין דרך לשחזר בלי קובץ גיבוי. להמשיך?', 'מחיקה סופית')) return;
    S.wipe();
    ui.month = null;
    refreshAll();
    goto('dashboard');
    toast('כל הנתונים נמחקו');
  });

  /* --- תקציר --- */
  $('#btn-digest-wa').addEventListener('click', () => window.open(N.whatsappLink(N.buildDigestText()), '_blank', 'noopener'));
  $('#btn-digest-mail').addEventListener('click', () => { location.href = N.mailtoLink(N.buildDigestText()); });
  $('#btn-digest-copy').addEventListener('click', () => copyText(N.buildDigestText()));
  $('#digest-copy').addEventListener('click', () => copyText($('#digest-text').value));

  /* --- התקנה --- */
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); ui.deferredInstall = e; });

  /* --- קיצורי מקלדת --- */
  document.addEventListener('keydown', e => {
    if (e.target.matches('input, textarea, select')) return;
    if (e.key === 'n' || e.key === 'ן'){ e.preventDefault(); openTxDialog(); }
    if (e.key === '/'){ e.preventDefault(); goto('transactions'); $('#f-search').focus(); }
  });
}

function openDigest(){
  const text = N.buildDigestText();
  $('#digest-text').value = text;
  $('#digest-wa').href = N.whatsappLink(text);
  $('#digest-mail').href = N.mailtoLink(text);
  $('#dlg-digest').showModal();
}

async function copyText(text){
  try{
    await navigator.clipboard.writeText(text);
    toast('הועתק');
  }catch{
    const ta = document.createElement('textarea');
    ta.value = text; document.body.appendChild(ta); ta.select();
    try{ document.execCommand('copy'); toast('הועתק'); }
    catch{ toast('ההעתקה נחסמה — אפשר לסמן ולהעתיק ידנית'); }
    ta.remove();
  }
}

function readFileText(file){
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result || ''));
    r.onerror = () => reject(r.error);
    // קובצי בנק ישראליים מגיעים לא פעם ב-windows-1255; אם יש סימני שאלה, ננסה שוב
    r.readAsText(file, 'utf-8');
  }).then(text => {
    if (!/�/.test(text)) return text;
    return new Promise(resolve => {
      const r2 = new FileReader();
      r2.onload = () => resolve(String(r2.result || ''));
      r2.onerror = () => resolve(text);
      r2.readAsText(file, 'windows-1255');
    });
  });
}

/* ---------------- ערכת צבעים ---------------- */

function applyTheme(){
  const t = getState().settings.theme || 'auto';
  if (t === 'auto') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', t);
}

/* ============================================================
   הפעלה
   ============================================================ */

function boot(){
  S.load();
  applyTheme();
  bind();

  const st = getState();
  refreshAlerts();
  st.meta.lastVisitAt = new Date().toISOString();
  save({ immediate:true });

  ensureMonth();
  updateBadges();
  $('#onboard').hidden = st.tx.length > 0;

  goto(location.hash.slice(1) || 'dashboard');

  /* התראות: רישום, סנכרון תקציר ובדיקה תקופתית כל עוד העמוד פתוח */
  N.registerServiceWorker();
  N.syncDigestForWorker();
  if (st.settings.notifications) N.pushPendingAlerts();
  setInterval(() => {
    refreshAlerts();
    save();
    updateBadges();
    N.syncDigestForWorker();
    if (getState().settings.notifications) N.pushPendingAlerts();
  }, 30 * 60 * 1000);

  /* מצב כהה של המערכת משתנה תוך כדי - מציירים מחדש כדי שהגרפים יתעדכנו */
  if (window.matchMedia){
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => {
      if ((getState().settings.theme || 'auto') === 'auto') renderTab(ui.tab);
    });
  }

  S.subscribe((reason, payload) => {
    if (reason === 'import') refreshAll({ recompute:true });
    if (reason === 'storage-error'){
      toast('אין מקום לשמור בדפדפן. הורד גיבוי ומחק תנועות ישנות.');
      console.error('שמירה נכשלה', payload);
    }
  });

  // השמירה מושהית בכמה עשיות שנייה כדי לא לכתוב על כל הקשה.
  // לפני שהעמוד נסגר או עובר לרקע כותבים מיד, כדי שהעריכה האחרונה לא תאבד.
  const flush = () => save({ immediate:true });
  window.addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();
