import { ROLES } from '../data';
import { useStore } from '../store';

const FOOD = [
  ['log', 'Food log'],
  ['history', 'History'],
  ['children', 'Children'],
  ['dishes', 'Dishes'],
  ['board', 'Allergy board'],
];
export const FOOD_VIEWS = FOOD.map((f) => f[0]);

export default function Header({ view, setView }) {
  const { state, actions } = useStore();
  const centres = state.profile.centres;
  const isOwner = centres.some((c) => c.role === 'owner');
  const canRecords = centres.some((c) => c.role === 'owner' || c.role === 'manager');
  const inFood = FOOD_VIEWS.includes(view);
  const top = [['today', 'Today']];
  top.push(['log', 'Meal log']);
  if (isOwner) top.push(['dash', 'Owner dashboard']);
  if (canRecords) top.push(['rec', 'Monthly record']);
  const current = (k) => (k === 'today' ? view === 'today' || view === 'cl' : k === 'log' ? inFood : view === k);
  return (
    <div className="top">
      <div className="top-in">
        <div className="brand">
          <svg width="34" height="34" viewBox="0 0 34 34" aria-hidden="true">
            <rect width="34" height="34" rx="10" fill="var(--accent)" />
            <path d="M9 22c0-7 5-11 15-11 0 8-4 13-11 13-1.5 0-3-.5-4-2z" fill="var(--accent-ink)" />
            <path d="M10 25c3-5 6-8 10-10" stroke="var(--accent)" strokeWidth="1.6" fill="none" strokeLinecap="round" />
          </svg>
          <div>
            <b>KaiCheck</b>
            {centres.length > 1 ? (
              <select aria-label="Centre" className="ck-centre" value={state.centreId} onChange={(e) => actions.setCentre(e.target.value)}>
                {centres.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            ) : (
              <span>{state.centre.name}</span>
            )}
          </div>
        </div>
        <div className="who">
          <span>
            <b>{state.profile.name}</b> · {ROLES[state.role]}
          </span>
          <button className="btn small" onClick={actions.auth.signOut}>Sign out</button>
        </div>
      </div>
      <nav aria-label="Sections">
        {top.map(([k, label]) => (
          <button key={k} onClick={() => setView(k)} aria-current={current(k) ? 'page' : undefined}>{label}</button>
        ))}
      </nav>
      {inFood && (
        <nav aria-label="Meal log sections" className="ck-subnav">
          {FOOD.map(([k, label]) => (
            <button key={k} onClick={() => setView(k)} aria-current={view === k ? 'page' : undefined}>{label}</button>
          ))}
        </nav>
      )}
    </div>
  );
}
