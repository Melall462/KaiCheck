import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import * as realApi from './api.js';
import { dateKey, fmtTime, mondayOf } from './data';
import { dishClashes, getDish, latestMap, periodFor } from './logic';

/*
 * App state lives here. Components read it with useStore() and change it only through `actions`.
 * Changes show on screen straight away, then are saved to Supabase through ./api.js.
 * If a save fails the data is reloaded from the database, so the screen never keeps a change that was not saved.
 *
 * `centres` are all the centres this person can reach. Owners reach every centre in their organisation.
 * Food data (children, dishes, logs) is for the selected centre only. Checklists and ticks are loaded for every centre
 * so the owner dashboard can show them side by side.
 */

const blank = {
  phase: 'loading',
  error: '',
  profile: null,
  centreId: null,
  children: [],
  dishes: [],
  logs: [],
  checklists: [],
  completions: [],
  signoffs: [],
  now: new Date(),
};

const mapSections = (cl, fn) => ({ ...cl, sections: cl.sections.map(fn) });

function reducer(state, a) {
  switch (a.type) {
    case 'PHASE':
      return { ...state, phase: a.phase, error: a.error ?? '' };
    case 'SIGNED_OUT':
      return { ...blank, phase: 'signedout' };
    case 'ONBOARDING':
      return { ...blank, phase: 'onboarding' };
    case 'READY':
      return { ...state, phase: 'ready', error: '', profile: a.profile, centreId: a.centreId, ...a.data, ...a.checks };
    case 'SET_DATA':
      return { ...state, ...a.data };
    case 'SET_CENTRE':
      return { ...state, centreId: a.id, children: [], dishes: [], logs: [] };
    case 'TICK':
      return { ...state, now: a.now };
    case 'SET_CODE':
      return {
        ...state,
        profile: {
          ...state.profile,
          centres: state.profile.centres.map((c) => (a.field === 'joinCode' ? (c.id === a.id ? { ...c, joinCode: a.code } : c) : c.orgId === a.id ? { ...c, ownerCode: a.code } : c)),
        },
      };
    case 'SAVE_CHILD': {
      const exists = state.children.some((c) => c.id === a.id);
      const children = exists
        ? state.children.map((c) => (c.id === a.id ? { ...c, ...a.rec } : c))
        : [...state.children, { id: a.id, ...a.rec }];
      return { ...state, children };
    }
    case 'SAVE_DISH': {
      const exists = state.dishes.some((d) => d.id === a.id);
      const dishes = exists
        ? state.dishes.map((d) => (d.id === a.id ? { ...d, ...a.rec } : d))
        : [...state.dishes, { id: a.id, ...a.rec }];
      return { ...state, dishes };
    }
    case 'LOG_FOOD':
      return { ...state, logs: [...state.logs, a.entry] };
    case 'REMOVE_LOG':
      return { ...state, logs: state.logs.filter((l) => l.id !== a.id) };
    case 'TOGGLE_CONFIRM':
      return {
        ...state,
        logs: state.logs.map((l) =>
          l.id !== a.id
            ? l
            : { ...l, confirmed: l.confirmed.includes(a.childId) ? l.confirmed.filter((c) => c !== a.childId) : [...l.confirmed, a.childId] },
        ),
      };
    case 'ADD_COMPLETION':
      return { ...state, completions: [...state.completions, a.row] };
    case 'REMOVE_COMPLETION':
      return { ...state, completions: state.completions.filter((c) => c.id !== a.id) };
    case 'ADD_SIGNOFF':
      return { ...state, signoffs: [...state.signoffs, a.row] };
    case 'ITEM_ADD':
      return {
        ...state,
        checklists: state.checklists.map((cl) =>
          cl.id !== a.checklistId ? cl : mapSections(cl, (s) => (s.id === a.sectionId ? { ...s, items: [...s.items, a.item] } : s)),
        ),
      };
    case 'ITEM_EDIT':
      return {
        ...state,
        checklists: state.checklists.map((cl) =>
          mapSections(cl, (s) => ({ ...s, items: s.items.map((i) => (i.id === a.id ? { ...i, label: a.label, detail: a.detail } : i)) })),
        ),
      };
    case 'ITEM_REMOVE':
      return { ...state, checklists: state.checklists.map((cl) => mapSections(cl, (s) => ({ ...s, items: s.items.filter((i) => i.id !== a.id) }))) };
    case 'SECTION_TIME':
      return { ...state, checklists: state.checklists.map((cl) => mapSections(cl, (s) => (s.id === a.id ? { ...s, dueTime: a.time ? `${a.time}:00` : null } : s))) };
    default:
      return state;
  }
}

