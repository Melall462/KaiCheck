import { daySummary, checklistStats, statusLabel, FREQ_LABEL } from '../logic';
import { useStore } from '../store';

const REGISTERS = ['Sunscreen register', 'Nappy change and toileting', 'Sleep chart', 'Infant / toddler bottle and meal chart'];

const freqs = (cl) => [...new Set(cl.sections.map((s) => FREQ_LABEL[s.frequency]))].join(' · ');

export default function Today({ openChecklist, openFood }) {
  const { state, map } = useStore();
  const nowMins = state.now.getHours() * 60 + state.now.getMinutes();
  const mine = state.checklists.filter((c) => c.centreId === state.centreId);
  const food = daySummary(state, state.today);
  return (
    <>
      <div className="page-h">
        <div>
          <h1>Today's checks</h1>
          <p>Open the form you need to fill in.</p>
        </div>
      </div>
      <div className="ck-grid">
        {mine.map((cl) => {
          const st = checklistStats(cl, map, state.today, nowMins);
          const [label, cls] = statusLabel(st);
          const pct = st.due ? Math.round((st.done / st.due) * 100) : 0;
          return (
            <button key={cl.id} className="ck-tile" onClick={() => openChecklist(cl.id)}>
              <h3>{cl.title}</h3>
              <div className="ck-bar" aria-hidden="true">
                <i style={{ width: `${pct}%` }} />
              </div>
              <div className="ck-meta">
                <span className="sub">
                  {st.done} of {st.due} · {freqs(cl)}
                </span>
                <span className={`ck-pill ${cls}`}>{label}</span>
              </div>
            </button>
          );
        })}
        <button className="ck-tile" onClick={openFood}>
          <h3>Meal log and allergies</h3>
          <div className="ck-meta">
            <span className="sub">{food.count} served today</span>
            <span className={`ck-pill ${food.todo ? 'warn' : food.count ? 'ok' : 'mute'}`}>{food.todo ? `${food.todo} to check` : food.count ? 'Done' : 'Not started'}</span>
          </div>
        </button>
      </div>
      {mine.length === 0 && <p className="sub">No checklists for this centre yet.</p>}
      <h2 className="ck-sec">Registers for each child</h2>
      <div className="ck-grid">
        {REGISTERS.map((r) => (
          <div key={r} className="ck-tile soon">
            <h3>{r}</h3>
            <div className="ck-meta">
              <span className="ck-pill mute">Coming soon</span>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}
