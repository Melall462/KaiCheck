# KaiCheck

Daily food log and allergy tracker for early childhood education centres. Staff log what was served at each
meal; the app flags children with a clash and records that each got a safe option.

React + Vite on the front end, Supabase (Postgres, auth, row-level security) behind it.

## First-time setup

1. **Create the database.** In the Supabase SQL Editor run the files in `supabase/migrations/` in order. (The live project already has them.)
2. **Add your keys.** Copy `.env.example` to `.env.local` and paste the publishable key into `VITE_SUPABASE_PUBLISHABLE_KEY`. Never use a secret or service_role key here. On Vercel, add the same two variables and redeploy.
3. **Run it.** `npm install` then `npm run dev`.
4. Create an account and choose "Set up as owner". Your 7 checklists are created for you.

## Who can do what

- **Owner**: sees every centre in the business, the owner dashboard and monthly record, and is the only one who can edit checklists. A second owner joins with the owner code shown in the page footer.
- **Manager**: ticks, signs off the weekly hazard checklist, manages children, sees the monthly record.
- **Cook**: ticks, plus edits dishes. **Teacher**: ticks and logs meals. Staff join with a centre's join code as teachers.

Rules are enforced in the database (row-level security), not only hidden in the screens.

## Structure

- `supabase/migrations/` database schema, security policies and sign-up functions
- `src/supabase.js` the client, built from the two env variables
- `src/api.js` every database call, and the conversion from database rows to the shapes the screens use
- `src/store.jsx` app state and actions. Changes show immediately and are saved in the background; a failed save reloads from the database
- `src/logic.js` pure functions: clash detection, per-entry and per-day allergy status, role permissions
- `src/data.js` constants, date helpers and the sample data
- `src/components/` one file per screen

## Data model

`organisations` and `organisation_owners` (owners), `centres`, `memberships` (staff role per centre), `profiles`, `checklists` > `checklist_sections` > `checklist_items`, `checklist_completions` (one row per tick, never edited), `checklist_signoffs`, `children` (allergies as JSON), `dishes` (allergen list, `checked` flag),
`food_log` (date, meal, dish, who logged it), `food_log_confirmations` (which child got a safe option).
Every row carries `centre_id`, so one centre can never see another's data.

Children are stored as first name and last initial only. Add no photos or other identifying details without
reviewing the Privacy Act 2020 obligations for children's health information.
