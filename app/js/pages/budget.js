// Budget: Home strip + Budget page. Reads the household budget-summary service through the
// nginx proxy at /budget/summary.json (nginx adds the token, so the tablet never holds it).
// The numbers are worked out by the service; this file only draws them.

const B = { s: null, at: 0, err: null };
const GOOD = '#3DBF84', BAD = '#F08A7E', BAD2 = '#F06A5B', WARN = '#F2B84B', INFO = '#7FA9EE';

export async function poll(ctx) {
  const url = (ctx.C.budget && ctx.C.budget.url) || '';
  if (!url) { B.err = 'not configured'; return; }
  try {
    const r = await fetch(url, { cache: 'no-store' });
    if (!r.ok) throw new Error(r.status === 401 ? 'token rejected (re-run deploy/budget.sh)' : r.status === 502 || r.status === 504 ? 'budget service not reachable' : 'HTTP ' + r.status);
    B.s = await r.json(); B.at = Date.now(); B.err = null;
  } catch (e) { B.err = e.message; }
}
export const ready = () => !!B.s;

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function money(v, k) {
  if (v == null || isNaN(v)) return '—';
  const a = Math.abs(v);
  const s = k && a >= 10000 ? '$' + (a / 1000).toFixed(a >= 100000 ? 0 : 1).replace(/\.0$/, '') + 'k' : '$' + Math.round(a).toLocaleString('en-AU');
  return (v < 0 ? '−' : '') + s;
}
const leftTxt = (x) => x.left >= 0 ? money(x.left) : money(-x.left) + ' over';
const leftCol = (x) => x.left >= 0 ? GOOD : BAD;
const day = (iso) => { const d = new Date(iso + 'T00:00:00'); return d.getDate() + ' ' + MON[d.getMonth()]; };
const wday = (iso) => { const d = new Date(iso + 'T00:00:00'); return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()] + ' ' + d.getDate() + ' ' + MON[d.getMonth()]; };
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
function freshDot(f) { return f.level === 'ok' ? GOOD : f.level === 'amber' ? WARN : BAD2; }
function freshText(f) { return f.data_up_to ? 'Data to ' + day(f.data_up_to) : 'No data yet'; }

