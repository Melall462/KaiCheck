import { GROUPS, checklistStats, daySummary, forGroup, shortTitle, statusLabel } from '../logic';
import { useStore } from '../store';

const REGISTERS = ['Sunscreen register', 'Nappy change and toileting', 'Sleep chart', 'Infant / toddler bottle and meal chart'];
const BLURB = { daily: 'Every day', weekly: 'Once this week', monthly: 'Once this month' };

/** Overview: how each group is going, and a shortcut to anything that needs attention. */
export default function Today({ go }) {
  const { state, map } = useStore();
  const nowMins = state.now.getHours() * 60 + state.now.getMinutes();
  const mine = state.checklists.filter((c) => c.centreId === state.centreId);
  const food = daySummary(state, state.today);

  return (
    <>
      <div className="page-h">
        <div>
          <h1>Overview</h1>
          <p>{state.centre.name}. Pick a group on the left, or open a form from here.</p>
        </div>
      </div>
      <div className="ck-grid">
        {GROUPS.map(([g, label]) => {
          const tot = { due: 0, done: 0, prob: 0, over: 0 };
          const items = [];
          for (const cl of mine) {
            const f = forGroup(cl, g);
            if (!f) continue;
            const st = checklistStats(f, map, state.today, nowMins);
            for (const k of Object.keys(tot)) tot[k] += st[k];
            items.push({ f, st });
          }
          const pct = tot.due ? Math.round((tot.done / tot.due) * 100) : 0;
          const [lab, cls] = statusLabel(tot);
          return (
            <section key={g} className="ck-card ck-over">
              <header>
                <h3>{label}</h3>
                <span className={`ck-pill ${cls}`}>{lab}</span>
              </header>
              <div className="ck-stats">
                <div className="ck-stat ok"><b>{pct}%</b><span>{tot.done} of {tot.due} done</span></div>
                <div className="ck-stat warn"><b>{tot.over}</b><span>overdue</span></div>
                <div className="ck-stat bad"><b>{tot.prob}</b><span>problems</span></div>
              </div>
              <p className="sub" style={{ margin: '0 16px 10px' }}>{BLURB[g]}</p>
              <ul className="ck-list">
                {items.map(({ f, st }) => {
                  const [l2, c2] = statusLabel(st);
                  return (
                    <li key={f.id}>
                      <button className="lnk" onClick={() => go('cl', { clId: f.id, group: g })}>
                        <b>{shortTitle(f.title)}</b>
                        <small>{st.done} of {st.due}</small>
                      </button>
                      <span className={`ck-pill ${c2}`}>{l2}</span>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
        <section className="ck-card ck-over">
          <header>
            <h3>Meals and allergies</h3>
            <span className={`ck-pill ${food.todo ? 'warn' : food.count ? 'ok' : 'mute'}`}>{food.todo ? `${food.todo} to check` : food.count ? 'Done' : 'Not started'}</span>
          </header>
          <div className="ck-stats">
            <div className="ck-stat ok"><b>{food.count}</b><span>served today</span></div>
            <div className="ck-stat warn"><b>{food.todo}</b><span>to check</span></div>
          </div>
          <ul className="ck-list">
            <li><button className="lnk" onClick={() => go('log')}><b>Open the meal log</b><small>Log meals and check allergy clashes</small></button></li>
          </ul>
        </section>
      </div>
      <h2 className="ck-sec">Registers for each child</h2>
      <div className="ck-grid">
        {REGISTERS.map((r) => (
          <div key={r} className="ck-tile soon">
            <h3>{r}</h3>
            <div className="ck-meta"><span className="ck-pill mute">Coming soon</span></div>
          </div>
        ))}
      </div>
    </>
  );
}
