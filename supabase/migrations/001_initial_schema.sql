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

-- ---------------------------------------------------------------------------
-- Autenticación y KYC bancario mínimo (personas reales, anti-fraude/anti-bot)
-- ---------------------------------------------------------------------------

-- Perfil de usuario vinculado a Supabase Auth. Datos mínimos tipo banca digital.
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  full_name text not null,
  date_of_birth date not null,
  nationality char(2) not null, -- ISO 3166-1 alpha-2
  document_type text not null check (document_type in ('dni', 'passport', 'ce', 'ruc_personal', 'other')),
  document_number text not null,
  document_country char(2) not null,
  phone_e164 text not null,
  address_line1 text not null,
  address_city text not null,
  address_state text,
  address_postal_code text,
  address_country char(2) not null,
  occupation text not null,
  source_of_funds text not null check (source_of_funds in ('salary', 'business', 'savings', 'investments', 'remittance', 'other')),
  pep_declared boolean not null default false, -- Persona Expuesta Políticamente (autodeclaración)
  pep_details text,
  terms_accepted_at timestamptz not null,
  privacy_accepted_at timestamptz not null,
  email_verified boolean not null default false,
  phone_verified boolean not null default false,
  identity_verified boolean not null default false, -- verificación documental/biométrica externa
  kyc_status text not null default 'pending' check (kyc_status in ('pending', 'in_review', 'approved', 'rejected', 'blocked')),
  kyc_rejection_reason text,
  risk_score smallint not null default 0 check (risk_score between 0 and 100),
  account_status text not null default 'active' check (account_status in ('active', 'suspended', 'blocked', 'closed')),
  captcha_provider text,
  captcha_verified_at timestamptz,
  signup_ip inet,
  signup_user_agent text,
  last_login_at timestamptz,
  last_login_ip inet,
  failed_login_attempts integer not null default 0,
  locked_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint profiles_adult_check check (
    date_of_birth = date '1900-01-01' -- sentinel: KYC incompleto
    or date_of_birth <= (current_date - interval '18 years')
  ),
  constraint profiles_document_unique unique (document_country, document_type, document_number),
  constraint profiles_phone_unique unique (phone_e164),
  constraint profiles_email_unique unique (email),
  constraint profiles_pep_details_check check (pep_declared = false or nullif(trim(coalesce(pep_details, '')), '') is not null)
);

create index if not exists profiles_email_idx on public.profiles(email);
create index if not exists profiles_kyc_status_idx on public.profiles(kyc_status);
create index if not exists profiles_account_status_idx on public.profiles(account_status);
create index if not exists profiles_created_at_idx on public.profiles(created_at desc);

-- Auditoría de eventos de seguridad/auth para detección de fraude y trazabilidad.
create table if not exists public.auth_security_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete set null,
  email text,
  event_type text not null check (event_type in (
    'signup', 'login_success', 'login_failure', 'logout',
    'password_reset_request', 'password_reset_success',
    'email_verification_sent', 'email_verified',
    'phone_verification_sent', 'phone_verified',
    'kyc_submitted', 'kyc_approved', 'kyc_rejected',
    'account_locked', 'account_unlocked', 'suspicious_activity'
  )),
  ip_address inet,
  user_agent text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists auth_security_events_user_idx on public.auth_security_events(user_id, created_at desc);
create index if not exists auth_security_events_email_idx on public.auth_security_events(email, created_at desc);
create index if not exists auth_security_events_type_idx on public.auth_security_events(event_type, created_at desc);

-- Intentos de verificación anti-bot (captcha/token) asociados al flujo de alta.
create table if not exists public.bot_verifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete set null,
  email text,
  provider text not null, -- ej. hcaptcha, recaptcha, turnstile
  token_hash text not null, -- nunca almacenar token crudo
  verified boolean not null default false,
  verification_score numeric(5,2),
  ip_address inet,
  user_agent text,
  created_at timestamptz not null default now()
);

create index if not exists bot_verifications_user_idx on public.bot_verifications(user_id, created_at desc);

-- updated_at automático.
create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists profiles_set_updated_at on public.profiles;
create trigger profiles_set_updated_at
before update on public.profiles
for each row execute function public.set_updated_at();