const Ctx = createContext(null);
const REMEMBER = 'kaicheck-centre';

/** `preset` lets tests start in a ready state without a database. */
export function StoreProvider({ api = realApi, preset, children }) {
  const [state, dispatch] = useReducer(reducer, undefined, () => (preset ? { ...blank, ...preset } : blank));
  const [toastMsg, setToastMsg] = useState('');
  const [toastOn, setToastOn] = useState(false);
  const timer = useRef();
  const userId = useRef(null);
  const centreRef = useRef(null);
  centreRef.current = state.centreId;

  const toast = useCallback((msg) => {
    setToastMsg(msg);
    setToastOn(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setToastOn(false), 3200);
  }, []);

  const today = dateKey(state.now);

  const reload = useCallback(async () => {
    try {
      const [data, checks] = await Promise.all([api.loadAll(centreRef.current), api.loadChecklists(dateKey())]);
      dispatch({ type: 'SET_DATA', data: { ...data, ...checks } });
    } catch (e) {
      console.error(e);
      toast('Could not refresh from the database.');
    }
  }, [api, toast]);

  /** Work out where this user is up to: signed out, needs a centre, or ready. */
  const bootstrap = useCallback(
    async (id) => {
      userId.current = id;
      if (!id) return dispatch({ type: 'SIGNED_OUT' });
      try {
        const profile = await api.loadProfile(id);
        if (!profile) return dispatch({ type: 'ONBOARDING' });
        let remembered = null;
        try {
          remembered = localStorage.getItem(REMEMBER);
        } catch {
          /* storage can be unavailable */
        }
        const centreId = profile.centres.some((c) => c.id === remembered) ? remembered : profile.centres[0].id;
        const [data, checks] = await Promise.all([api.loadAll(centreId), api.loadChecklists(dateKey())]);
        dispatch({ type: 'READY', profile, centreId, data, checks });
      } catch (e) {
        console.error(e);
        dispatch({ type: 'PHASE', phase: 'error', error: e.message || 'Something went wrong.' });
      }
    },
    [api],
  );

  useEffect(() => {
    if (preset) return undefined;
    if (!api.configured) {
      dispatch({ type: 'PHASE', phase: 'unconfigured' });
      return undefined;
    }
    let last;
    return api.onAuthChange((event, session) => {
      const id = session?.user?.id ?? null;
      if (event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') return;
      // Supabase re-announces the same user when the tab regains focus. Ignore that.
      if (id === last && event !== 'INITIAL_SESSION') return;
      last = id;
      // Do not call Supabase inside the auth callback itself.
      setTimeout(() => bootstrap(id), 0);
    });
  }, [api, bootstrap, preset]);

  // Clock for "overdue". Reload at midnight so a new day starts with empty ticks.
  useEffect(() => {
    if (preset) return undefined;
    const t = setInterval(() => {
      const now = new Date();
      dispatch({ type: 'TICK', now });
      if (dateKey(now) !== dateKey(state.now) && state.phase === 'ready') reload();
    }, 60000);
    return () => clearInterval(t);
  }, [preset, state.now, state.phase, reload]);

  // Pick up changes made on other devices.
  useEffect(() => {
    if (preset || state.phase !== 'ready') return undefined;
    let t;
    const off = api.subscribe(() => {
      clearTimeout(t);
      t = setTimeout(reload, 400);
    });
    return () => {
      clearTimeout(t);
      off();
    };
  }, [api, preset, state.phase, reload]);

  const map = useMemo(() => latestMap(state.completions), [state.completions]);

  const value = useMemo(() => {
    const profile = state.profile;
    const centre = profile?.centres.find((c) => c.id === state.centreId) ?? null;
    const guard = async (fn, msg) => {
      try {
        await fn();
      } catch (e) {
        console.error(e);
        toast(`${msg} ${e.message || ''}`.trim());
        reload();
      }
    };
    const toastForLog = (dish) => {
      const n = dishClashes(dish, state.children).length;
      if (dish && !dish.checked) toast('Logged. Allergens for this dish have not been checked.');
      else if (n) toast(`Logged. ${n} ${n === 1 ? 'child needs' : 'children need'} a safe option.`);
      else toast('Logged. No allergy clashes.');
    };
    const newEntry = (id, date, slot, dishId) => ({ id, date, slot, dishId, by: profile.name, at: fmtTime(new Date().toISOString()), confirmed: [] });
    const centreId = state.centreId;

    return {
      state: { ...state, role: centre?.role ?? 'teacher', centre, today },
      map,
      toast,
      actions: {
        setCentre: async (id) => {
          if (id === state.centreId) return;
          try {
            localStorage.setItem(REMEMBER, id);
          } catch {
            /* storage can be unavailable */
          }
          centreRef.current = id;
          dispatch({ type: 'SET_CENTRE', id });
          try {
            dispatch({ type: 'SET_DATA', data: await api.loadAll(id) });
          } catch (e) {
            console.error(e);
            toast('Could not load that centre.');
          }
        },
        logFood: (date, slot, dishId) => {
          const id = api.uid();
          dispatch({ type: 'LOG_FOOD', entry: newEntry(id, date, slot, dishId) });
          toastForLog(getDish(state.dishes, dishId));
          guard(() => api.insertLog(id, centreId, date, slot, dishId), 'Could not save that entry.');
        },
        removeLog: (id) => {
          dispatch({ type: 'REMOVE_LOG', id });
          guard(() => api.deleteLog(id), 'Could not remove that entry.');
        },
        toggleConfirm: (id, childId) => {
          const on = state.logs.find((l) => l.id === id)?.confirmed.includes(childId);
          dispatch({ type: 'TOGGLE_CONFIRM', id, childId });
          guard(() => (on ? api.removeConfirmation(id, childId) : api.addConfirmation(id, childId)), 'Could not save that tick.');
        },
        saveChild: (id, rec) => {
          const childId = id ?? api.uid();
          dispatch({ type: 'SAVE_CHILD', id: childId, rec });
          toast('Saved. Allergy checks updated.');
          guard(() => api.upsertChild(childId, centreId, rec), 'Could not save the child.');
        },
        /** `thenLog` ({date, slot}) logs the dish straight away, used when adding a new dish from the log. */
        saveDish: (id, rec, thenLog) => {
          const dishId = id ?? api.uid();
          const logId = thenLog ? api.uid() : null;
          dispatch({ type: 'SAVE_DISH', id: dishId, rec });
          if (thenLog) {
            dispatch({ type: 'LOG_FOOD', entry: newEntry(logId, thenLog.date, thenLog.slot, dishId) });
            toastForLog({ ...rec, id: dishId });
          } else toast('Dish saved.');
          guard(async () => {
            await api.upsertDish(dishId, centreId, rec);
            if (thenLog) await api.insertLog(logId, centreId, thenLog.date, thenLog.slot, dishId);
          }, 'Could not save the dish.');
        },
        loadSample: () =>
          guard(async () => {
            await api.loadSample(centreId);
            await reload();
            toast('Sample children and dishes added.');
          }, 'Could not add sample data.'),

        /* ----- checklists ----- */

        /** Tick, undo a tick, or mark a reported problem as fixed. Returns nothing; errors reload from the database. */
        tick: (cl, section, item) => {
          const period = periodFor(section.frequency, today);
          const cur = map.get(`${item.id}|${period}`);
          if (cur?.status === 'ok') {
            dispatch({ type: 'REMOVE_COMPLETION', id: cur.id });
            guard(() => api.deleteCompletion(cur.id), 'Could not undo that tick.');
            return;
          }
          const id = api.uid();
          const row = { id, centreId: cl.centreId, itemId: item.id, period, status: 'ok', note: cur ? 'Fixed.' : '', photoPath: null, by: profile.name, at: new Date().toISOString() };
          dispatch({ type: 'ADD_COMPLETION', row });
          guard(() => api.insertCompletion(id, cl.centreId, item.id, period, 'ok', row.note, null), 'Could not save that tick.');
        },
        /** Save with a note and optional photo, as done or as a problem. Resolves when saved so the panel can close. */
        record: async (cl, section, item, status, note, file) => {
          const period = periodFor(section.frequency, today);
          try {
            const photoPath = file ? await api.uploadPhoto(cl.centreId, file) : null;
            const id = api.uid();
            await api.insertCompletion(id, cl.centreId, item.id, period, status, note, photoPath);
            dispatch({ type: 'ADD_COMPLETION', row: { id, centreId: cl.centreId, itemId: item.id, period, status, note, photoPath, by: profile.name, at: new Date().toISOString() } });
            toast(status === 'problem' ? 'Problem reported.' : 'Saved.');
            return true;
          } catch (e) {
            console.error(e);
            toast(`Could not save. ${e.message || ''}`.trim());
            return false;
          }
        },
        signOff: (cl) => {
          const id = api.uid();
          const weekStart = mondayOf(today);
          dispatch({ type: 'ADD_SIGNOFF', row: { id, centreId: cl.centreId, checklistId: cl.id, weekStart, by: profile.name, at: new Date().toISOString() } });
          toast('Signed off for this week.');
          guard(() => api.insertSignoff(id, cl.centreId, cl.id, weekStart), 'Could not save the sign-off.');
        },
        photoUrl: api.photoUrl,
        /** Ticks for a whole date range, for the monthly record. */
        loadRange: (cId, from, to) => api.loadRange(cId, from, to),

        addItem: (cl, section, label, detail = '') => {
          const item = { id: api.uid(), label, detail };
          dispatch({ type: 'ITEM_ADD', checklistId: cl.id, sectionId: section.id, item });
          guard(() => api.insertItem(item.id, cl.centreId, cl.id, section.id, label, detail, section.items.length + 1), 'Could not add the item.');
        },
        editItem: (id, label, detail) => {
          dispatch({ type: 'ITEM_EDIT', id, label, detail });
          guard(() => api.updateItem(id, label, detail), 'Could not save the change.');
        },
        removeItem: (id) => {
          dispatch({ type: 'ITEM_REMOVE', id });
          toast('Removed from the checklist. Past records keep it.');
          guard(() => api.archiveItem(id), 'Could not remove the item.');
        },
        setSectionTime: (id, time) => {
          dispatch({ type: 'SECTION_TIME', id, time });
          guard(() => api.updateSectionTime(id, time), 'Could not save the time.');
        },

        /* ----- people and centres ----- */

        rotateJoinCode: (id) =>
          guard(async () => {
            dispatch({ type: 'SET_CODE', field: 'joinCode', id, code: await api.rotateJoinCode(id) });
            toast('New staff code created. The old one no longer works.');
          }, 'Could not change the code.'),
        rotateOwnerCode: (orgId) =>
          guard(async () => {
            dispatch({ type: 'SET_CODE', field: 'ownerCode', id: orgId, code: await api.rotateOwnerCode(orgId) });
            toast('New owner code created. The old one no longer works.');
          }, 'Could not change the code.'),
        addCentre: async (name) => {
          await api.addCentre(centre.orgId, name);
          await bootstrap(userId.current);
          toast('Centre added with all its checklists.');
        },
        retry: () => {
          dispatch({ type: 'PHASE', phase: 'loading' });
          bootstrap(userId.current);
        },
        auth: {
          signIn: api.signIn,
          signUp: api.signUp,
          signOut: api.signOut,
          createOrganisation: async (orgName, centreName, displayName) => {
            await api.createOrganisation(orgName, centreName, displayName);
            await bootstrap(userId.current);
          },
          joinCentre: async (code, displayName) => {
            await api.joinCentre(code, displayName);
            await bootstrap(userId.current);
          },
          joinOrganisation: async (code, displayName) => {
            await api.joinOrganisation(code, displayName);
            await bootstrap(userId.current);
          },
        },
      },
    };
  }, [state, api, toast, reload, bootstrap, map, today]);

  return (
    <Ctx.Provider value={value}>
      {children}
      <div id="toast" className={toastOn ? 'show' : ''} role="status" aria-live="polite">
        {toastMsg}
      </div>
    </Ctx.Provider>
  );
}

export const useStore = () => useContext(Ctx);
