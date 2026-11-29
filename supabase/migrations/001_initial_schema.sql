-- Chaski-NGA / PactoVoice - Supabase schema (Fase 2)
-- Ejecutar con: supabase db push  (o pegar en el SQL Editor)

create extension if not exists pgcrypto;

-- Los pactos se identifican públicamente por pact_code; id es interno (uuid).
create table if not exists public.pacts (
  id uuid primary key default gen_random_uuid(),
  pact_code text not null unique,
  pda_address text not null,
  tx_signature text,
  creator_wallet text not null,
  worker_wallet text not null,
  auth_provider text not null check (auth_provider in ('mwa', 'pollar')),
  title text not null,
  target_url text not null,
  verification_type text not null check (verification_type in ('web_url', 'pdf_doc', 'mobile_photo_gps')),
  criteria_json jsonb not null default '{}'::jsonb,
  criteria_hash text not null,
  amount_usdc numeric not null,
  deadline timestamptz not null,
  status text not null default 'funded',
  created_at timestamptz not null default now()
);

-- Cada auditoría (aprobada o rechazada) queda anclada a un pacto y a su snapshot.
create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  pact_id uuid references public.pacts(id) on delete cascade,
  evidence_hash text not null,
  snapshot_storage_path text,
  approved boolean not null,
  reasoning text,
  missing_items jsonb not null default '[]'::jsonb,
  prompt_injection_detected boolean not null default false,
  solana_tx_signature text,
  audio_url text,
  created_at timestamptz not null default now()
);

-- Índices para las consultas por código público, por pacto y por fecha.
create index if not exists pacts_pact_code_idx on public.pacts(pact_code);
create index if not exists pacts_created_at_idx on public.pacts(created_at desc);
create index if not exists audit_logs_pact_id_idx on public.audit_logs(pact_id, created_at desc);
create index if not exists audit_logs_created_at_idx on public.audit_logs(created_at desc);

-- Realtime para la app móvil y la web pública.
do $$ begin
  alter publication supabase_realtime add table public.pacts;
exception when duplicate_object then null; end $$;
do $$ begin
  alter publication supabase_realtime add table public.audit_logs;
exception when duplicate_object then null; end $$;

-- RLS: lectura pública para /pact/[id]; escritura solo con service_role.
alter table public.pacts enable row level security;
alter table public.audit_logs enable row level security;

drop policy if exists "pacts_public_read" on public.pacts;
drop policy if exists "pacts_service_write" on public.pacts;
drop policy if exists "audit_logs_public_read" on public.audit_logs;
drop policy if exists "audit_logs_service_write" on public.audit_logs;

create policy "pacts_public_read" on public.pacts
  for select to anon, authenticated using (true);
create policy "pacts_service_write" on public.pacts
  for all to service_role using (true) with check (true);

create policy "audit_logs_public_read" on public.audit_logs
  for select to anon, authenticated using (true);
create policy "audit_logs_service_write" on public.audit_logs
  for all to service_role using (true) with check (true);

-- Storage privado; el API entrega URLs firmadas.
insert into storage.buckets (id, name, public)
values ('pact-evidences', 'pact-evidences', false)
on conflict (id) do nothing;

drop policy if exists "pact_evidences_public_read" on storage.objects;
drop policy if exists "pact_evidences_service_all" on storage.objects;

create policy "pact_evidences_public_read" on storage.objects
  for select to anon, authenticated
  using (bucket_id = 'pact-evidences');

create policy "pact_evidences_service_all" on storage.objects
  for all to service_role
  using (bucket_id = 'pact-evidences')
  with check (bucket_id = 'pact-evidences');