// ---------------------------------------------------------------- charts
function paceSvg(p, W, H) {
  const L = 4, R = W - 4, T = 6, Bm = H - 6;
  const max = Math.max(p.budget, p.spent) * 1.08 || 1;
  const X = (d) => L + d / p.days_in_month * (R - L), Y = (v) => Bm - v / max * (Bm - T);
  const col = p.status === 'under' ? GOOD : BAD;
  const pts = [[0, 0]].concat(p.daily_cumulative.map((v, i) => [i + 1, v]));
  const line = pts.map(([d, v], i) => (i ? 'L' : 'M') + X(d).toFixed(1) + ',' + Y(v).toFixed(1)).join('');
  const last = pts[pts.length - 1];
  return '<svg width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" aria-hidden="true" style="flex:0 0 auto;display:block">' +
    '<line x1="' + X(0) + '" y1="' + Y(0) + '" x2="' + X(p.days_in_month) + '" y2="' + Y(p.budget).toFixed(1) + '" stroke="#9AA4B2" stroke-width="1.6" stroke-dasharray="6 6"/>' +
    '<path d="' + line + 'L' + X(last[0]).toFixed(1) + ',' + Bm + 'L' + X(0) + ',' + Bm + 'Z" fill="' + col + '" fill-opacity="0.14"/>' +
    '<path d="' + line + '" fill="none" stroke="' + col + '" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>' +
    '<circle cx="' + X(last[0]).toFixed(1) + '" cy="' + Y(last[1]).toFixed(1) + '" r="5.5" fill="' + col + '" stroke="#161A20" stroke-width="3"/></svg>';
}
function netSvg(n, W, H) {
  const T = 6, Bm = H - 20, m = n.months, vals = m.map((x) => x.net), hi = Math.max(n.target, ...vals, 1), lo = Math.min(0, ...vals);
  const Y = (v) => T + (hi - v) / (hi - lo) * (Bm - T), step = W / m.length, bw = step * 0.6;
  let g = '<line x1="0" x2="' + W + '" y1="' + Y(0).toFixed(1) + '" y2="' + Y(0).toFixed(1) + '" stroke="#2E343D"/>';
  m.forEach((x, i) => {
    const px = i * step + (step - bw) / 2, y0 = Y(0), y1 = Y(x.net), col = x.net >= n.target ? GOOD : x.net >= 0 ? WARN : BAD;
    g += '<rect x="' + px.toFixed(1) + '" y="' + Math.min(y0, y1).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + Math.max(1.5, Math.abs(y1 - y0)).toFixed(1) + '" rx="3" fill="' + col + '"' + (x.partial ? ' fill-opacity="0.4"' : '') + '/>' +
      '<text x="' + (px + bw / 2).toFixed(1) + '" y="' + (H - 4) + '" fill="#7A7A80" font-size="12" text-anchor="middle">' + MON[+x.month.slice(5) - 1][0] + '</text>';
  });
  g += '<line x1="0" x2="' + W + '" y1="' + Y(n.target).toFixed(1) + '" y2="' + Y(n.target).toFixed(1) + '" stroke="#F2F2F2" stroke-width="1.3" stroke-dasharray="5 5" opacity="0.8"/>';
  return '<svg width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" aria-hidden="true" style="display:block">' + g + '</svg>';
}
function owedSvg(hist, W, H) {
  const v = hist.map((h) => h.owed), hi = Math.max(...v), lo = Math.min(...v), pad = (hi - lo) * 0.15 || 1000;
  const X = (i) => 4 + i / (v.length - 1) * (W - 8), Y = (x) => 4 + (hi + pad - x) / (hi - lo + 2 * pad) * (H - 8);
  const line = v.map((x, i) => (i ? 'L' : 'M') + X(i).toFixed(1) + ',' + Y(x).toFixed(1)).join('');
  return '<svg width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" aria-hidden="true" style="display:block">' +
    '<path d="' + line + 'L' + X(v.length - 1) + ',' + H + 'L' + X(0) + ',' + H + 'Z" fill="' + INFO + '" fill-opacity="0.12"/>' +
    '<path d="' + line + '" fill="none" stroke="' + INFO + '" stroke-width="2.6" stroke-linejoin="round"/>' +
    '<circle cx="' + X(v.length - 1).toFixed(1) + '" cy="' + Y(v[v.length - 1]).toFixed(1) + '" r="4.5" fill="' + INFO + '"/></svg>';
}

// ---------------------------------------------------------------- Home strip
export function strip(ctx) {
  const s = B.s;
  if (!s) {
    return '<button class="bstrip glass card p" data-act="page" data-v="budget"><span class="bmsg">' + ctx.svg('budget', 28, 1.6, 'var(--text-3)') +
      '<span>' + (B.err === 'not configured' ? 'Budget not set up yet — see deploy/budget.sh' : B.err ? 'Budget: ' + ctx.esc(B.err) : 'Loading budget…') + '</span></span></button>';
  }
  if (!s.left) return '<button class="bstrip glass card p" data-act="page" data-v="budget"><span class="bmsg">Budget service needs updating (no “left this month” figures yet)</span></button>';
  const p = s.pace, fr = s.freshness, under = p.status === 'under', e = s.left.essentials, ev = s.left.pots[0];
  return '<button class="bstrip glass card p" data-act="page" data-v="budget" aria-label="Budget: ' + ctx.esc(money(p.spent) + ' of ' + money(p.budget) + ' spent, ' + (under ? 'under' : 'over') + ' pace. Essentials ' + leftTxt(e) + ' left' + (ev ? ', ' + ev.label + ' ' + leftTxt(ev) + ' left' : '')) + '">' +
    '<span class="bcol"><span class="k">Spent this month</span><span class="bv">' + money(p.spent) + ' <small>of ' + money(p.budget) + '</small></span>' +
      '<span class="s" style="color:' + (under ? GOOD : BAD) + '">' + (under ? 'Under pace' : 'Over pace') + ' · ' + (p.left >= 0 ? money(p.left) + ' left' : money(-p.left) + ' over') + '</span></span>' +
    paceSvg(p, 260, 60) +
    '<span class="bcol bleft"><span class="k lhead"><span>Left this month</span><span class="s"><i class="fdot" style="background:' + freshDot(fr) + '"></i>' + (fr.data_up_to ? 'to ' + day(fr.data_up_to) : 'no data') + '</span></span>' +
      '<span class="lrow"><span>Essentials</span><b style="color:' + leftCol(e) + '">' + leftTxt(e) + '</b></span>' +
      (ev ? '<span class="lrow"><span>' + ctx.esc(ev.label) + '</span><b style="color:' + leftCol(ev) + '">' + leftTxt(ev) + '</b></span>' : '') +
      '</span></button>';
}

