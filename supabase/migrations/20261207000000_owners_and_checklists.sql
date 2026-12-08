-- KaiCheck migration 2: owners over several centres, and checklist modules.
--
-- Before: every person belonged to exactly one centre (profiles.centre_id).
-- After:  a family OWNS an organisation that has several centres. Staff belong to one or more
--         centres with a role. Owners see and manage every centre in their organisation.
-- Also adds the checklist tables, the evidence photo bucket and the seven starter checklists.

-- ---------------------------------------------------------------- types

create type public.staff_role as enum ('teacher', 'cook', 'manager');
create type public.check_frequency as enum ('daily', 'weekly', 'monthly', 'as_needed');
create type public.check_status as enum ('ok', 'problem');

-- ---------------------------------------------------------------- organisations, owners, memberships

create table public.organisations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 120),
  owner_code text not null unique
    default upper(substr(md5(random()::text || clock_timestamp()::text), 1, 12)),
  created_at timestamptz not null default now()
);

create table public.organisation_owners (
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (organisation_id, user_id)
);
create index organisation_owners_user_id_idx on public.organisation_owners (user_id);

alter table public.centres add column organisation_id uuid references public.organisations (id) on delete cascade;

-- Carry over anything created under migration 1: each existing centre gets its own organisation,
-- its managers become owners and everyone else becomes a staff member.
do $$
declare
  c record;
  oid uuid;
begin
  for c in select id, name from public.centres where organisation_id is null loop
    insert into public.organisations (name) values (c.name) returning id into oid;
    update public.centres set organisation_id = oid where id = c.id;
  end loop;
end $$;

alter table public.centres alter column organisation_id set not null;
create index centres_organisation_id_idx on public.centres (organisation_id);

create table public.memberships (
  user_id uuid not null references public.profiles (id) on delete cascade,
  centre_id uuid not null references public.centres (id) on delete cascade,
  role public.staff_role not null default 'teacher',
  created_at timestamptz not null default now(),
  primary key (user_id, centre_id)
);
create index memberships_centre_id_idx on public.memberships (centre_id);

insert into public.organisation_owners (organisation_id, user_id)
select c.organisation_id, p.id
from public.profiles p join public.centres c on c.id = p.centre_id
where p.role = 'manager';

insert into public.memberships (user_id, centre_id, role)
select id, centre_id, role::text::public.staff_role
from public.profiles
where role <> 'manager';

-- ---------------------------------------------------------------- remove migration 1 security

drop policy if exists "members read their centre" on public.centres;
drop policy if exists "managers update their centre" on public.centres;
drop policy if exists "members read colleagues" on public.profiles;
drop policy if exists "managers update colleagues" on public.profiles;
drop policy if exists "managers remove colleagues" on public.profiles;
drop policy if exists "members read children" on public.children;
drop policy if exists "managers add children" on public.children;
drop policy if exists "managers edit children" on public.children;
drop policy if exists "managers remove children" on public.children;
drop policy if exists "members read dishes" on public.dishes;
drop policy if exists "cooks add dishes" on public.dishes;
drop policy if exists "cooks edit dishes" on public.dishes;
drop policy if exists "cooks remove dishes" on public.dishes;
drop policy if exists "members read food log" on public.food_log;
drop policy if exists "members log food" on public.food_log;
drop policy if exists "members remove log entries" on public.food_log;
drop policy if exists "members read confirmations" on public.food_log_confirmations;
drop policy if exists "members confirm" on public.food_log_confirmations;
drop policy if exists "members unconfirm" on public.food_log_confirmations;

drop function if exists public.create_centre(text, text);
drop function if exists public.join_centre(text, text);
drop function if exists public.rotate_join_code();
drop function if exists private.my_centre_id();
drop function if exists private.my_role();

alter table public.profiles drop column centre_id;
alter table public.profiles drop column role;
drop type public.app_role;

-- ---------------------------------------------------------------- helpers (not exposed through the API)

-- Every centre I can see: ones I am staff at, plus every centre in an organisation I own.
create function private.my_centre_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select m.centre_id from public.memberships m where m.user_id = (select auth.uid())
  union
  select c.id
  from public.centres c
  join public.organisation_owners o on o.organisation_id = c.organisation_id
  where o.user_id = (select auth.uid())
$$;

