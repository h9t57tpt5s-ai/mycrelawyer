-- CREdocket: saved Case Value Calculator runs (2026-12-22, Jeff approved).
--
-- One row per completed run by a signed-in user, written by the
-- case-valuation-analyze Edge Function (run-store.ts). It records which
-- model and calculator version produced the result and a fingerprint of the
-- instructions the model was given, so a result can be reproduced, compared
-- across versions and, later, handed to a licensed reviewer.
--
-- inputs_enc (the description, the document text and the form answers) and
-- output_enc (the full result) are AES-256-GCM ciphertext. They are
-- encrypted in the function with a key that is a function secret; the key
-- is not in this database. key_id names the key a row used.
--
-- A user can list and delete their own rows from the browser. The browser
-- is granted only the plain columns below, never the two encrypted ones,
-- and cannot insert or update: only the function (service role) writes.
-- review_status stays 'unreviewed' until a reviewer workflow exists; no
-- code path changes it.

create table if not exists public.case_valuation_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  category text,
  state text,
  model text not null,
  extraction_model text not null,
  analysis_version text not null,
  prompt_version text not null,
  description_chars integer not null default 0,
  doc_chars integer not null default 0,
  duration_ms integer,
  review_status text not null default 'unreviewed',
  key_id text not null,
  inputs_enc text not null,
  output_enc text not null
);
create index if not exists case_valuation_runs_user on public.case_valuation_runs (user_id, created_at desc);

alter table public.case_valuation_runs enable row level security;
drop policy if exists "read own runs" on public.case_valuation_runs;
create policy "read own runs" on public.case_valuation_runs for select using (auth.uid() = user_id);
drop policy if exists "delete own runs" on public.case_valuation_runs;
create policy "delete own runs" on public.case_valuation_runs for delete using (auth.uid() = user_id);

revoke all on public.case_valuation_runs from anon, authenticated;
grant select (id, created_at, category, state, model, analysis_version, review_status, description_chars, doc_chars)
  on public.case_valuation_runs to authenticated;
grant delete on public.case_valuation_runs to authenticated;
