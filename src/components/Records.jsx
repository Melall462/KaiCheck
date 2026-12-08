import { useEffect, useMemo, useState } from 'react';
import { daysInMonth, fmtDate, mondayOf, monthStart, parseKey } from '../data';
import { latestMap, periodFor } from '../logic';
import { useStore } from '../store';

const monthLabel = (k) => fmtDate(k, { month: 'long', year: 'numeric' });
const shiftMonth = (k, n) => {
  const d = parseKey(k);
  d.setMonth(d.getMonth() + n, 1);
  return monthStart(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`);
};

/** The month at a glance, for showing a reviewer. Daily items by day, weekly and monthly items by week. */
export default function Records() {
  const { state, actions } = useStore();
  const choices = state.profile.centres.filter((c) => c.role === 'owner' || c.role === 'manager');
  const [centreId, setCentreId] = useState(choices.find((c) => c.id === state.centreId)?.id ?? choices[0]?.id);
  const [month, setMonth] = useState(monthStart(state.today));
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    let off = false;
    setRows(null);
    setErr('');
    const from = mondayOf(month);
    const to = `${month.slice(0, 8)}${String(daysInMonth(month)).padStart(2, '0')}`;
    actions
      .loadRange(centreId, from, to)
      .then((r) => !off && setRows(r))
      .catch((e) => !off && setErr(e.message || 'Could not load the record.'));
    return () => {
      off = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [centreId, month]);

  const lists = state.checklists.filter((c) => c.centreId === centreId);
  const days = useMemo(() => {
    const out = [];
    for (let d = 1; d <= daysInMonth(month); d++) {
      const k = `${month.slice(0, 8)}${String(d).padStart(2, '0')}`;
      const wd = parseKey(k).getDay();
      if (wd !== 0 && wd !== 6 && k <= state.today) out.push(k);
    }
    return out;
  }, [month, state.today]);
  const weeks = useMemo(() => [...new Set(days.map(mondayOf))], [days]);

  const table = useMemo(() => {
    if (!rows) return null;
    const m = latestMap(rows);
    const get = (it, s, period) => m.get(`${it.id}|${period}`);
    const daily = [];
    const periodic = [];
    for (const cl of lists) {
      const dailyItems = cl.sections.filter((s) => s.frequency === 'daily').flatMap((s) => s.items);
      if (dailyItems.length)
        daily.push({
          title: cl.title,
          cells: days.map((k) => {
            let ok = 0;
            let prob = 0;
            for (const it of dailyItems) {
              const c = m.get(`${it.id}|${k}`);
              if (c?.status === 'ok') ok++;
              else if (c?.status === 'problem') prob++;
            }
            return { pct: Math.round((ok / dailyItems.length) * 100), prob };
          }),
        });
      for (const s of cl.sections) {
        if (s.frequency !== 'weekly' && s.frequency !== 'monthly') continue;
        periodic.push({
          title: `${cl.title} · ${s.title}`,
          monthly: s.frequency === 'monthly',
          cells: weeks.map((w) => {
            const period = s.frequency === 'monthly' ? month : periodFor(s.frequency, w);
            const done = s.items.filter((it) => get(it, s, period)?.status === 'ok').length;
            return { done, total: s.items.length };
          }),
        });
      }
    }
    return { daily, periodic };
  }, [rows, lists, days, weeks]);

  const csv = () => {
    if (!table) return;
    const q = (x) => `"${String(x).replace(/"/g, '""')}"`;
    const centre = state.profile.centres.find((c) => c.id === centreId)?.name ?? '';
    const lines = [['Centre', 'Checklist', ...days].map(q).join(',')];
    for (const r of table.daily) lines.push([centre, r.title, ...r.cells.map((c) => `${c.pct}%${c.prob ? ' (problem)' : ''}`)].map(q).join(','));
    lines.push('');
    lines.push(['Centre', 'Weekly and monthly tasks', ...weeks.map((w) => `week of ${w}`)].map(q).join(','));
    for (const r of table.periodic) lines.push([centre, r.title, ...r.cells.map((c) => `${c.done}/${c.total}`)].map(q).join(','));
    const url = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `kaicheck-${centre.replace(/\W+/g, '-')}-${month.slice(0, 7)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const cls = (c) => (c.pct === 100 ? 'p100' : c.pct === 0 ? 'p0' : 'pmid');

  return (
    <>
      <div className="page-h">
        <div>
          <h1>Monthly record</h1>
          <p>Share of items done each day. Use this when a reviewer asks to see your records.</p>
        </div>
        <div className="row">
          <button className="btn small" onClick={() => setMonth(shiftMonth(month, -1))} aria-label="Previous month">←</button>
          <b>{monthLabel(month)}</b>
          <button className="btn small" onClick={() => setMonth(shiftMonth(month, 1))} disabled={shiftMonth(month, 1) > state.today} aria-label="Next month">→</button>
          <button className="btn primary small" onClick={csv} disabled={!table}>Download spreadsheet</button>
          <button className="btn small" onClick={() => window.print()}>Print</button>
        </div>
      </div>
      {choices.length > 1 && (
        <div className="tabs" role="group" aria-label="Centre">
          {choices.map((c) => (
            <button key={c.id} aria-pressed={c.id === centreId} onClick={() => setCentreId(c.id)}>{c.name}</button>
          ))}
        </div>
      )}
      {err && <p className="err">{err}</p>}
      {!table && !err && <p className="sub" role="status">Loading…</p>}
      {table && (
        <>
          <div className="ck-scroll">
            <table className="ck-table">
              <thead>
                <tr>
                  <th scope="col">Daily checks</th>
                  {days.map((k) => <th key={k} scope="col">{fmtDate(k, { weekday: 'short', day: 'numeric' })}</th>)}
                </tr>
              </thead>
              <tbody>
                {table.daily.map((r) => (
                  <tr key={r.title}>
                    <th scope="row">{r.title}</th>
                    {r.cells.map((c, i) => <td key={days[i]} className={cls(c)}>{c.pct}%{c.prob ? ' !' : ''}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="sub">0% is a missed day. A "!" means a problem was reported that day.</p>
          <div className="ck-scroll">
            <table className="ck-table">
              <thead>
                <tr>
                  <th scope="col">Weekly and monthly tasks</th>
                  {weeks.map((w) => <th key={w} scope="col">Week of {fmtDate(w, { day: 'numeric', month: 'short' })}</th>)}
                </tr>
              </thead>
              <tbody>
                {table.periodic.map((r) => (
                  <tr key={r.title}>
                    <th scope="row">{r.title}</th>
                    {r.cells.map((c, i) => (
                      <td key={weeks[i]} className={c.done === c.total ? 'p100' : c.done === 0 ? 'p0' : 'pmid'}>{c.done}/{c.total}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="sub">Monthly tasks show the same count in every week, since they are done once a month.</p>
        </>
      )}
    </>
  );
}
