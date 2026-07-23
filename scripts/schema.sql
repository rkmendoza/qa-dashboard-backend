-- =============================================================
-- QA Dashboard — Full Schema + RLS Policies
-- Generated from backup-1781736487701
-- Ejecutar en: Supabase SQL Editor
-- =============================================================

-- 1. EXTENSIONS
create extension if not exists "pgcrypto";

-- 2. TABLES
create table if not exists public.profiles (
  id uuid primary key default gen_random_uuid(),
  email text,
  role text,
  full_name text,
  created_at timestamptz default now()
);

create table if not exists public.allowed_domains (
  id uuid primary key default gen_random_uuid(),
  domain text unique not null,
  created_at timestamptz default now()
);

create table if not exists public.modules (
  id uuid primary key default gen_random_uuid(),
  name text unique not null,
  created_at timestamptz default now()
);

create table if not exists public.test_cases (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text,
  steps text,
  expected_result text,
  priority text default 'Normal',
  module text,
  created_by uuid,
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  agent_generated boolean default false,
  bug_id text,
  agent_session_id uuid
);

create table if not exists public.test_plans (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  description text,
  module text,
  status text,
  created_by uuid,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create table if not exists public.test_plan_cases (
  id uuid primary key default gen_random_uuid(),
  test_plan_id uuid,
  test_case_id uuid,
  order_index integer,
  added_at timestamptz default now(),
  unique (test_plan_id, test_case_id)
);

create table if not exists public.test_executions (
  id uuid primary key default gen_random_uuid(),
  test_case_id uuid,
  result text,
  notes text,
  executed_by uuid,
  executed_at timestamptz default now(),
  environment text,
  evidence text
);

create table if not exists public.plan_executions (
  id uuid primary key default gen_random_uuid(),
  test_plan_id uuid,
  test_case_id uuid,
  environment text default 'sandbox',
  result text,
  notes text,
  executed_by uuid,
  executed_at timestamptz default now(),
  evidence text
);

create table if not exists public.documents (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  content text,
  created_by uuid,
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  parent_id uuid,
  icon text default '📄',
  is_favorite boolean default false,
  position integer default 0
);

create index if not exists idx_documents_parent_id on public.documents (parent_id);
create index if not exists idx_documents_position on public.documents (position);

create table if not exists public.agent_sessions (
  id uuid primary key default gen_random_uuid(),
  bug_id text not null,
  source text not null,
  status text not null default 'draft',
  model text not null default '',
  report_doc_id uuid,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create table if not exists public.bugs_cache (
  id text primary key,
  title text not null,
  status text,
  severity text,
  assignee text,
  url text,
  source text default 'jira',
  synced_at timestamptz default now(),
  sprint text not null default 'Sin sprint'
);

create table if not exists public.jira_cache (
  id text primary key,
  title text not null default '',
  status text not null default '',
  severity text not null default 'Medium',
  assignee text not null default 'Sin asignar',
  url text not null default '',
  issue_type text not null default 'Bug',
  synced_at timestamptz not null default now()
);

create table if not exists public.bug_associations (
  id uuid primary key default gen_random_uuid(),
  bug_id text not null,
  test_plan_id uuid,
  test_case_id uuid,
  created_by uuid,
  created_at timestamptz default now()
);

create table if not exists public.bug_testcases (
  id uuid primary key default gen_random_uuid(),
  bug_id text not null,
  test_case_id uuid,
  created_by uuid,
  created_at timestamptz default now()
);

create table if not exists public.bug_tc_executions (
  id uuid primary key default gen_random_uuid(),
  bug_id text not null,
  test_case_id uuid,
  environment text default 'sandbox',
  result text,
  notes text,
  evidence_url text,
  executed_by uuid,
  executed_at timestamptz default now()
);

create table if not exists public.bug_verifications (
  id uuid primary key default gen_random_uuid(),
  bug_id text not null,
  test_plan_id uuid,
  test_case_id uuid,
  environment text default 'sandbox',
  result text default 'pending',
  notes text,
  evidence_url text,
  executed_by uuid,
  executed_at timestamptz,
  created_at timestamptz default now()
);

create table if not exists public.generated_pnrs (
  id uuid primary key default gen_random_uuid(),
  pnr_code text,
  status text not null default 'generating',
  route_type text not null default 'direct',
  trip_type text not null default 'round_trip',
  pax_profile text not null,
  adt integer not null default 1,
  chd integer not null default 0,
  inf integer not null default 0,
  cabin text not null default 'economy',
  fare_family text not null default 'comfort',
  flight_option text not null default 'cheapest',
  data_profile text not null default 'valid_ascii',
  seat_strategy text not null default 'skip',
  ancillary_strategy text not null default 'none',
  payment_method text not null default 'card',
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  origin text,
  destination text,
  outbound_date text,
  inbound_date text,
  booking_id text,
  duration_ms integer
);

-- 3. RLS
alter table public.allowed_domains enable row level security;
alter table public.bug_associations enable row level security;
alter table public.bug_tc_executions enable row level security;
alter table public.bug_testcases enable row level security;
alter table public.bug_verifications enable row level security;
alter table public.bugs_cache enable row level security;
alter table public.documents enable row level security;
alter table public.generated_pnrs enable row level security;
alter table public.jira_cache enable row level security;
alter table public.modules enable row level security;
alter table public.plan_executions enable row level security;
alter table public.test_cases enable row level security;
alter table public.test_executions enable row level security;
alter table public.test_plan_cases enable row level security;
alter table public.test_plans enable row level security;

-- 4. POLICIES
drop policy if exists "allowed_domains_read" on public.allowed_domains;
create policy "allowed_domains_read" on public.allowed_domains
  for select using (true);

drop policy if exists "bug_associations_all" on public.bug_associations;
create policy "bug_associations_all" on public.bug_associations
  for all using (auth.uid() is not null) with check (auth.uid() is not null);

drop policy if exists "bug_tc_executions_all" on public.bug_tc_executions;
create policy "bug_tc_executions_all" on public.bug_tc_executions
  for all using (auth.uid() is not null);

drop policy if exists "bug_testcases_all" on public.bug_testcases;
create policy "bug_testcases_all" on public.bug_testcases
  for all using (auth.uid() is not null);

drop policy if exists "bug_verifications_all" on public.bug_verifications;
create policy "bug_verifications_all" on public.bug_verifications
  for all using (auth.uid() is not null) with check (auth.uid() is not null);

drop policy if exists "Escribir bugs autenticado" on public.bugs_cache;
create policy "Escribir bugs autenticado" on public.bugs_cache
  for all using (auth.uid() is not null);

drop policy if exists "Leer bugs autenticado" on public.bugs_cache;
create policy "Leer bugs autenticado" on public.bugs_cache
  for select using (auth.uid() is not null);

drop policy if exists "documents_all" on public.documents;
create policy "documents_all" on public.documents
  for all using (auth.uid() is not null) with check (auth.uid() is not null);

drop policy if exists "pnrs_insert_authenticated" on public.generated_pnrs;
create policy "pnrs_insert_authenticated" on public.generated_pnrs
  for insert with check (auth.role() = 'authenticated');

drop policy if exists "pnrs_select_authenticated" on public.generated_pnrs;
create policy "pnrs_select_authenticated" on public.generated_pnrs
  for select using (auth.role() = 'authenticated');

drop policy if exists "pnrs_update_authenticated" on public.generated_pnrs;
create policy "pnrs_update_authenticated" on public.generated_pnrs
  for update using (auth.role() = 'authenticated');

drop policy if exists "jira_cache_insert" on public.jira_cache;
create policy "jira_cache_insert" on public.jira_cache
  for insert with check (auth.role() = 'authenticated');

drop policy if exists "jira_cache_select" on public.jira_cache;
create policy "jira_cache_select" on public.jira_cache
  for select using (true);

drop policy if exists "jira_cache_update" on public.jira_cache;
create policy "jira_cache_update" on public.jira_cache
  for update using (auth.role() = 'authenticated');

drop policy if exists "modules_delete_authenticated" on public.modules;
create policy "modules_delete_authenticated" on public.modules
  for delete using (auth.role() = 'authenticated');

drop policy if exists "modules_insert_authenticated" on public.modules;
create policy "modules_insert_authenticated" on public.modules
  for insert with check (auth.role() = 'authenticated');

drop policy if exists "modules_select_authenticated" on public.modules;
create policy "modules_select_authenticated" on public.modules
  for select using (auth.role() = 'authenticated');

drop policy if exists "modules_update_authenticated" on public.modules;
create policy "modules_update_authenticated" on public.modules
  for update using (auth.role() = 'authenticated');

drop policy if exists "plan_executions_all" on public.plan_executions;
create policy "plan_executions_all" on public.plan_executions
  for all using (auth.uid() is not null) with check (auth.uid() is not null);

drop policy if exists "test_cases_all" on public.test_cases;
create policy "test_cases_all" on public.test_cases
  for all using (auth.uid() is not null) with check (auth.uid() is not null);

drop policy if exists "test_executions_all" on public.test_executions;
create policy "test_executions_all" on public.test_executions
  for all using (auth.uid() is not null) with check (auth.uid() is not null);

drop policy if exists "test_plan_cases_all" on public.test_plan_cases;
create policy "test_plan_cases_all" on public.test_plan_cases
  for all using (auth.uid() is not null) with check (auth.uid() is not null);

drop policy if exists "test_plans_all" on public.test_plans;
create policy "test_plans_all" on public.test_plans
  for all using (auth.uid() is not null) with check (auth.uid() is not null);
