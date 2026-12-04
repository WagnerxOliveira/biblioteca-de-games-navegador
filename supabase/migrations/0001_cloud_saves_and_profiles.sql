-- ============================================================================
-- BIBLIOTECA DE GAMES NAVEGADOR — CLOUD SAVES & PLAYER PROFILES (PostgreSQL + RLS)
-- Compatible with Supabase PostgreSQL (Auth `auth.uid()`) & Neon RLS
-- ============================================================================

create extension if not exists "pgcrypto";

-- 1. Save States, SRAM (.srm), GBA Flash 128KB & PS1/PS2 Memory Cards (.mcr / .ps2)
create table if not exists public.player_save_slots (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  slot_key text not null,
  game_id text not null,
  console_id text not null check (
    console_id in (
      'nes','snes','gba','ps1','ps2','n64','megadrive','gbc','nds','psp','atari2600','arcade'
    )
  ),
  slot_index smallint not null check (slot_index between 0 and 15),
  save_kind text not null check (save_kind in ('state','sram','flash128k','memcard')),
  label text not null default 'Slot 1',
  byte_length integer not null check (byte_length > 0 and byte_length <= 33554432),
  checksum_sha256 char(64) not null,
  screenshot_data_url text,
  payload_base64 text not null,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (user_id, game_id, slot_index, save_kind)
);

create index if not exists idx_player_save_slots_user_game
  on public.player_save_slots (user_id, game_id, updated_at desc);

-- 2. Favorites, "Continue Playing" History & Total Playtime
create table if not exists public.player_library_state (
  user_id uuid not null references auth.users(id) on delete cascade,
  game_id text not null,
  console_id text not null,
  title text not null,
  cover_url text not null default '',
  is_favorite boolean not null default false,
  total_seconds_played integer not null default 0 check (total_seconds_played >= 0),
  last_played_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, game_id)
);

create index if not exists idx_player_library_state_recent
  on public.player_library_state (user_id, last_played_at desc);

-- 3. Custom Controller & Guitar Hero 5-Fret Profiles
create table if not exists public.player_controller_profiles (
  user_id uuid not null references auth.users(id) on delete cascade,
  profile_id text not null,
  name text not null,
  console_id text not null,
  preset_kind text not null check (preset_kind in ('standard','guitar-hero','custom')),
  keyboard_map jsonb not null default '{}'::jsonb,
  gamepad_map jsonb not null default '{}'::jsonb,
  touch_scale numeric(3,2) not null default 1.00 check (touch_scale between 0.60 and 1.60),
  touch_opacity numeric(3,2) not null default 0.85 check (touch_opacity between 0.20 and 1.00),
  haptics_enabled boolean not null default true,
  updated_at timestamptz not null default now(),
  primary key (user_id, profile_id)
);

-- ============================================================================
-- STRICT ZERO-TRUST ROW-LEVEL SECURITY (RLS)
-- ============================================================================

alter table public.player_save_slots enable row level security;
alter table public.player_library_state enable row level security;
alter table public.player_controller_profiles enable row level security;

-- Policies for player_save_slots
drop policy if exists "Users read own save slots" on public.player_save_slots;
create policy "Users read own save slots"
  on public.player_save_slots for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Users insert own save slots" on public.player_save_slots;
create policy "Users insert own save slots"
  on public.player_save_slots for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "Users update own save slots" on public.player_save_slots;
create policy "Users update own save slots"
  on public.player_save_slots for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users delete own save slots" on public.player_save_slots;
create policy "Users delete own save slots"
  on public.player_save_slots for delete
  to authenticated
  using (auth.uid() = user_id);

-- Policies for player_library_state
drop policy if exists "Users manage own library state" on public.player_library_state;
create policy "Users manage own library state"
  on public.player_library_state for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- Policies for player_controller_profiles
drop policy if exists "Users manage own controller profiles" on public.player_controller_profiles;
create policy "Users manage own controller profiles"
  on public.player_controller_profiles for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
