-- Chaski-NGA / PactoVoice - Supabase schema (Fase 2)
-- Ejecutar con: supabase db push  (o pegar en el SQL Editor)

create extension if not exists pgcrypto;

do $$ begin
  create type pact_status as enum ('pending', 'released', 'refunded', 'rejected');
exception when duplicate_object then null; end $$;

create table if not exists public.pacts (
  id text primary key,
  pda text not null unique,
  creator text not null,
  worker text not null,
  verifier_agent text not null,
  mint text not null,
  amount bigint not null check (amount > 0),
  deadline bigint not null,
  criteria text not null,
  criteria_hash text not null check (length(criteria_hash) = 64),
  evidence_hash text check (evidence_hash is null or length(evidence_hash) = 64),
  -- El contrato solo tiene pending/released/refunded; el veredicto es off-chain.
  status pact_status not null default 'pending',
  audit_verdict text check (audit_verdict is null or audit_verdict in ('approved', 'rejected')),
  transcript text,
  source_url text,
  signature text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.evidence (
  id uuid primary key default gen_random_uuid(),
  pact_id text not null references public.pacts(id) on delete cascade,
  source_url text not null,
  snapshot_path text not null,
  snapshot_sha256 text not null check (length(snapshot_sha256) = 64),
  verdict text not null check (verdict in ('approved', 'rejected')),
  confidence numeric(5,4),
  rationale text,
  photo_path text,
  lat double precision,
  lng double precision,
  injected boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.audit_events (
  id bigint generated always as identity primary key,
  pact_id text not null,
  event_type text not null,
  payload jsonb not null default '{}'::jsonb,
  signature text,
  created_at timestamptz not null default now()
);

create index if not exists evidence_pact_id_idx on public.evidence(pact_id, created_at desc);
create index if not exists audit_events_pact_id_idx on public.audit_events(pact_id, id desc);
create index if not exists pacts_status_idx on public.pacts(status, created_at desc);

create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

drop trigger if exists pacts_touch_updated_at on public.pacts;
create trigger pacts_touch_updated_at before update on public.pacts
for each row execute function public.touch_updated_at();

-- Realtime para la app móvil y la web pública.
do $$ begin
  alter publication supabase_realtime add table public.pacts;
exception when duplicate_object then null; end $$;
do $$ begin
  alter publication supabase_realtime add table public.evidence;
exception when duplicate_object then null; end $$;
do $$ begin
  alter publication supabase_realtime add table public.audit_events;
exception when duplicate_object then null; end $$;

-- RLS: lectura pública para /pact/[id]; escritura solo con service_role.
alter table public.pacts enable row level security;
alter table public.evidence enable row level security;
alter table public.audit_events enable row level security;

drop policy if exists "pacts_public_read" on public.pacts;
drop policy if exists "pacts_service_write" on public.pacts;
drop policy if exists "evidence_public_read" on public.evidence;
drop policy if exists "evidence_service_write" on public.evidence;
drop policy if exists "audit_events_public_read" on public.audit_events;
drop policy if exists "audit_events_service_write" on public.audit_events;

create policy "pacts_public_read" on public.pacts
  for select to anon, authenticated using (true);
create policy "pacts_service_write" on public.pacts
  for all to service_role using (true) with check (true);

create policy "evidence_public_read" on public.evidence
  for select to anon, authenticated using (true);
create policy "evidence_service_write" on public.evidence
  for all to service_role using (true) with check (true);

create policy "audit_events_public_read" on public.audit_events
  for select to anon, authenticated using (true);
create policy "audit_events_service_write" on public.audit_events
  for all to service_role using (true) with check (true);

-- Storage privado; el API entrega URLs firmadas.
insert into storage.buckets (id, name, public)
values ('pact-evidences', 'pact-evidences', false)
on conflict (id) do nothing;
