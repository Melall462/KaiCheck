import { mondayOf, monthStart } from './data';

export const getDish = (dishes, id) => dishes.find((d) => d.id === id);
export const getChild = (children, id) => children.find((c) => c.id === id);

/**
 * Children whose allergies overlap a dish's allergens.
 * A dish that has not been checked returns no clashes; callers must show it as "unchecked", never "safe".
 */
export function dishClashes(dish, children) {
  if (!dish || !dish.checked) return [];
  const out = [];
  for (const child of children) {
    const hit = child.allergies.filter((al) => dish.allergens.includes(al.a));
    if (hit.length) out.push({ child, hit, sev: hit.some((h) => h.sev === 'ana') ? 'ana' : 'int' });
  }
  return out.sort((a, b) => (a.sev === 'ana' ? 0 : 1) - (b.sev === 'ana' ? 0 : 1));
}

/** Allergy status of one logged entry. `open` are affected children not yet marked as given a safe option. */
export function entryStatus(entry, state) {
  const dish = getDish(state.dishes, entry.dishId);
  const clashes = dishClashes(dish, state.children);
  const open = clashes.filter((x) => !entry.confirmed.includes(x.child.id));
  return {
    dish,
    clashes,
    open,
    openSevere: open.filter((x) => x.sev === 'ana').length,
    unchecked: Boolean(dish && !dish.checked),
  };
}

export function daySummary(state, date) {
  const entries = state.logs.filter((l) => l.date === date);
  const affected = new Set();
  let open = 0;
  let openSevere = 0;
  let unchecked = 0;
  for (const e of entries) {
    const s = entryStatus(e, state);
    s.clashes.forEach((x) => affected.add(x.child.id));
    open += s.open.length;
    openSevere += s.openSevere;
    if (s.unchecked) unchecked++;
  }
  return { count: entries.length, affected: affected.size, open, openSevere, unchecked, todo: open + unchecked };
}

export const dishUsage = (logs, dishId) => logs.filter((l) => l.dishId === dishId).length;

export const can = {
  dishes: (role) => role !== 'teacher',
  kids: (role) => role === 'manager' || role === 'owner',
  signoff: (role) => role === 'manager' || role === 'owner',
  editChecklists: (role) => role === 'owner',
};

/* ---------- checklists ---------- */

export const FREQ_LABEL = { daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly', as_needed: 'As needed' };

/** The date a tick belongs to: today for daily, the Monday for weekly, the 1st for monthly. */
export const periodFor = (freq, today) => (freq === 'weekly' ? mondayOf(today) : freq === 'monthly' ? monthStart(today) : today);

/** "HH:MM:SS" from the database to minutes after midnight. */
export const dueMins = (t) => (t ? Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5)) : null);
export const fmtMins = (m) => {
  const h = Math.floor(m / 60);
  const mm = m % 60;
  return `${((h + 11) % 12) + 1}${mm ? `:${String(mm).padStart(2, '0')}` : ''} ${h < 12 ? 'am' : 'pm'}`;
};

/** Newest completion for each item and period. A problem followed by a tick shows as done. */
export function latestMap(completions) {
  const m = new Map();
  for (const c of completions) {
    const k = `${c.itemId}|${c.period}`;
    const p = m.get(k);
    if (!p || c.at > p.at) m.set(k, c);
  }
  return m;
}

export const doneFor = (map, section, item, today) => map.get(`${item.id}|${periodFor(section.frequency, today)}`) ?? null;

export function checklistStats(cl, map, today, nowMins) {
  let due = 0;
  let done = 0;
  let prob = 0;
  let over = 0;
  for (const s of cl.sections) {
    if (s.frequency === 'as_needed') continue;
    const dm = dueMins(s.dueTime);
    for (const it of s.items) {
      due++;
      const c = doneFor(map, s, it, today);
      if (c?.status === 'ok') done++;
      else if (c?.status === 'problem') prob++;
      else if (s.frequency === 'daily' && dm != null && nowMins > dm) over++;
    }
  }
  return { due, done, prob, over };
}

export function statusLabel(st) {
  if (st.prob) return ['Problem', 'bad'];
  if (st.due && st.done === st.due) return ['Done', 'ok'];
  if (st.over) return ['Overdue', 'warn'];
  if (st.done === 0) return ['Not started', 'mute'];
  return ['In progress', ''];
}

/** Which sidebar group a section belongs to. "Whenever required" items sit with the daily checks. */
export const groupOf = (section) => (section.frequency === 'as_needed' ? 'daily' : section.frequency);

/** The checklist with only the sections for one group, or null if it has none. */
export function forGroup(cl, group) {
  const sections = cl.sections.filter((s) => groupOf(s) === group);
  return sections.length ? { ...cl, sections } : null;
}

export const GROUPS = [
  ['daily', 'Daily'],
  ['weekly', 'Weekly'],
  ['monthly', 'Monthly'],
];

/** Menu and overview label: drops a leading "Daily", "Weekly" or "Monthly", since the group already says it. */
export const shortTitle = (t) => {
  const r = t.replace(/^(daily|weekly|monthly)\s+/i, '');
  return r.charAt(0).toUpperCase() + r.slice(1);
};