// ---------------------------------------------------------------- Budget page
function card(title, right, body, explain, extra) {
  return '<section class="glass card bcard"' + (extra || '') + '><div class="phead"><h2>' + title + '</h2>' + (right ? '<span class="psub">' + right + '</span>' : '') + '</div>' +
    body + (explain ? '<div class="bex">' + explain + '</div>' : '') + '</section>';
}
function rowLine(l, r, rc) { return '<div class="brow"><span>' + l + '</span><span' + (rc ? ' style="color:' + rc + '"' : '') + '>' + r + '</span></div>'; }

export function render(ctx) {
  const main = ctx.$('#main');
  const s = B.s;
  if (!s) {
    main.innerHTML = '<section class="glass card soon">' + ctx.svg('budget', 44, 1.6, 'var(--text-2)') + '<h2>Budget</h2><p>' +
      (B.err === 'not configured' ? 'Set up the budget proxy with <code>deploy/budget.sh</code> on this LXC.' : B.err ? 'Can’t load the budget: ' + ctx.esc(B.err) : 'Loading…') + '</p></section>';
    return;
  }
  if (!s.left) { main.innerHTML = '<section class="glass card soon"><h2>Budget</h2><p>The budget service needs updating to show “left this month”.</p></section>'; return; }
  const p = s.pace, L = s.left, A = s.accounts, m = s.mortgage, n = s.net, fr = s.freshness, under = p.status === 'under';
  const df = m.debt_free_at_current_pace, dt = m.debt_free_at_target;
  let h = '<div class="bhead"><h2>Budget · ' + ctx.esc(p.month) + '</h2><span class="psub"><i class="fdot" style="background:' + freshDot(fr) + '"></i>' + freshText(fr) + '</span></div>';

  (s.problems || []).forEach((x) => {
    h += '<section class="glass card bwarn">' + ctx.esc(x.account) + ' · ' + day(x.date) + ': ' + ctx.esc(x.description) + ', ' + money(x.amount) + '</section>';
  });

  h += '<div class="b4">' +
    tile('Essentials left', '<span style="color:' + leftCol(L.essentials) + '">' + leftTxt(L.essentials) + '</span>', (L.essentials.bills_due ? money(L.essentials.bills_due) + ' bills still due' : 'of ' + money(L.essentials.budget))) +
    L.pots.slice(0, 1).map((x) => tile(ctx.esc(x.label) + ' left', '<span style="color:' + leftCol(x) + '">' + leftTxt(x) + '</span>', 'of ' + money(x.budget) + ' a month')).join('') +
    tile('In the bank', money(A.in_bank), 'all ' + A.accounts_counted + ' accounts') + tile('Owed', money(m.owed), 'both mortgages') + '</div>';

  h += '<div class="b2">' +
    card('Spent this month', '<span style="color:' + (under ? GOOD : BAD) + ';font-weight:600">' + (under ? 'Under pace' : 'Over pace') + '</span>',
      '<div class="bbig">' + money(p.spent) + ' <small>of ' + money(p.budget) + '</small></div>' + paceSvg(p, 330, 100) +
      rowLine(p.left >= 0 ? money(p.left) + ' left for ' + p.days_left + ' days' : money(-p.left) + ' over budget', 'pace today ' + money(p.expected_by_today)) +
      (p.not_yet_imported ? rowLine('<span class="dim">includes pending at the bank</span>', '<span class="dim">' + money(p.not_yet_imported) + '</span>') : ''),
      'Everything paid out of your accounts since the 1st (not transfers, mortgage or savings). Pace is the dashed line to the month’s budget. “Left” figures draw down from each budget, whichever account paid.') +
    card('Monthly net', 'target ' + money(n.target),
      '<div class="bbig" style="color:' + (n.months[n.months.length - 1].net >= n.target ? GOOD : 'var(--text)') + '">' + money(n.months[n.months.length - 1].net) + ' <small>so far this month</small></div>' + netSvg(n, 330, 104) +
      rowLine(n.months_on_target + ' of ' + n.months_counted + ' months on target', 'last month ' + money(n.months[n.months.length - 2].net)),
      'Money in, minus spending and loan interest: what’s left for the mortgages and savings.') + '</div>';

  const pd = Math.max(0, Math.min(100, m.paid_down_this_month / m.target_monthly * 100));
  h += '<div class="b2">' +
    card('Mortgages', df ? '<span style="color:' + GOOD + ';font-weight:600">Debt-free ' + ctx.esc(df.label) + '</span>' : '',
      '<div class="bbig">' + money(m.owed) + '</div>' + owedSvg(m.history, 330, 46) +
      rowLine('Paid down this month', money(m.paid_down_this_month) + ' <span class="dim">of ' + money(m.target_monthly) + '</span>') +
      '<div class="bbar"><i style="width:' + pd.toFixed(1) + '%;background:' + INFO + '"></i></div>',
      '<b class="bkey">12 months: ' + money(m.paid_down_12m) + ' off the principal, ' + money(m.interest_12m) + ' interest and fees.</b> ' +
      'Debt-free at that pace' + (dt ? '; ' + ctx.esc(dt.label) + ' at target' : '') + '.') +
    card('Bills, next 14 days', money(s.bills.reduce((a, x) => a + x.amount, 0)),
      (s.bills.length ? s.bills.slice(0, 5).map((x) => rowLine(ctx.esc(x.name) + ' <span class="dim">' + (x.late ? 'late · ' : '') + wday(x.due) + '</span>', money(x.amount), x.high || x.late ? BAD : null)).join('')
        : '<div class="bempty">None due. Add your regular bills as Subscriptions in Firefly to see them here.</div>') +
      (A.watch.length ? '<div class="bwatch">' + A.watch.map((w) => rowLine(ctx.esc(w.label), money(w.balance))).join('') + '</div>' : ''),
      null) + '</div>';

  const fn = s.fun;
  const COLS = ['var(--hi)', INFO, WARN, GOOD];
  h += '<div class="b2">' +
    card('Above usual this month', '',
      s.above_usual.length ? s.above_usual.map((a) => rowLine(ctx.esc(a.category) + ' <span class="dim">' + money(a.this_month) + ' vs ' + money(a.usual) + '</span>', '+' + a.pct + '%', a.pct >= 50 ? BAD : WARN)).join('')
        : '<div class="bempty">Nothing well above the usual.</div>',
      'This month against the average of the last 6 months.') +
    card('Yearly pots ' + fn.starts.slice(0, 4), money(fn.pots.filter((x) => !x.monthly).reduce((a, x) => a + (x.yearly || 0), 0)) + ' a year',
      (!fn.started ? rowLine('Fun this month', money(p.fun_spent) + ' <span class="dim">of ' + money(p.fun_budget) + '</span>') : '') +
      fn.pots.filter((x) => x.yearly && !x.monthly).map((x, i) => '<div class="bpot">' + rowLine(ctx.esc(x.label), money(x.spent) + ' <span class="dim">of ' + money(x.yearly) + '</span>') +
        '<div class="bbar"><i style="width:' + Math.max(1.5, Math.min(100, x.spent / x.yearly * 100)).toFixed(1) + '%;background:' + COLS[i % COLS.length] + '"></i></div></div>').join(''),
      fn.started ? 'Unspent fun rolls over month to month.' : 'The pots start ' + day(fn.starts) + '. Unspent fun rolls over.') + '</div>';

  main.innerHTML = h;
}
function tile(l, v, e) { return '<div class="glass card btile"><span class="k">' + l + '</span><span class="bv">' + v + '</span><span class="s">' + e + '</span></div>'; }
