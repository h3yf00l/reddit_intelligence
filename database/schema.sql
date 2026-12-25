-- Run this in Supabase SQL Editor. All user-owned records are protected by RLS.
create extension if not exists pgcrypto;

create table if not exists public.subreddits (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 2 and 21),
  display_name text,
  created_at timestamptz not null default now(),
  constraint subreddits_owner_name_key unique (owner_id, name)
);

create table if not exists public.scans (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  subreddit_id uuid not null references public.subreddits(id) on delete cascade,
  status text not null default 'queued' check (status in ('queued','running','completed','failed')),
  provider_mode text not null default 'synthetic_demo',
  requested_post_limit integer not null check (requested_post_limit between 10 and 1000),
  posts_collected integer not null default 0,
  unique_authors integer not null default 0,
  statistics jsonb not null default '{}'::jsonb,
  started_at timestamptz,
  completed_at timestamptz,
  error_message text,
  created_at timestamptz not null default now()
);

create table if not exists public.author_snapshots (
  id uuid primary key default gen_random_uuid(),
  scan_id uuid not null references public.scans(id) on delete cascade,
  username text not null,
  account_age_days integer check (account_age_days is null or account_age_days >= 0),
  post_karma integer,
  comment_karma integer,
  combined_karma integer,
  synthetic boolean not null default false,
  captured_at timestamptz not null default now(),
  unique (scan_id, username)
);

-- Upgrade existing Phase 1 tables in-place. Old demo rows remain unowned and are not exposed to users.
alter table public.subreddits add column if not exists owner_id uuid references auth.users(id) on delete cascade;
alter table public.scans add column if not exists owner_id uuid references auth.users(id) on delete cascade;
alter table public.scans add column if not exists error_message text;
alter table public.subreddits drop constraint if exists subreddits_name_key;
alter table public.subreddits drop constraint if exists subreddits_owner_name_key;
alter table public.subreddits add constraint subreddits_owner_name_key unique (owner_id, name);

create index if not exists scans_owner_created_idx on public.scans(owner_id, created_at desc);
create index if not exists scans_subreddit_created_idx on public.scans(subreddit_id, created_at desc);
create index if not exists author_snapshots_scan_idx on public.author_snapshots(scan_id);

alter table public.subreddits enable row level security;
alter table public.scans enable row level security;
alter table public.author_snapshots enable row level security;

drop policy if exists "Users can view their own subreddits" on public.subreddits;
create policy "Users can view their own subreddits" on public.subreddits
  for select to authenticated using (owner_id = (select auth.uid()));
drop policy if exists "Users can insert their own subreddits" on public.subreddits;
create policy "Users can insert their own subreddits" on public.subreddits
  for insert to authenticated with check (owner_id = (select auth.uid()));
drop policy if exists "Users can update their own subreddits" on public.subreddits;
create policy "Users can update their own subreddits" on public.subreddits
  for update to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
drop policy if exists "Users can delete their own subreddits" on public.subreddits;
create policy "Users can delete their own subreddits" on public.subreddits
  for delete to authenticated using (owner_id = (select auth.uid()));

drop policy if exists "Users can manage their own scans" on public.scans;
create policy "Users can manage their own scans" on public.scans
  for all to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));

drop policy if exists "Users can read authors from their scans" on public.author_snapshots;
create policy "Users can read authors from their scans" on public.author_snapshots
  for select to authenticated using (
    exists (select 1 from public.scans s where s.id = scan_id and s.owner_id = (select auth.uid()))
  );
drop policy if exists "Users can insert authors into their scans" on public.author_snapshots;
create policy "Users can insert authors into their scans" on public.author_snapshots
  for insert to authenticated with check (
    exists (select 1 from public.scans s where s.id = scan_id and s.owner_id = (select auth.uid()))
  );
drop policy if exists "Users can delete authors from their scans" on public.author_snapshots;
create policy "Users can delete authors from their scans" on public.author_snapshots
  for delete to authenticated using (
    exists (select 1 from public.scans s where s.id = scan_id and s.owner_id = (select auth.uid()))
  );

grant select, insert, update, delete on public.subreddits, public.scans to authenticated;
grant select, insert, delete on public.author_snapshots to authenticated;
