-- Print Redline: tell apart several cables of the same size at one splice
-- (e.g. two 144F cables, each with its own P. and T. tic marks).
-- Run in Supabase: SQL Editor -> New query -> paste -> Run.
alter table public.entries add column if not exists cable_key text;
