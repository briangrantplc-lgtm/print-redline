-- Print Redline: Middletown-style redline callouts.
-- Run in Supabase: SQL Editor -> New query -> paste -> Run (after 0001-0004).

-- Sequential footage marks read off the cable jacket.
alter table public.entries
  add column if not exists reading numeric,      -- sequential mark at this pole / terminal tail / splice (P.)
  add column if not exists reading_out numeric,  -- second mark at a splice (T.)
  add column if not exists coil_in numeric,      -- slack coil IN mark
  add column if not exists coil_out numeric;     -- slack coil OUT mark

-- Where the yellow callout box sits next to its pin, and optional hand-typed text.
-- {"dx": 14, "dy": -7, "text": null, "coil": {"dx": 14, "dy": 16}}  (PDF viewport units)
alter table public.locations
  add column if not exists callout jsonb;