-- Crea perfil mínimo al registrar usuario en auth.users; la app completa KYC.
create or replace function public.handle_new_auth_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (
    id, email, full_name, date_of_birth, nationality, document_type, document_number,
    document_country, phone_e164, address_line1, address_city, address_state,
    address_postal_code, address_country, occupation, source_of_funds, pep_declared,
    pep_details, terms_accepted_at, privacy_accepted_at, email_verified, captcha_provider,
    captcha_verified_at, signup_ip, signup_user_agent
  )
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(new.raw_user_meta_data ->> 'full_name', 'PENDING_KYC'),
    coalesce((new.raw_user_meta_data ->> 'date_of_birth')::date, date '1900-01-01'),
    upper(coalesce(new.raw_user_meta_data ->> 'nationality', 'XX')),
    coalesce(new.raw_user_meta_data ->> 'document_type', 'dni'),
    coalesce(new.raw_user_meta_data ->> 'document_number', 'PENDING-' || new.id::text),
    upper(coalesce(new.raw_user_meta_data ->> 'document_country', 'XX')),
    coalesce(new.raw_user_meta_data ->> 'phone_e164', '+00000000000-' || substr(new.id::text, 1, 8)),
    coalesce(new.raw_user_meta_data ->> 'address_line1', 'PENDING_KYC'),
    coalesce(new.raw_user_meta_data ->> 'address_city', 'PENDING_KYC'),
    new.raw_user_meta_data ->> 'address_state',
    new.raw_user_meta_data ->> 'address_postal_code',
    upper(coalesce(new.raw_user_meta_data ->> 'address_country', 'XX')),
    coalesce(new.raw_user_meta_data ->> 'occupation', 'PENDING_KYC'),
    coalesce(new.raw_user_meta_data ->> 'source_of_funds', 'other'),
    coalesce((new.raw_user_meta_data ->> 'pep_declared')::boolean, false),
    new.raw_user_meta_data ->> 'pep_details',
    coalesce((new.raw_user_meta_data ->> 'terms_accepted_at')::timestamptz, now()),
    coalesce((new.raw_user_meta_data ->> 'privacy_accepted_at')::timestamptz, now()),
    coalesce(new.email_confirmed_at is not null, false),
    new.raw_user_meta_data ->> 'captcha_provider',
    (new.raw_user_meta_data ->> 'captcha_verified_at')::timestamptz,
    nullif(new.raw_user_meta_data ->> 'signup_ip', '')::inet,
    new.raw_user_meta_data ->> 'signup_user_agent'
  )
  on conflict (id) do update set
    email = excluded.email,
    email_verified = excluded.email_verified,
    updated_at = now();
  return new;
exception
  when others then
    -- No bloquear creación de auth user; la app debe completar/validar KYC.
    raise warning 'handle_new_auth_user failed for %: %', new.id, sqlerrm;
    return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.handle_new_auth_user();

-- Sincroniza verificación de email desde auth.users.
create or replace function public.handle_auth_user_email_verified()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.email_confirmed_at is null and new.email_confirmed_at is not null then
    update public.profiles
      set email_verified = true, updated_at = now()
      where id = new.id;
    insert into public.auth_security_events (user_id, email, event_type, metadata)
    values (new.id, new.email, 'email_verified', '{"source":"auth.users"}'::jsonb);
  end if;
  return new;
end;
$$;

drop trigger if exists on_auth_user_email_verified on auth.users;
create trigger on_auth_user_email_verified
after update of email_confirmed_at on auth.users
for each row execute function public.handle_auth_user_email_verified();

-- RLS: cada usuario solo ve/edita su perfil; service_role administra.
alter table public.profiles enable row level security;
alter table public.auth_security_events enable row level security;
alter table public.bot_verifications enable row level security;

drop policy if exists "profiles_self_select" on public.profiles;
drop policy if exists "profiles_self_insert" on public.profiles;
drop policy if exists "profiles_self_update" on public.profiles;
drop policy if exists "profiles_service_all" on public.profiles;

create policy "profiles_self_select" on public.profiles
  for select to authenticated
  using (auth.uid() = id);
create policy "profiles_self_insert" on public.profiles
  for insert to authenticated
  with check (auth.uid() = id);
create policy "profiles_self_update" on public.profiles
  for update to authenticated
  using (auth.uid() = id)
  with check (auth.uid() = id);
create policy "profiles_service_all" on public.profiles
  for all to service_role
  using (true) with check (true);

drop policy if exists "auth_security_events_self_select" on public.auth_security_events;
drop policy if exists "auth_security_events_self_insert" on public.auth_security_events;
drop policy if exists "auth_security_events_service_all" on public.auth_security_events;

create policy "auth_security_events_self_select" on public.auth_security_events
  for select to authenticated
  using (auth.uid() = user_id);
create policy "auth_security_events_self_insert" on public.auth_security_events
  for insert to authenticated
  with check (auth.uid() = user_id);
create policy "auth_security_events_service_all" on public.auth_security_events
  for all to service_role
  using (true) with check (true);

drop policy if exists "bot_verifications_service_all" on public.bot_verifications;
drop policy if exists "bot_verifications_self_select" on public.bot_verifications;

create policy "bot_verifications_self_select" on public.bot_verifications
  for select to authenticated
  using (auth.uid() = user_id);
create policy "bot_verifications_service_all" on public.bot_verifications
  for all to service_role
  using (true) with check (true);

-- Storage para documentos KYC (privado, solo dueño y service_role).
insert into storage.buckets (id, name, public)
values ('kyc-documents', 'kyc-documents', false)
on conflict (id) do nothing;

drop policy if exists "kyc_documents_owner_select" on storage.objects;
drop policy if exists "kyc_documents_owner_insert" on storage.objects;
drop policy if exists "kyc_documents_service_all" on storage.objects;

create policy "kyc_documents_owner_select" on storage.objects
  for select to authenticated
  using (bucket_id = 'kyc-documents' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "kyc_documents_owner_insert" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'kyc-documents' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "kyc_documents_service_all" on storage.objects
  for all to service_role
  using (bucket_id = 'kyc-documents')
  with check (bucket_id = 'kyc-documents');
