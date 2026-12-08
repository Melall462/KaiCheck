import { fmtTime } from '../data';
import { checklistStats, doneFor, dueMins, fmtMins, statusLabel } from '../logic';
import { useStore } from '../store';

/** Both centres side by side: what is behind, what went wrong, and where each checklist is up to. */
export default function Dashboard({ openChecklist }) {
  const { state, map, actions } = useStore();
  const nowMins = state.now.getHours() * 60 + state.now.getMinutes();
  const centres = state.profile.centres.filter((c) => c.role === 'owner');

  return (
    <>
      <div className="page-h">
        <div>
          <h1>{centres.length > 1 ? 'All centres' : centres[0]?.name}</h1>
          <p>Where every checklist is up to right now. Tap one to open it.</p>
        </div>
      </div>
      <div className="ck-two">
        {centres.map((ce) => {
          const lists = state.checklists.filter((c) => c.centreId === ce.id);
          const tot = { due: 0, done: 0, prob: 0, over: 0 };
          const probs = [];
          const overdue = [];
          for (const cl of lists) {
            const st = checklistStats(cl, map, state.today, nowMins);
            for (const k of Object.keys(tot)) tot[k] += st[k];
            for (const s of cl.sections) {
              if (s.frequency === 'as_needed') continue;
              const dm = dueMins(s.dueTime);
              let late = 0;
              for (const it of s.items) {
                const c = doneFor(map, s, it, state.today);
                if (c?.status === 'problem') probs.push({ cl, it, c });
                else if (!c && s.frequency === 'daily' && dm != null && nowMins > dm) late++;
              }
              if (late) overdue.push({ cl, s, late, dm });
            }
          }
          const pct = tot.due ? Math.round((tot.done / tot.due) * 100) : 0;
          return (
            <section key={ce.id} className="ck-card">
              <header>
                <h3>{ce.name}</h3>
                <span className={`ck-pill ${tot.prob ? 'bad' : tot.over ? 'warn' : 'ok'}`}>{tot.prob ? 'Needs attention' : tot.over ? 'Behind' : 'On track'}</span>
              </header>
              <div className="ck-stats">
                <div className="ck-stat ok"><b>{pct}%</b><span>done so far</span></div>
                <div className="ck-stat warn"><b>{tot.over}</b><span>overdue</span></div>
                <div className="ck-stat bad"><b>{tot.prob}</b><span>problems</span></div>
              </div>
              {probs.length > 0 && (
                <>
                  <h4 className="ck-sub">Problems</h4>
                  <ul className="ck-list">
                    {probs.map((p) => (
                      <li key={p.c.id}>
                        <button className="lnk" onClick={() => { actions.setCentre(ce.id); openChecklist(p.cl.id); }}>
                          <b>{p.it.label}</b>
                          <small>{p.cl.title} · {p.c.by}, {fmtTime(p.c.at)}</small>
                          {p.c.note && <small>{p.c.note}</small>}
                        </button>
                        <span className="ck-pill bad">Problem</span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {overdue.length > 0 && (
                <>
                  <h4 className="ck-sub">Overdue</h4>
                  <ul className="ck-list">
                    {overdue.map((o) => (
                      <li key={o.s.id}>
                        <button className="lnk" onClick={() => { actions.setCentre(ce.id); openChecklist(o.cl.id); }}>
                          <b>{o.cl.title} · {o.s.title}</b>
                          <small>{o.late} item{o.late > 1 ? 's' : ''} not done, was due by {fmtMins(o.dm)}</small>
                        </button>
                        <span className="ck-pill warn">{o.late} left</span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              <h4 className="ck-sub">All checklists</h4>
              <ul className="ck-list">
                {lists.map((cl) => {
                  const st = checklistStats(cl, map, state.today, nowMins);
                  const [label, cls] = statusLabel(st);
                  return (
                    <li key={cl.id}>
                      <button className="lnk" onClick={() => { actions.setCentre(ce.id); openChecklist(cl.id); }}>
                        <b>{cl.title}</b>
                        <small>{st.done} of {st.due}</small>
                      </button>
                      <span className={`ck-pill ${cls}`}>{label}</span>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </div>
    </>
  );
}
