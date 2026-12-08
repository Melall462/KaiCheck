import { TODAY_KEY, addDays, fmtTime, mondayOf, monthStart, seed } from './data';
import { supabase, configured } from './supabase';

/*
 * Every call to Supabase lives here. The store and components never import the client.
 * Row shapes from the database are converted to the shapes the UI already uses.
 */

const ok = ({ data, error }) => {
  if (error) throw error;
  return data;
};

/* ---------- row -> app shape ---------- */

export const toChild = (r) => ({ id: r.id, name: r.name, room: r.room, note: r.note, allergies: r.allergies ?? [] });
export const toDish = (r) => ({ id: r.id, name: r.name, allergens: r.allergens ?? [], checked: r.checked, alt: r.alt });
export const toLog = (r) => ({
  id: r.id,
  date: r.log_date,
  slot: r.slot,
  dishId: r.dish_id,
  by: r.profiles?.full_name ?? 'Unknown',
  at: fmtTime(r.logged_at),
  confirmed: (r.food_log_confirmations ?? []).map((c) => c.child_id),
});

const uid = () => crypto.randomUUID();

/* ---------- auth ---------- */

export async function signUp(email, password) {
  const { data, error } = await supabase.auth.signUp({ email, password });
  if (error) throw error;
  return { needsConfirmation: !data.session };
}

export async function signIn(email, password) {
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw error;
}

export const signOut = () => supabase.auth.signOut();

export function onAuthChange(cb) {
  const { data } = supabase.auth.onAuthStateChange((event, session) => cb(event, session));
  return () => data.subscription.unsubscribe();
}

/* ---------- profile and onboarding ---------- */

/** Who this person is and every centre they can reach: ones they work at, plus all centres of organisations they own. */
export async function loadProfile(userId) {
  const p = ok(await supabase.from('profiles').select('id, full_name').eq('id', userId).maybeSingle());
  if (!p) return null;
  const [mem, own] = await Promise.all([
    supabase.from('memberships').select('role, centres(id, name, join_code, organisation_id)').eq('user_id', userId),
    supabase
      .from('organisation_owners')
      .select('organisations(id, name, owner_code, centres(id, name, join_code, organisation_id))')
      .eq('user_id', userId),
  ]);
  const centres = new Map();
  for (const m of ok(mem)) {
    const c = m.centres;
    if (c) centres.set(c.id, { id: c.id, name: c.name, orgId: c.organisation_id, joinCode: c.join_code, role: m.role, ownerCode: '', orgName: '' });
  }
  for (const o of ok(own)) {
    const org = o.organisations;
    for (const c of org?.centres ?? []) {
      centres.set(c.id, { id: c.id, name: c.name, orgId: org.id, joinCode: c.join_code, role: 'owner', ownerCode: org.owner_code, orgName: org.name });
    }
  }
  const list = [...centres.values()].sort((x, y) => x.name.localeCompare(y.name));
  if (!list.length) return null;
  return { id: p.id, name: p.full_name, centres: list };
}

export async function createOrganisation(orgName, centreName, displayName) {
  ok(await supabase.rpc('create_organisation', { org_name: orgName, centre_name: centreName, display_name: displayName }));
}
export async function joinCentre(code, displayName) {
  ok(await supabase.rpc('join_centre', { code, display_name: displayName }));
}
export async function joinOrganisation(code, displayName) {
  ok(await supabase.rpc('join_organisation', { code, display_name: displayName }));
}
export const addCentre = async (orgId, name) => ok(await supabase.rpc('add_centre', { org: orgId, centre_name: name }));
export const rotateJoinCode = async (centreId) => ok(await supabase.rpc('rotate_join_code', { centre: centreId }));
export const rotateOwnerCode = async (orgId) => ok(await supabase.rpc('rotate_owner_code', { org: orgId }));

/* ---------- reads ---------- */

