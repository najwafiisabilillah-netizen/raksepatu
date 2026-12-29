-- Run this entire script in Supabase SQL Editor.
create extension if not exists pgcrypto;

create table if not exists public.rack_status (
  rack_id text primary key check (rack_id ~ '^RAK-[0-9]{2}$'),
  temperature double precision,
  humidity double precision check (humidity between 0 and 100),
  door_closed boolean not null default false,
  locked boolean not null default false,
  drying boolean not null default false,
  uv boolean not null default false,
  uv_interlock_ready boolean not null default false,
  shoe_dry boolean not null default false,
  dry_elapsed integer not null default 0,
  heater_elapsed integer not null default 0,
  dry_eta integer not null default -1,
  mode text not null default 'DRY' check (mode in ('DRY','STORE')),
  updated_at timestamptz not null default now()
);

create table if not exists public.humidity_history (
  id bigint generated always as identity primary key,
  rack_id text not null references public.rack_status(rack_id) on delete cascade,
  humidity double precision not null check (humidity between 0 and 100),
  temperature double precision,
  recorded_at timestamptz not null default now()
);
create index if not exists humidity_history_rack_time on public.humidity_history(rack_id, recorded_at desc);

create table if not exists public.access_tokens (
  id uuid primary key default gen_random_uuid(),
  rack_id text not null check (rack_id ~ '^RAK-[0-9]{2}$'),
  token text not null,
  purpose text not null default 'MANUAL',
  used boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists access_tokens_active on public.access_tokens(rack_id, used, created_at desc);

create table if not exists public.device_commands (
  id uuid primary key default gen_random_uuid(),
  rack_id text not null check (rack_id ~ '^RAK-[0-9]{2}$'),
  command_id uuid not null unique,
  command_type text not null check (command_type in ('UNLOCK','LOCK','MODE')),
  payload jsonb not null default '{}'::jsonb,
  acknowledged boolean not null default false,
  created_at timestamptz not null default now(),
  acknowledged_at timestamptz
);
create index if not exists device_commands_pending on public.device_commands(rack_id, acknowledged, created_at desc);

-- Browser clients must never access these tables directly in this starter.
-- All database operations go through Next.js server routes using service_role / secret key.
alter table public.rack_status enable row level security;
alter table public.humidity_history enable row level security;
alter table public.access_tokens enable row level security;
alter table public.device_commands enable row level security;

-- Explicitly grant server-side access to service_role (needed on newer Supabase
-- projects where automatic Data API default grants are disabled).
grant usage on schema public to service_role;
grant select, insert, update, delete on table
  public.rack_status,
  public.humidity_history,
  public.access_tokens,
  public.device_commands
to service_role;
grant usage, select on all sequences in schema public to service_role;

-- Enable Supabase Realtime idempotently for telemetry tables only.
-- Do NOT publish access_tokens or device_commands to public realtime clients.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'rack_status'
  ) then
    execute 'alter publication supabase_realtime add table public.rack_status';
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'humidity_history'
  ) then
    execute 'alter publication supabase_realtime add table public.humidity_history';
  end if;
end
$$;
