# Print Redline

Crew redlining app for as-built fiber construction prints. Works in any browser on desktop, phone and tablet, and can be installed to the home screen.

- Crews sign in, create or join a crew with an invite code, and add jobs.
- Upload a print (multi-page PDF) to a job. Everyone on the crew sees it.
- Redline with pen, line, arrow, revision cloud, strike-out and text (red by default).
- Markups sync live between crew members and queue up when offline.

## Setup

1. In Supabase, open **SQL Editor → New query**, paste `supabase/migrations/0001_init.sql`, and run it.
2. Copy `.env.example` to `.env` and fill in the Project URL and anon public key.
3. `npm install` then `npm run dev`.

## Roadmap

1. Shared jobs and crew sign-in ✔
2. Redlining viewer ✔ (first version)
3. Change log that feeds the as-built spreadsheet
4. Export redlined PDF and Excel