/** Food data for one centre. */
export async function loadAll(centreId) {
  const since = addDays(TODAY_KEY, -60);
  const [kids, dishes, logs] = await Promise.all([
    supabase.from('children').select('id, name, room, note, allergies').eq('centre_id', centreId).order('name'),
    supabase.from('dishes').select('id, name, allergens, checked, alt').eq('centre_id', centreId).order('name'),
    supabase
      .from('food_log')
      .select('id, log_date, slot, dish_id, logged_at, profiles(full_name), food_log_confirmations(child_id)')
      .eq('centre_id', centreId)
      .gte('log_date', since)
      .order('logged_at'),
  ]);
  return { children: ok(kids).map(toChild), dishes: ok(dishes).map(toDish), logs: ok(logs).map(toLog) };
}

const toCompletion = (r) => ({
  id: r.id,
  centreId: r.centre_id,
  itemId: r.item_id,
  period: r.period_date,
  status: r.status,
  note: r.note,
  photoPath: r.photo_path,
  by: r.profiles?.full_name ?? 'Unknown',
  at: r.done_at,
});

/** Checklists for every centre this person can see, with this period's ticks. */
export async function loadChecklists(today) {
  const week = mondayOf(today);
  const month = monthStart(today);
  const [cl, comp, sign] = await Promise.all([
    supabase
      .from('checklists')
      .select(
        'id, centre_id, slug, title, description, requires_signoff, sort_order, checklist_sections(id, title, frequency, due_time, sort_order, archived, checklist_items(id, label, detail, sort_order, archived))',
      )
      .eq('archived', false)
      .order('sort_order'),
    supabase
      .from('checklist_completions')
      .select('id, centre_id, item_id, period_date, status, note, photo_path, done_at, profiles(full_name)')
      .or(`period_date.eq.${today},period_date.eq.${week},period_date.eq.${month}`)
      .order('done_at')
      .limit(1000),
    supabase.from('checklist_signoffs').select('id, centre_id, checklist_id, week_start, signed_at, profiles(full_name)').eq('week_start', week),
  ]);
  const bySort = (x, y) => x.sort_order - y.sort_order;
  const checklists = ok(cl).map((c) => ({
    id: c.id,
    centreId: c.centre_id,
    slug: c.slug,
    title: c.title,
    description: c.description,
    requiresSignoff: c.requires_signoff,
    sections: [...c.checklist_sections]
      .filter((s) => !s.archived)
      .sort(bySort)
      .map((s) => ({
        id: s.id,
        title: s.title,
        frequency: s.frequency,
        dueTime: s.due_time,
        items: [...s.checklist_items]
          .filter((i) => !i.archived)
          .sort(bySort)
          .map((i) => ({ id: i.id, label: i.label, detail: i.detail })),
      })),
  }));
  const signoffs = ok(sign).map((r) => ({ id: r.id, centreId: r.centre_id, checklistId: r.checklist_id, weekStart: r.week_start, by: r.profiles?.full_name ?? 'Unknown', at: r.signed_at }));
  return { checklists, completions: ok(comp).map(toCompletion), signoffs };
}

/** Every tick in a date range for one centre, paged because the database returns at most 1000 rows at a time. */
export async function loadRange(centreId, from, to) {
  const out = [];
  for (let start = 0; ; start += 1000) {
    const rows = ok(
      await supabase
        .from('checklist_completions')
        .select('item_id, period_date, status, done_at')
        .eq('centre_id', centreId)
        .gte('period_date', from)
        .lte('period_date', to)
        .order('done_at')
        .range(start, start + 999),
    );
    out.push(...rows);
    if (rows.length < 1000) break;
  }
  return out.map((r) => ({ itemId: r.item_id, period: r.period_date, status: r.status, at: r.done_at }));
}

/* ---------- photos ---------- */

async function shrink(file) {
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 1280 / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', 0.8));
    return blob || file;
  } catch {
    return file;
  }
}

