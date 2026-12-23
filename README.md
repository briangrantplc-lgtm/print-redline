# Print Redline

Crew redlining app for as-built fiber construction prints. Works in any browser on desktop, phone and tablet, and can be installed to the home screen.

- **Logins** come from the office. Admins add crews, add people with a username (or email) and password, set new passwords, and remove people or whole crews, all under **People and logins**. Removing a person or a crew deletes none of their work: a removed crew closes for its people, and admins still open it under **Removed crews** and can bring it back. There is no sign-up and no invite code. Everyone can change their own password. Enforced by `0009_admin_logins.sql`; the parts that need the secret key run in `supabase/functions/crew-logins`.
- Upload a print (multi-page PDF) to a job. Everyone on the crew sees it.
- **Several crews on one job:** an admin puts another crew on a job in progress, when adding the crew or on the crew's page. That crew opens the job's prints and works on them live with everyone else, but sees none of the other crew's jobs. Reports and billing cover the whole job, can be split by crew, and stay with the admins of the crew that has the job (`0010_shared_jobs.sql`).
- **Roles:** an **Admin** has everything (jobs, prints, reports, exports, billing, roles). **Crew** can only open prints and enter or change redlines, pins, runs and footage. Whoever creates the crew is always an admin, and admins assign the rest under **People and logins**. Enforced in the database by `0007_admin_crew_roles.sql`.
- Redline with pen, line, arrow, revision cloud, strike-out and text (red by default).
- Markups, pins, cable runs and footage entries show up live for the whole crew, on the print and in the report and billing numbers. Changes queue up when offline. If the live feed drops, the app checks every 15 seconds until it is back.
- **Footage mode** (toggle at the top of the viewer):
  - **Teach** a symbol: drag a box around one pole (or terminal) symbol and name it. The app finds that shape on every page (any 90° rotation) and drops a pin on each one. Taught symbols are saved for the whole crew and reused on future prints.
  - **Read print** pulls what it can from the PDF's text: span footage labels (e.g. `112'`), cable sizes (`144F`, `48F`…) and the material list (`2400' OF 144F FIBER CABLE…`).
  - **Cable run**: tap poles along a cable, then Finish and pick its size. Planned span footages are read from the labels along the run.
  - Tap any **pole/terminal pin** to enter footage placed, coil, date and crew. Spans show the planned footage with a one-tap "= plan".
  - **Change a pin later:** tap it and its saved numbers are in the boxes. Type over one, or clear it, and Save; the whole crew sees it right away. A changed number stays on the day and crew that first entered it (`src/lib/edits.ts`). **Move pin** puts it in a new spot, along with its callouts and cable runs.
  - **Report**: totals by crew and date and by cable size (planned vs placed), with an Excel download.
    **Delete all footage** and **Delete all pins** (which takes the footage with it) clear a whole job. Admins only.
- **Weekly billing** (in the Report): upload the crew's billing template once. The Excel download then includes it, filled in by day from finished cable runs and terminals (codes are in `src/lib/billing.ts`). Pick a day for the daily billing or a week for the weekly total. The billing week runs Sunday to Saturday, Eastern time (`src/lib/dates.ts`), and locks when Saturday ends: anything entered, changed or deleted later bills only its difference, in the week it happens (`src/lib/ledger.ts`, history kept by `0008_billing_lock.sql`). The template holds pay rates, so only admins can see it, and it must not be committed here.

## Setup

1. In Supabase, open **SQL Editor → New query**, paste each file in `supabase/migrations/` in order (`0001`, `0002`, … `0010`), and run it. Then **Edge Functions → Deploy a new function → Via Editor**, name it `smart-api` (the name the app calls, `FUNCTION_NAME` in `src/lib/logins.ts`), paste `supabase/functions/crew-logins/index.ts` and deploy.
   For a new project, add your own login under **Authentication → Users → Add user**. The first person to sign in can add the first crew.
2. Copy `.env.example` to `.env` and fill in the Project URL and anon public key.
3. `npm install` then `npm run dev`.

## Roadmap

1. Shared jobs and crew sign-in ✔
2. Redlining viewer ✔ (first version)
3. Footage tracking by pole/terminal, crew and date, with Excel export ✔
4. Export redlined PDF and Excel