-- 0 none, 1 teacher, 2 cook, 3 manager, 4 owner
create function private.role_rank(c uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(max(r), 0)::integer
  from (
    select case m.role when 'teacher' then 1 when 'cook' then 2 when 'manager' then 3 end as r
    from public.memberships m
    where m.user_id = (select auth.uid()) and m.centre_id = c
    union all
    select 4
    from public.centres ce
    join public.organisation_owners o on o.organisation_id = ce.organisation_id
    where ce.id = c and o.user_id = (select auth.uid())
  ) x
$$;

create function private.owns_org(o uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.organisation_owners
    where organisation_id = o and user_id = (select auth.uid())
  )
$$;

-- You can see your own profile and the profile of anyone who works at, or owns, a centre you can see.
create function private.can_see_profile(p uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p = (select auth.uid())
    or exists (
      select 1
      from public.centres c
      where c.id in (select private.my_centre_ids())
        and (
          exists (select 1 from public.memberships m where m.centre_id = c.id and m.user_id = p)
          or exists (select 1 from public.organisation_owners o where o.organisation_id = c.organisation_id and o.user_id = p)
        )
    )
$$;

revoke all on function private.my_centre_ids() from public;
revoke all on function private.role_rank(uuid) from public;
revoke all on function private.owns_org(uuid) from public;
revoke all on function private.can_see_profile(uuid) from public;
grant execute on function private.my_centre_ids() to authenticated;
grant execute on function private.role_rank(uuid) to authenticated;
grant execute on function private.owns_org(uuid) to authenticated;
grant execute on function private.can_see_profile(uuid) to authenticated;

-- ---------------------------------------------------------------- row-level security (rewritten)

alter table public.organisations enable row level security;
alter table public.organisation_owners enable row level security;
alter table public.memberships enable row level security;

create policy "see my organisations" on public.organisations
  for select to authenticated
  using (
    private.owns_org(id)
    or id in (select c.organisation_id from public.centres c where c.id in (select private.my_centre_ids()))
  );
create policy "owners edit organisation" on public.organisations
  for update to authenticated
  using (private.owns_org(id))
  with check (private.owns_org(id));

create policy "see owners" on public.organisation_owners
  for select to authenticated
  using (user_id = (select auth.uid()) or private.owns_org(organisation_id));
create policy "owners remove owners" on public.organisation_owners
  for delete to authenticated
  using (private.owns_org(organisation_id) and user_id <> (select auth.uid()));

create policy "see centres" on public.centres
  for select to authenticated
  using (id in (select private.my_centre_ids()));
create policy "owners edit centres" on public.centres
  for update to authenticated
  using (private.role_rank(id) >= 4)
  with check (private.role_rank(id) >= 4);

create policy "see profiles" on public.profiles
  for select to authenticated
  using (private.can_see_profile(id));
create policy "edit own profile" on public.profiles
  for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

create policy "see staff" on public.memberships
  for select to authenticated
  using (user_id = (select auth.uid()) or private.role_rank(centre_id) >= 1);
create policy "managers change roles" on public.memberships
  for update to authenticated
  using (private.role_rank(centre_id) >= 3)
  with check (private.role_rank(centre_id) >= 3);
create policy "managers remove staff" on public.memberships
  for delete to authenticated
  using (private.role_rank(centre_id) >= 3);

-- children: staff read, managers and owners change
create policy "staff read children" on public.children
  for select to authenticated using (centre_id in (select private.my_centre_ids()));
create policy "managers add children" on public.children
  for insert to authenticated with check (private.role_rank(centre_id) >= 3);
create policy "managers edit children" on public.children
  for update to authenticated
  using (private.role_rank(centre_id) >= 3) with check (private.role_rank(centre_id) >= 3);
create policy "managers remove children" on public.children
  for delete to authenticated using (private.role_rank(centre_id) >= 3);

-- dishes: staff read, cooks and above change
create policy "staff read dishes" on public.dishes
  for select to authenticated using (centre_id in (select private.my_centre_ids()));
create policy "cooks add dishes" on public.dishes
  for insert to authenticated with check (private.role_rank(centre_id) >= 2);
create policy "cooks edit dishes" on public.dishes
  for update to authenticated
  using (private.role_rank(centre_id) >= 2) with check (private.role_rank(centre_id) >= 2);
create policy "cooks remove dishes" on public.dishes
  for delete to authenticated using (private.role_rank(centre_id) >= 2);

-- food log
create policy "staff read food log" on public.food_log
  for select to authenticated using (centre_id in (select private.my_centre_ids()));
create policy "staff log food" on public.food_log
  for insert to authenticated
  with check (
    private.role_rank(centre_id) >= 1
    and logged_by = (select auth.uid())
    and exists (
      select 1 from public.dishes d
      where d.id = food_log.dish_id and d.centre_id = food_log.centre_id
    )
  );
create policy "staff remove log entries" on public.food_log
  for delete to authenticated using (private.role_rank(centre_id) >= 1);

create policy "staff read confirmations" on public.food_log_confirmations
  for select to authenticated
  using (exists (
    select 1 from public.food_log l
    where l.id = food_log_confirmations.log_id and l.centre_id in (select private.my_centre_ids())
  ));
create policy "staff confirm" on public.food_log_confirmations
  for insert to authenticated
  with check (
    confirmed_by = (select auth.uid())
    and exists (
      select 1 from public.food_log l
      where l.id = food_log_confirmations.log_id and private.role_rank(l.centre_id) >= 1
    )
    and exists (
      select 1 from public.children c
      join public.food_log l on l.centre_id = c.centre_id
      where c.id = food_log_confirmations.child_id and l.id = food_log_confirmations.log_id
    )
  );
create policy "staff unconfirm" on public.food_log_confirmations
  for delete to authenticated
  using (exists (
    select 1 from public.food_log l
    where l.id = food_log_confirmations.log_id and private.role_rank(l.centre_id) >= 1
  ));

-- ---------------------------------------------------------------- checklist tables

create table public.checklists (
  id uuid primary key default gen_random_uuid(),
  centre_id uuid not null references public.centres (id) on delete cascade,
  slug text not null check (slug ~ '^[a-z0-9-]+$'),
  title text not null check (char_length(title) between 1 and 120),
  description text not null default '',
  requires_signoff boolean not null default false,
  sort_order integer not null default 0,
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  unique (centre_id, slug)
);

-- A section groups items that share a frequency, e.g. "Mid-day" or "Monthly tasks".
create table public.checklist_sections (
  id uuid primary key default gen_random_uuid(),
  checklist_id uuid not null references public.checklists (id) on delete cascade,
  centre_id uuid not null references public.centres (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 120),
  frequency public.check_frequency not null,
  due_time time,
  sort_order integer not null default 0,
  archived boolean not null default false
);
create index checklist_sections_checklist_id_idx on public.checklist_sections (checklist_id);
create index checklist_sections_centre_id_idx on public.checklist_sections (centre_id);

create table public.checklist_items (
  id uuid primary key default gen_random_uuid(),
  section_id uuid not null references public.checklist_sections (id) on delete cascade,
  checklist_id uuid not null references public.checklists (id) on delete cascade,
  centre_id uuid not null references public.centres (id) on delete cascade,
  label text not null check (char_length(label) between 1 and 300),
  detail text not null default '',
  sort_order integer not null default 0,
  archived boolean not null default false
);
create index checklist_items_section_id_idx on public.checklist_items (section_id);
create index checklist_items_checklist_id_idx on public.checklist_items (checklist_id);
create index checklist_items_centre_id_idx on public.checklist_items (centre_id);

-- Append-only: a tick, a reported problem, or a "fixed" tick. The newest row for an item and period wins.
create table public.checklist_completions (
  id uuid primary key default gen_random_uuid(),
  centre_id uuid not null references public.centres (id) on delete cascade,
  item_id uuid not null references public.checklist_items (id) on delete cascade,
  period_date date not null,
  status public.check_status not null default 'ok',
  note text not null default '',
  photo_path text,
  done_by uuid default auth.uid() references public.profiles (id) on delete set null,
  done_at timestamptz not null default now()
);
create index checklist_completions_centre_date_idx on public.checklist_completions (centre_id, period_date);
create index checklist_completions_item_date_idx on public.checklist_completions (item_id, period_date);
create index checklist_completions_done_by_idx on public.checklist_completions (done_by);

create table public.checklist_signoffs (
  id uuid primary key default gen_random_uuid(),
  centre_id uuid not null references public.centres (id) on delete cascade,
  checklist_id uuid not null references public.checklists (id) on delete cascade,
  week_start date not null,
  signed_by uuid default auth.uid() references public.profiles (id) on delete set null,
  signed_at timestamptz not null default now(),
  unique (checklist_id, week_start)
);
create index checklist_signoffs_centre_id_idx on public.checklist_signoffs (centre_id);
create index checklist_signoffs_signed_by_idx on public.checklist_signoffs (signed_by);

alter table public.checklists enable row level security;
alter table public.checklist_sections enable row level security;
alter table public.checklist_items enable row level security;
alter table public.checklist_completions enable row level security;
alter table public.checklist_signoffs enable row level security;

-- Owners write the checklists themselves.
create policy "staff read checklists" on public.checklists
  for select to authenticated using (centre_id in (select private.my_centre_ids()));
create policy "owners add checklists" on public.checklists
  for insert to authenticated with check (private.role_rank(centre_id) >= 4);
create policy "owners edit checklists" on public.checklists
  for update to authenticated
  using (private.role_rank(centre_id) >= 4) with check (private.role_rank(centre_id) >= 4);
create policy "owners remove checklists" on public.checklists
  for delete to authenticated using (private.role_rank(centre_id) >= 4);

create policy "staff read sections" on public.checklist_sections
  for select to authenticated using (centre_id in (select private.my_centre_ids()));
create policy "owners add sections" on public.checklist_sections
  for insert to authenticated
  with check (
    private.role_rank(centre_id) >= 4
    and exists (
      select 1 from public.checklists k
      where k.id = checklist_sections.checklist_id and k.centre_id = checklist_sections.centre_id
    )
  );
create policy "owners edit sections" on public.checklist_sections
  for update to authenticated
  using (private.role_rank(centre_id) >= 4) with check (private.role_rank(centre_id) >= 4);
create policy "owners remove sections" on public.checklist_sections
  for delete to authenticated using (private.role_rank(centre_id) >= 4);

create policy "staff read items" on public.checklist_items
  for select to authenticated using (centre_id in (select private.my_centre_ids()));
create policy "owners add items" on public.checklist_items
  for insert to authenticated
  with check (
    private.role_rank(centre_id) >= 4
    and exists (
      select 1 from public.checklist_sections s
      where s.id = checklist_items.section_id
        and s.checklist_id = checklist_items.checklist_id
        and s.centre_id = checklist_items.centre_id
    )
  );
create policy "owners edit items" on public.checklist_items
  for update to authenticated
  using (private.role_rank(centre_id) >= 4) with check (private.role_rank(centre_id) >= 4);
create policy "owners remove items" on public.checklist_items
  for delete to authenticated using (private.role_rank(centre_id) >= 4);

-- Anyone on the team can record a completion. Rows are never edited. Delete only your own mistaken tick, or any if you manage.
create policy "staff read completions" on public.checklist_completions
  for select to authenticated using (centre_id in (select private.my_centre_ids()));
create policy "staff record completions" on public.checklist_completions
  for insert to authenticated
  with check (
    private.role_rank(centre_id) >= 1
    and done_by = (select auth.uid())
    and exists (
      select 1 from public.checklist_items i
      where i.id = checklist_completions.item_id and i.centre_id = checklist_completions.centre_id
    )
  );
create policy "undo completions" on public.checklist_completions
  for delete to authenticated
  using (private.role_rank(centre_id) >= 1 and (done_by = (select auth.uid()) or private.role_rank(centre_id) >= 3));

create policy "staff read signoffs" on public.checklist_signoffs
  for select to authenticated using (centre_id in (select private.my_centre_ids()));
create policy "managers sign off" on public.checklist_signoffs
  for insert to authenticated
  with check (
    private.role_rank(centre_id) >= 3
    and signed_by = (select auth.uid())
    and exists (
      select 1 from public.checklists k
      where k.id = checklist_signoffs.checklist_id and k.centre_id = checklist_signoffs.centre_id
    )
  );
create policy "managers remove signoffs" on public.checklist_signoffs
  for delete to authenticated using (private.role_rank(centre_id) >= 3);

-- ---------------------------------------------------------------- table privileges

revoke all on public.organisations, public.organisation_owners, public.memberships,
  public.checklists, public.checklist_sections, public.checklist_items,
  public.checklist_completions, public.checklist_signoffs from anon;

grant select, update on public.organisations to authenticated;
grant select, delete on public.organisation_owners to authenticated;
grant select, update, delete on public.memberships to authenticated;
grant select, insert, update, delete on public.checklists to authenticated;
grant select, insert, update, delete on public.checklist_sections to authenticated;
grant select, insert, update, delete on public.checklist_items to authenticated;
grant select, insert, delete on public.checklist_completions to authenticated;
grant select, insert, delete on public.checklist_signoffs to authenticated;
grant update (full_name) on public.profiles to authenticated;

-- ---------------------------------------------------------------- evidence photos
-- Private bucket. Files live under <centre id>/<file>, so access follows centre membership.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('evidence', 'evidence', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

create policy "staff read evidence" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'evidence'
    and (storage.foldername(name))[1] in (select x::text from private.my_centre_ids() as x)
  );
create policy "staff add evidence" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'evidence'
    and (storage.foldername(name))[1] in (select x::text from private.my_centre_ids() as x)
  );
create policy "managers remove evidence" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'evidence'
    and (storage.foldername(name))[1] in (select x::text from private.my_centre_ids() as x)
    and private.role_rank(((storage.foldername(name))[1])::uuid) >= 3
  );