export async function uploadPhoto(centreId, file) {
  const blob = await shrink(file);
  const path = `${centreId}/${uid()}.jpg`;
  const { error } = await supabase.storage.from('evidence').upload(path, blob, { contentType: 'image/jpeg' });
  if (error) throw error;
  return path;
}

export async function photoUrl(path) {
  const { data, error } = await supabase.storage.from('evidence').createSignedUrl(path, 3600);
  if (error) throw error;
  return data.signedUrl;
}

/* ---------- writes ---------- */

export const upsertChild = async (id, centreId, rec) =>
  ok(await supabase.from('children').upsert({ id, centre_id: centreId, name: rec.name, room: rec.room, note: rec.note, allergies: rec.allergies }));

export const upsertDish = async (id, centreId, rec) =>
  ok(await supabase.from('dishes').upsert({ id, centre_id: centreId, name: rec.name, allergens: rec.allergens, checked: rec.checked, alt: rec.alt }));

export const insertLog = async (id, centreId, date, slot, dishId) =>
  ok(await supabase.from('food_log').insert({ id, centre_id: centreId, log_date: date, slot, dish_id: dishId }));

export const deleteLog = async (id) => ok(await supabase.from('food_log').delete().eq('id', id));

export const addConfirmation = async (logId, childId) =>
  ok(await supabase.from('food_log_confirmations').insert({ log_id: logId, child_id: childId }));

export const removeConfirmation = async (logId, childId) =>
  ok(await supabase.from('food_log_confirmations').delete().eq('log_id', logId).eq('child_id', childId));

export const insertCompletion = async (id, centreId, itemId, period, status, note, photoPath) =>
  ok(await supabase.from('checklist_completions').insert({ id, centre_id: centreId, item_id: itemId, period_date: period, status, note, photo_path: photoPath }));

export const deleteCompletion = async (id) => ok(await supabase.from('checklist_completions').delete().eq('id', id));

export const insertSignoff = async (id, centreId, checklistId, weekStart) =>
  ok(await supabase.from('checklist_signoffs').insert({ id, centre_id: centreId, checklist_id: checklistId, week_start: weekStart }));

/* Owners edit checklists. Items are archived, never deleted, so past records keep their wording. */
export const insertItem = async (id, centreId, checklistId, sectionId, label, detail, sort) =>
  ok(await supabase.from('checklist_items').insert({ id, centre_id: centreId, checklist_id: checklistId, section_id: sectionId, label, detail, sort_order: sort }));
export const updateItem = async (id, label, detail) => ok(await supabase.from('checklist_items').update({ label, detail }).eq('id', id));
export const archiveItem = async (id) => ok(await supabase.from('checklist_items').update({ archived: true }).eq('id', id));
export const updateSectionTime = async (id, time) => ok(await supabase.from('checklist_sections').update({ due_time: time || null }).eq('id', id));

/** Adds the demo children and dishes (no log entries) to an empty centre. Managers only, enforced by RLS. */
export async function loadSample(centreId) {
  ok(
    await supabase.from('dishes').insert(
      seed.dishes.map((d) => ({ id: uid(), centre_id: centreId, name: d.name, allergens: d.allergens, checked: d.checked, alt: d.alt })),
    ),
  );
  ok(
    await supabase.from('children').insert(
      seed.children.map((c) => ({ id: uid(), centre_id: centreId, name: c.name, room: c.room, note: c.note, allergies: c.allergies })),
    ),
  );
}

/* ---------- realtime ---------- */

/** Calls onChange when anyone logs, confirms or ticks. RLS limits what arrives. */
export function subscribe(onChange) {
  const channel = supabase
    .channel('kaicheck-live')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'food_log' }, onChange)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'food_log_confirmations' }, onChange)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'checklist_completions' }, onChange)
    .subscribe();
  return () => supabase.removeChannel(channel);
}

export { configured, uid };
