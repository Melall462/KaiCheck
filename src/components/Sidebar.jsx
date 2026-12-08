import { GROUPS, checklistStats, forGroup, shortTitle, statusLabel } from '../logic';
import { useStore } from '../store';

const FOOD = [
  ['log', 'Food log'],
  ['history', 'History'],
  ['children', 'Children'],
  ['dishes', 'Dishes'],
  ['board', 'Allergy board'],
];
export const FOOD_VIEWS = FOOD.map((f) => f[0]);

/** Left menu: overview, then checks grouped by how often they are done. Closes with the button in the top bar. */
export default function Sidebar({ view, clId, group, go, open, close }) {
  const { state, map } = useStore();
  const nowMins = state.now.getHours() * 60 + state.now.getMinutes();
  const centres = state.profile.centres;
  const isOwner = centres.some((c) => c.role === 'owner');
  const canRecords = centres.some((c) => c.role === 'owner' || c.role === 'manager');
  const mine = state.checklists.filter((c) => c.centreId === state.centreId);
  const here = (v) => (view === v ? 'page' : undefined);

  return (
    <>
      {open && <button className="ck-scrim" aria-label="Close menu" onClick={close} />}
      <aside className={`ck-side ${open ? 'open' : ''}`} aria-label="Menu" hidden={!open}>
        <button className={`ck-nav ${view === 'today' ? 'on' : ''}`} aria-current={here('today')} onClick={() => go('today')}>Overview</button>
        {GROUPS.map(([g, label]) => {
          const lists = mine.map((c) => forGroup(c, g)).filter(Boolean);
          if (!lists.length) return null;
          return (
            <div key={g} className="ck-group">
              <h2>{label}</h2>
              {lists.map((f) => {
                const st = checklistStats(f, map, state.today, nowMins);
                const [lab, cls] = statusLabel(st);
                const on = view === 'cl' && clId === f.id && group === g;
                return (
                  <button key={f.id} className={`ck-nav ${on ? 'on' : ''}`} aria-current={on ? 'page' : undefined} onClick={() => go('cl', { clId: f.id, group: g })}>
                    <span>{shortTitle(f.title)}</span>
                    <i className={`ck-dot ${cls}`} title={lab} aria-label={lab} />
                  </button>
                );
              })}
            </div>
          );
        })}
        <div className="ck-group">
          <h2>Meals and allergies</h2>
          {FOOD.map(([k, label]) => (
            <button key={k} className={`ck-nav ${view === k ? 'on' : ''}`} aria-current={here(k)} onClick={() => go(k)}>{label}</button>
          ))}
        </div>
        {(isOwner || canRecords) && (
          <div className="ck-group">
            <h2>Owners and managers</h2>
            {isOwner && <button className={`ck-nav ${view === 'dash' ? 'on' : ''}`} aria-current={here('dash')} onClick={() => go('dash')}>Owner dashboard</button>}
            {canRecords && <button className={`ck-nav ${view === 'rec' ? 'on' : ''}`} aria-current={here('rec')} onClick={() => go('rec')}>Monthly record</button>}
          </div>
        )}
      </aside>
    </>
  );
}