-- ---------------------------------------------------------------- starter checklists
-- Copied from the centre's own forms. Owners can edit every word in the app.

create function private.seed_checklists(c uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  data jsonb := $json$[
  {"slug":"classroom-cleaning","title":"Classroom cleaning schedule",
   "description":"Tick each item when it is cleaned. Your name and the time are recorded for you.",
   "sections":[
    {"title":"Weekly","frequency":"weekly","items":[
      ["Art area","Multi-purpose cleaner. Spray then wipe."],
      ["All shelves / surfaces","Multi-purpose cleaner. Spray then wipe."],
      ["Wooden toys (e.g. blocks, animals, food)","Ajex / Jif / Chemco and surface sanitiser. Spray and leave it to dry."],
      ["Plastic toys","Dishwasher."],
      ["Playdough toys","Dishwasher."],
      ["Dress-ups","Washing detergent, hot wash. Washing machine."],
      ["Dolls","Multi-purpose cleaner and Ajex / Jif / Chemco. Spray then wipe."],
      ["Doll clothes","Washing detergent, hot wash. Washing machine."],
      ["Mantelpiece","Multi-purpose cleaner. Spray then wipe."],
      ["Doors","Multi-purpose cleaner and Ajex / Jif / Chemco. Spray then wipe."],
      ["Window and windowsills","Multi-purpose cleaner. Spray then wipe."]]},
    {"title":"Monthly","frequency":"monthly","items":[
      ["Walls","Multi-purpose cleaner. Spray then wipe."],
      ["Table and chairs","Multi-purpose cleaner and Ajex / Jif / Chemco. Spray then wipe."]]}]},

  {"slug":"daily-kitchen-cleaning","title":"Daily kitchen cleaning",
   "description":"Tick each task when it is done.",
   "sections":[{"title":"Daily tasks","frequency":"daily","items":[
      ["Kitchen door and door handles",""],
      ["Clean microwaves",""],
      ["Wipe oven top",""],
      ["Tidy and clean all benches",""],
      ["Spot clean marks on walls",""],
      ["Water plants",""],
      ["Spray and wipe white table",""]]}]},

  {"slug":"weekly-kitchen-cleaning","title":"Weekly kitchen cleaning",
   "description":"Weekly tasks are done once a week. Monthly tasks are done once a month.",
   "sections":[
    {"title":"Weekly tasks","frequency":"weekly","items":[
      ["Spray and wipe kitchen walls",""],
      ["Spray and wipe sink wall",""],
      ["Spray and wipe fridge exterior",""],
      ["Clean and clear fridge interior",""],
      ["Clean behind and underneath fridge",""],
      ["Clean / tidy cupboards and benches",""],
      ["Spray and wipe oven exterior",""],
      ["Clean oven interior",""],
      ["Clean behind and underneath oven",""],
      ["Spray and wipe microwave exterior",""],
      ["Spray and wipe microwave interior",""],
      ["Clean behind and underneath microwave",""],
      ["Clean window and windowsill",""],
      ["Dust off cobwebs",""]]},
    {"title":"Monthly tasks","frequency":"monthly","items":[
      ["Clean behind washing machine",""],
      ["Tidy pantry, kitchen shelves and cupboards",""]]}]},

  {"slug":"laundry-cleaning","title":"Laundry cleaning schedule",
   "description":"Tick each item when it is done.",
   "sections":[
    {"title":"Daily","frequency":"daily","items":[
      ["Dryer","Remove lint. Empty the content."]]},
    {"title":"Weekly","frequency":"weekly","items":[
      ["Art sink","Ajex / Jif / Chemco. Wipe."],
      ["Bedding","Detergent, hot wash and hot dry. Weekly, unless required sooner."],
      ["Shub / shower","0.1% bleach solution. Spray and rinse."]]},
    {"title":"Whenever required","frequency":"as_needed","items":[
      ["All cloths / bibs / flannels","Detergent, hot wash and hot dry."]]}]},

  {"slug":"over-2-bathroom-cleaning","title":"Over 2 bathroom cleaning",
   "description":"1. Clean the nappy change mat with 0.1% bleach solution after each use. 2. Clean the nappy change area with 0.5% bleach solution if body fluids spill. 3. Where faecal matter is present, use multipurpose cleaner and a paper towel. Once the faecal matter is removed, clean the area with 0.5% bleach solution and leave to dry for 30 minutes.",
   "sections":[
    {"title":"Mid-day","frequency":"daily","items":[
      ["Marks on the door / door frame","Ajex / Jif / Chemco: wipe. 0.1% bleach solution: spray and wipe."],
      ["Marks on the walls","Ajex / Jif / Chemco: wipe. 0.1% bleach solution: spray and wipe."],
      ["Marks around / on basin, mirror, soap dispenser, tissue dispenser, tap","Ajex / Jif / Chemco: wipe. 0.1% bleach solution: spray and wipe."],
      ["Toilet seat","0.5% bleach solution. Spray and wipe."],
      ["Window and windowsill","0.5% bleach solution. Spray and wipe."],
      ["Floor","0.5% bleach solution. Hot water and mop. Put out the WET FLOOR sign."],
      ["Nappy change area","0.5% bleach solution. Spray and wipe table and mat. Brush any sand off."],
      ["Toilet trainer seat","0.1% bleach solution. Spray and wipe."],
      ["Shub / shower","0.5% bleach solution. Spray after each use."],
      ["Nappy bin","Sanitiser. Spray and leave to dry."]]},
    {"title":"End of the day","frequency":"daily","items":[
      ["Marks on the door and door frame","Ajex / Jif / Chemco: wipe. 0.1% bleach solution: spray and wipe."],
      ["Marks on the walls","Ajex / Jif / Chemco: wipe. 0.1% bleach solution: spray and wipe."],
      ["Marks around / on basin, mirror, soap dispenser, tissue dispenser, tap","Ajex / Jif / Chemco: wipe. 0.1% bleach solution: spray and wipe."],
      ["Nappy change area","0.5% bleach solution. Spray and wipe table and mat. Brush sand off. Air the mat."],
      ["Nappy bin","0.5% bleach solution. Bin the nappy bag. Spray 0.5% bleach solution."],
      ["Toilet trainer seat","Sanitiser. Spray."],
      ["Shub / shower","0.1% bleach solution. Spray after each use."]]}]},

  {"slug":"under-2-bathroom-cleaning","title":"Under 2 bathroom cleaning",
   "description":"1. Clean the nappy change mat with 0.1% bleach solution after each use. 2. Clean the nappy change area with 0.5% bleach solution if body fluids spill. 3. Where faecal matter is present, use multipurpose cleaner and a paper towel. Once the faecal matter is removed, clean the area with 0.5% bleach solution and leave to dry for 30 minutes.",
   "sections":[
    {"title":"Mid-day","frequency":"daily","items":[
      ["Marks on the door and door frame","Ajex / Jif / Chemco: wipe. 0.1% bleach solution: spray and wipe."],
      ["Marks on the walls","Ajex / Jif / Chemco: wipe. 0.1% bleach solution: spray and wipe."],
      ["Marks around / on basin, mirror, soap dispenser, tissue dispenser, tap","Ajex / Jif / Chemco: wipe. 0.1% bleach solution: spray and wipe."],
      ["Nappy change area","0.5% bleach solution. Spray and wipe. Brush sand off."],
      ["Shub / shower","0.1% bleach solution. Spray after each use."],
      ["Nappy bin","0.5% bleach solution. Spray and leave to dry."]]},
    {"title":"End of the day","frequency":"daily","items":[
      ["Marks on the door and door frame","Ajex / Jif / Chemco: wipe. 0.1% bleach solution: spray and wipe."],
      ["Marks on the walls","Ajex / Jif / Chemco: wipe. 0.1% bleach solution: spray and wipe."],
      ["Marks around / on basin, mirror, soap dispenser, tissue dispenser, tap","Ajex / Jif / Chemco: wipe. 0.1% bleach solution: spray and wipe."],
      ["Nappy change area","0.5% bleach solution. Spray, wipe and brush the sand away. Stand the mat up and lean it against the wall."],
      ["Shub / shower","0.1% bleach solution. Spray after each use."],
      ["Nappy bin","0.5% bleach solution. Spray and leave to dry."]]}]},

  {"slug":"daily-hazard-identification","title":"Daily hazard identification","signoff":true,
   "description":"The early start teacher on duty does this in the morning, before tamariki arrive. Tick if safe. Report a problem if something needs attention, and say what is being done about it. Completed checklists are kept for the health and safety folder, and the manager signs off each week.",
   "sections":[
    {"title":"Toys and children's equipment","frequency":"daily","items":[
      ["Toys and equipment are in good repair.",""],
      ["All accessible toys are suitable for that age group.",""],
      ["Broken / unsafe toys and equipment are stored out of children's reach.",""],
      ["Toys are stored safely.",""],
      ["Cabinets / drawers / locks",""],
      ["Bodies of water",""],
      ["Condition and placement of learning equipment",""]]},
    {"title":"Heating and electrical","frequency":"daily","items":[
      ["Room temperature AM and PM",""],
      ["Electrical outlets are capped with safety plugs.",""],
      ["Electrical cords are out of children's reach.",""],
      ["Appliances are out of children's reach, i.e. heaters and toasters",""]]},
    {"title":"Storage","frequency":"daily","items":[
      ["Cleaning agents, poisons and other hazardous materials are stored out of reach.",""],
      ["Medicines are stored out of children's reach and in the appropriate place as dictated on the label",""],
      ["First aid kit is labelled",""],
      ["Items such as knives, plastic bags, matches etc. are kept out of children's reach.",""],
      ["No equipment is stored on shelving without EQ proofing",""],
      ["Heavy furniture, fixtures and equipment that could fall or topple are secured",""]]},
    {"title":"General","frequency":"daily","items":[
      ["Entries and exits are clear and exit doors are able to be opened easily by adults.",""],
      ["Rubbish bins are empty and clean",""],
      ["Floors are clean and maintained so the likelihood of accidents is reduced.",""],
      ["There are no cords within children's reach, e.g. curtain / blind cords.",""],
      ["Check windows and other areas of glass for cracks",""],
      ["Painted areas / non-porous",""],
      ["Cleaning of the environment has been completed to a high standard.",""]]},
    {"title":"Outdoors","frequency":"daily","items":[
      ["Outdoor area is checked for vandalism, dangerous objects and foreign materials, e.g. broken glass, animal droppings",""],
      ["Gates are locked / closed as applicable, and latches are in working order.",""],
      ["There is nothing near any fence / gate that would assist children to climb over.",""],
      ["Bodies of water: check for pooling water on ground and in equipment, e.g. tyres",""],
      ["Water wiped off all equipment.",""],
      ["Trees: all branches or loose twigs removed and away from children.",""],
      ["Poisonous plants identification completed",""],
      ["The condition and placement of learning, play and other equipment is safe",""],
      ["Sandpit checked and raked.",""],
      ["Fire exit is unlocked before the tamariki arrive",""],
      ["Hazards in the kitchen checked",""],
      ["Hazards in the laundry checked",""],
      ["Sail shade chains and locks are tight and secured in place",""],
      ["Any other concerns / issues",""]]},
    {"title":"For opening staff","frequency":"daily","items":[
      ["Check and refill toilet paper dispenser x 2 bathrooms",""],
      ["Check and refill soap dispensers x 2 bathrooms",""],
      ["Check and refill hard / soft tissue dispensers","Over 2: bathroom x 2, art and craft room x 1, main playroom x 1. Under 2: bathroom x 1, main playroom x 1, art and craft room x 1."],
      ["Empty the dishwater",""],
      ["Fill up children's water bottles and water jugs",""],
      ["Clear lint and empty dryer",""],
      ["Launder dirty washing",""],
      ["Put out garden bin",""],
      ["Blow leaves",""]]},
    {"title":"For closing staff","frequency":"daily","items":[
      ["Shut all windows and doors / back doors",""],
      ["Display next day sign-in sheet",""],
      ["Load dishwasher and put it on",""],
      ["Sanitise over 2 changing mat with 0.5% and air the mat",""],
      ["Sanitise under 2 changing mat with 0.5% and air the mat",""],
      ["Clear away any collected sand",""],
      ["Empty over 2 nappy bin and sanitise the bin area",""],
      ["Garden bin removed",""],
      ["Sandpit covered",""],
      ["Winter: heaters off, foyer light (only) on",""],
      ["Summer: all lights off",""],
      ["Launder dirty washing",""],
      ["Charge tablet and speaker",""]]}]}
  ]$json$::jsonb;
  cl jsonb;
  sec jsonb;
  it jsonb;
  cid uuid;
  sid uuid;
  ci integer := 0;
  si integer;
  ii integer;
begin
  for cl in select * from jsonb_array_elements(data) loop
    ci := ci + 1;
    cid := null;
    insert into public.checklists (centre_id, slug, title, description, requires_signoff, sort_order)
    values (c, cl ->> 'slug', cl ->> 'title', coalesce(cl ->> 'description', ''), coalesce((cl ->> 'signoff')::boolean, false), ci)
    on conflict (centre_id, slug) do nothing
    returning id into cid;
    if cid is null then
      continue;
    end if;

    si := 0;
    for sec in select * from jsonb_array_elements(cl -> 'sections') loop
      si := si + 1;
      insert into public.checklist_sections (checklist_id, centre_id, title, frequency, sort_order)
      values (cid, c, sec ->> 'title', (sec ->> 'frequency')::public.check_frequency, si)
      returning id into sid;

      ii := 0;
      for it in select * from jsonb_array_elements(sec -> 'items') loop
        ii := ii + 1;
        insert into public.checklist_items (section_id, checklist_id, centre_id, label, detail, sort_order)
        values (sid, cid, c, it ->> 0, coalesce(it ->> 1, ''), ii);
      end loop;
    end loop;
  end loop;
end;
$fn$;

revoke all on function private.seed_checklists(uuid) from public;

-- Give every centre that already exists its checklists.
select private.seed_checklists(id) from public.centres;

-- ---------------------------------------------------------------- onboarding functions

create function public.create_organisation(org_name text, centre_name text, display_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  oid uuid;
  cid uuid;
begin
  if auth.uid() is null then
    raise exception 'Sign in first';
  end if;
  if exists (select 1 from private.my_centre_ids()) then
    raise exception 'You already belong to a centre';
  end if;

  insert into public.profiles (id, full_name) values (auth.uid(), trim(display_name))
  on conflict (id) do update set full_name = excluded.full_name;

  insert into public.organisations (name) values (trim(org_name)) returning id into oid;
  insert into public.organisation_owners (organisation_id, user_id) values (oid, auth.uid());
  insert into public.centres (name, organisation_id) values (trim(centre_name), oid) returning id into cid;
  perform private.seed_checklists(cid);
  return cid;
end;
$$;

create function public.add_centre(org uuid, centre_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  cid uuid;
begin
  if not private.owns_org(org) then
    raise exception 'Only an owner can add a centre';
  end if;
  insert into public.centres (name, organisation_id) values (trim(centre_name), org) returning id into cid;
  perform private.seed_checklists(cid);
  return cid;
end;
$$;

create function public.join_centre(code text, display_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  cid uuid;
begin
  if auth.uid() is null then
    raise exception 'Sign in first';
  end if;
  select id into cid from public.centres where join_code = upper(trim(code));
  if cid is null then
    raise exception 'That join code was not found';
  end if;

  insert into public.profiles (id, full_name) values (auth.uid(), trim(display_name))
  on conflict (id) do update set full_name = excluded.full_name;
  -- Joiners start as teachers. A manager can promote them.
  insert into public.memberships (user_id, centre_id, role) values (auth.uid(), cid, 'teacher')
  on conflict (user_id, centre_id) do nothing;
  return cid;
end;
$$;

-- A second family owner joins with the organisation's owner code.
create function public.join_organisation(code text, display_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  oid uuid;
  cid uuid;
begin
  if auth.uid() is null then
    raise exception 'Sign in first';
  end if;
  select id into oid from public.organisations where owner_code = upper(trim(code));
  if oid is null then
    raise exception 'That owner code was not found';
  end if;

  insert into public.profiles (id, full_name) values (auth.uid(), trim(display_name))
  on conflict (id) do update set full_name = excluded.full_name;
  insert into public.organisation_owners (organisation_id, user_id) values (oid, auth.uid())
  on conflict do nothing;

  select id into cid from public.centres where organisation_id = oid order by created_at limit 1;
  return cid;
end;
$$;

create function public.rotate_join_code(centre uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  new_code text;
begin
  if private.role_rank(centre) < 3 then
    raise exception 'Only a manager or owner can change the join code';
  end if;
  update public.centres
  set join_code = upper(substr(md5(random()::text || clock_timestamp()::text), 1, 10))
  where id = centre
  returning join_code into new_code;
  return new_code;
end;
$$;

create function public.rotate_owner_code(org uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  new_code text;
begin
  if not private.owns_org(org) then
    raise exception 'Only an owner can change the owner code';
  end if;
  update public.organisations
  set owner_code = upper(substr(md5(random()::text || clock_timestamp()::text), 1, 12))
  where id = org
  returning owner_code into new_code;
  return new_code;
end;
$$;

revoke all on function public.create_organisation(text, text, text) from public, anon;
revoke all on function public.add_centre(uuid, text) from public, anon;
revoke all on function public.join_centre(text, text) from public, anon;
revoke all on function public.join_organisation(text, text) from public, anon;
revoke all on function public.rotate_join_code(uuid) from public, anon;
revoke all on function public.rotate_owner_code(uuid) from public, anon;
grant execute on function public.create_organisation(text, text, text) to authenticated;
grant execute on function public.add_centre(uuid, text) to authenticated;
grant execute on function public.join_centre(text, text) to authenticated;
grant execute on function public.join_organisation(text, text) to authenticated;
grant execute on function public.rotate_join_code(uuid) to authenticated;
grant execute on function public.rotate_owner_code(uuid) to authenticated;

-- ---------------------------------------------------------------- realtime

alter publication supabase_realtime add table public.checklist_completions;
