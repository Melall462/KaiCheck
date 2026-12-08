import { useState } from 'react';
import Board from './components/Board.jsx';
import Children from './components/Children.jsx';
import ChecklistView from './components/ChecklistView.jsx';
import Dashboard from './components/Dashboard.jsx';
import Dishes from './components/Dishes.jsx';
import Header from './components/Header.jsx';
import History from './components/History.jsx';
import Log from './components/Log.jsx';
import ModalHost from './components/Modals.jsx';
import Records from './components/Records.jsx';
import Sidebar from './components/Sidebar.jsx';
import Today from './components/Today.jsx';
import { Loading, SetupNeeded, ErrorScreen, SignIn, Onboarding } from './components/Auth.jsx';
import { useStore } from './store.jsx';

export default function App() {
  const { state } = useStore();
  if (state.phase === 'unconfigured') return <SetupNeeded />;
  if (state.phase === 'loading') return <Loading />;
  if (state.phase === 'error') return <ErrorScreen message={state.error} />;
  if (state.phase === 'signedout') return <SignIn />;
  if (state.phase === 'onboarding') return <Onboarding />;
  return <Ready />;
}

const wide = () => typeof window !== 'undefined' && window.innerWidth >= 900;

function Ready() {
  const { state, actions, toast } = useStore();
  const [view, setViewRaw] = useState('today');
  const [date, setDate] = useState(state.today);
  const [modal, setModal] = useState(null);
  const [clId, setClId] = useState(null);
  const [group, setGroup] = useState(null);
  const [newCentre, setNewCentre] = useState('');
  const [adding, setAdding] = useState(false);
  const [menu, setMenu] = useState(() => {
    try {
      const saved = localStorage.getItem('kaicheck-menu');
      return saved ? saved === 'open' : wide();
    } catch {
      return wide();
    }
  });
  const setMenuSaved = (v) => {
    setMenu(v);
    try {
      localStorage.setItem('kaicheck-menu', v ? 'open' : 'closed');
    } catch {
      /* storage can be unavailable */
    }
  };

  /** Go to a screen. On a narrow screen the menu closes so the page is visible. */
  const go = (v, opts = {}) => {
    if (v === 'cl') {
      setClId(opts.clId);
      setGroup(opts.group ?? null);
    }
    setViewRaw(v);
    setModal(null);
    window.scrollTo(0, 0);
    if (!wide()) setMenu(false);
  };
  const openDay = (d) => {
    setDate(d);
    go('log');
  };
  const c = state.centre;
  const manager = state.role === 'manager' || state.role === 'owner';

  return (
    <>
      <Header menuOpen={menu} toggleMenu={() => setMenuSaved(!menu)} />
      <div className="ck-shell">
        <Sidebar view={view} clId={clId} group={group} go={go} open={menu} close={() => setMenuSaved(false)} />
        <div className="ck-body">
          <main>
            {view === 'today' && <Today go={go} />}
            {view === 'cl' && <ChecklistView key={`${clId}-${group}`} id={clId} group={group} onBack={() => go('today')} />}
            {view === 'dash' && <Dashboard openChecklist={(id) => go('cl', { clId: id, group: null })} />}
            {view === 'rec' && <Records />}
            {view === 'log' && <Log date={date} setDate={setDate} openModal={setModal} />}
            {view === 'history' && <History openDay={openDay} />}
            {view === 'children' && <Children openModal={setModal} />}
            {view === 'dishes' && <Dishes openModal={setModal} />}
            {view === 'board' && <Board />}
          </main>
          <div className="foot">
            {manager && (
              <div className="admin">
                <span>
                  Staff join code for {c.name}: <code>{c.joinCode}</code>
                </span>
                <button className="btn small" onClick={() => actions.rotateJoinCode(c.id)}>New code</button>
                {state.role === 'owner' && (
                  <>
                    <span>
                      Owner code: <code>{c.ownerCode}</code>
                    </span>
                    <button className="btn small" onClick={() => actions.rotateOwnerCode(c.orgId)}>New code</button>
                  </>
                )}
                {state.children.length === 0 && state.dishes.length === 0 && (
                  <button className="btn small" onClick={actions.loadSample}>Add sample children and dishes</button>
                )}
                {state.role === 'owner' &&
                  (adding ? (
                    <form
                      className="row"
                      onSubmit={async (e) => {
                        e.preventDefault();
                        try {
                          await actions.addCentre(newCentre.trim());
                          setNewCentre('');
                          setAdding(false);
                        } catch (ex) {
                          toast(ex.message || 'Could not add the centre.');
                        }
                      }}
                    >
                      <input aria-label="New centre name" placeholder="Centre name" value={newCentre} onChange={(e) => setNewCentre(e.target.value)} />
                      <button className="btn small primary" disabled={!newCentre.trim()}>Add centre</button>
                    </form>
                  ) : (
                    <button className="btn small" onClick={() => setAdding(true)}>Add another centre</button>
                  ))}
              </div>
            )}
            Signed in to {c.name}. Children are listed by first name and last initial only.
          </div>
        </div>
      </div>
      <ModalHost modal={modal} setModal={setModal} />
    </>
  );
}
