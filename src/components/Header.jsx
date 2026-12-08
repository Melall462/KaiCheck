import { ROLES } from '../data';
import { useStore } from '../store';

export default function Header({ menuOpen, toggleMenu }) {
  const { state, actions } = useStore();
  const centres = state.profile.centres;
  return (
    <div className="top">
      <div className="top-in">
        <button className="ck-menu btn small" onClick={toggleMenu} aria-expanded={menuOpen} aria-label={menuOpen ? 'Hide menu' : 'Show menu'}>
          {menuOpen ? '✕' : '☰'}
        </button>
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
    </div>
  );
}
