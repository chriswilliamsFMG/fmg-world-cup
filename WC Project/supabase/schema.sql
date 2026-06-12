-- ============================================================
-- World Cup Pick'em League - Database Schema
-- Run this in the Supabase SQL Editor (Project > SQL Editor > New query)
-- ============================================================

-- ------------------------------------------------------------
-- TEAMS
-- All 48 World Cup teams, assigned to a strata (tier)
-- tier: 'high', 'medium', 'low'
-- ------------------------------------------------------------
create table teams (
  id serial primary key,
  name text not null unique,
  tier text not null check (tier in ('high', 'medium', 'low')),
  sportsdb_id text, -- TheSportsDB team id, used to match results
  draft_count int not null default 0 -- how many times drafted (max 2)
);

-- ------------------------------------------------------------
-- PROFILES
-- One row per participant. Linked to Supabase auth.users.
-- ------------------------------------------------------------
create table profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  team_name text not null unique, -- the fantasy team name they choose
  display_name text not null,
  draft_position int unique, -- 1-26, order in the draft (assigned by admin)
  is_admin boolean not null default false,
  created_at timestamptz not null default now()
);

-- ------------------------------------------------------------
-- PICKS
-- Records each draft selection.
-- A participant ends up with exactly 3 picks: one per tier.
-- ------------------------------------------------------------
create table picks (
  id serial primary key,
  profile_id uuid not null references profiles(id) on delete cascade,
  team_id int not null references teams(id),
  tier text not null check (tier in ('high', 'medium', 'low')),
  pick_number int not null, -- overall sequence number in the draft (1..78)
  created_at timestamptz not null default now(),
  unique (profile_id, tier), -- one pick per tier per person
  unique (pick_number)
);

-- ------------------------------------------------------------
-- DRAFT STATE
-- Singleton row tracking whose turn it is and draft status.
-- ------------------------------------------------------------
create table draft_state (
  id int primary key default 1,
  status text not null default 'not_started' check (status in ('not_started', 'in_progress', 'paused', 'completed')),
  current_pick_number int not null default 1,
  current_round int not null default 1, -- 1, 2, or 3 (corresponds to tier order)
  round_order text[] not null default array['high','medium','low'], -- tier drafted in round 1, 2, 3
  constraint singleton check (id = 1)
);

insert into draft_state (id) values (1);

-- ------------------------------------------------------------
-- MATCHES
-- World Cup match results, pulled from TheSportsDB
-- ------------------------------------------------------------
create table matches (
  id serial primary key,
  sportsdb_event_id text unique not null,
  home_team_id int references teams(id),
  away_team_id int references teams(id),
  home_score int,
  away_score int,
  status text not null default 'scheduled' check (status in ('scheduled', 'finished')),
  match_date timestamptz,
  points_processed boolean not null default false -- whether scoring has been applied
);

-- ------------------------------------------------------------
-- SCORING EVENTS
-- One row per (profile, match) that earned points.
-- Lets us recompute / audit without double-counting.
-- ------------------------------------------------------------
create table scoring_events (
  id serial primary key,
  profile_id uuid not null references profiles(id) on delete cascade,
  match_id int not null references matches(id) on delete cascade,
  team_id int not null references teams(id),
  points numeric not null,
  created_at timestamptz not null default now(),
  unique (profile_id, match_id, team_id)
);

-- ============================================================
-- VIEWS
-- ============================================================

-- Leaderboard: total points per participant
create view leaderboard as
select
  p.id as profile_id,
  p.team_name,
  p.display_name,
  coalesce(sum(se.points), 0) as total_points
from profiles p
left join scoring_events se on se.profile_id = p.id
group by p.id, p.team_name, p.display_name
order by total_points desc;

-- Draft board: all picks with readable names
create view draft_board as
select
  pk.pick_number,
  pk.tier,
  p.team_name,
  p.display_name,
  t.name as drafted_team,
  pk.created_at
from picks pk
join profiles p on p.id = pk.profile_id
join teams t on t.id = pk.team_id
order by pk.pick_number;

-- ============================================================
-- SCORING FUNCTION
-- Computes the points a team earns for a given match result.
-- Called per (winning/losing or tied) team based on tier matchup.
-- ============================================================
create or replace function points_for_matchup(winner_tier text, loser_tier text)
returns numeric
language plpgsql
immutable
as $$
begin
  -- High beats Low = 2, High beats Medium = 4, High beats High = 6
  -- Medium beats Low = 4, Medium beats Medium = 6, Medium beats High = 8
  -- Low beats Low = 6, Low beats Medium = 8, Low beats High = 10
  if winner_tier = 'high' and loser_tier = 'low' then return 2;
  elsif winner_tier = 'high' and loser_tier = 'medium' then return 4;
  elsif winner_tier = 'high' and loser_tier = 'high' then return 6;
  elsif winner_tier = 'medium' and loser_tier = 'low' then return 4;
  elsif winner_tier = 'medium' and loser_tier = 'medium' then return 6;
  elsif winner_tier = 'medium' and loser_tier = 'high' then return 8;
  elsif winner_tier = 'low' and loser_tier = 'low' then return 6;
  elsif winner_tier = 'low' and loser_tier = 'medium' then return 8;
  elsif winner_tier = 'low' and loser_tier = 'high' then return 10;
  end if;
  return 0;
end;
$$;

-- ============================================================
-- PROCESS MATCH RESULT
-- Given a finished match, award points to whoever drafted
-- the involved teams. Handles ties (half points each, shared
-- by every drafter of both teams).
-- Idempotent: skips matches already processed.
-- ============================================================
create or replace function process_match_result(match_id_input int)
returns void
language plpgsql
as $$
declare
  m matches%rowtype;
  home_tier text;
  away_tier text;
  home_pts numeric;
  away_pts numeric;
  is_tie boolean;
  drafter record;
begin
  select * into m from matches where id = match_id_input;

  if m.status != 'finished' or m.points_processed then
    return; -- nothing to do
  end if;

  if m.home_score is null or m.away_score is null then
    return;
  end if;

  select tier into home_tier from teams where id = m.home_team_id;
  select tier into away_tier from teams where id = m.away_team_id;

  is_tie := (m.home_score = m.away_score);

  if is_tie then
    -- Each team gets half the points it WOULD get if it had won
    home_pts := points_for_matchup(home_tier, away_tier) / 2.0;
    away_pts := points_for_matchup(away_tier, home_tier) / 2.0;
  elsif m.home_score > m.away_score then
    home_pts := points_for_matchup(home_tier, away_tier);
    away_pts := 0;
  else
    away_pts := points_for_matchup(away_tier, home_tier);
    home_pts := 0;
  end if;

  -- Award points to every drafter of the home team
  if home_pts > 0 then
    for drafter in
      select profile_id from picks where team_id = m.home_team_id
    loop
      insert into scoring_events (profile_id, match_id, team_id, points)
      values (drafter.profile_id, m.id, m.home_team_id, home_pts)
      on conflict (profile_id, match_id, team_id) do update set points = excluded.points;
    end loop;
  end if;

  -- Award points to every drafter of the away team
  if away_pts > 0 then
    for drafter in
      select profile_id from picks where team_id = m.away_team_id
    loop
      insert into scoring_events (profile_id, match_id, team_id, points)
      values (drafter.profile_id, m.id, m.away_team_id, away_pts)
      on conflict (profile_id, match_id, team_id) do update set points = excluded.points;
    end loop;
  end if;

  update matches set points_processed = true where id = m.id;
end;
$$;

-- ============================================================
-- TRIGGER: auto-process when a match is marked finished
-- ============================================================
create or replace function trg_process_match()
returns trigger
language plpgsql
as $$
begin
  if new.status = 'finished' and (old.status is distinct from 'finished' or old.points_processed = false) then
    perform process_match_result(new.id);
  end if;
  return new;
end;
$$;

create trigger on_match_finished
after insert or update on matches
for each row
execute function trg_process_match();

-- ============================================================
-- DRAFT LOGIC: make_pick
-- Validates and records a draft pick, enforcing:
--  - it's the caller's turn (snake order)
--  - correct tier for this round
--  - team belongs to that tier
--  - team not already drafted twice
--  - caller hasn't already picked from this tier
-- Advances draft_state to the next pick (snake order).
-- ============================================================
create or replace function make_pick(team_id_input int)
returns void
language plpgsql
security definer
as $$
declare
  ds draft_state%rowtype;
  my_profile profiles%rowtype;
  expected_tier text;
  expected_draft_position int;
  total_participants int;
  t teams%rowtype;
  next_pick int;
  next_round int;
  position_in_round int;
begin
  select * into ds from draft_state where id = 1;
  if ds.status != 'in_progress' then
    raise exception 'Draft is not currently in progress';
  end if;

  select * into my_profile from profiles where id = auth.uid();
  if my_profile.id is null then
    raise exception 'Profile not found';
  end if;
  if my_profile.draft_position is null then
    raise exception 'You have not been assigned a draft position';
  end if;

  select count(*) into total_participants from profiles where draft_position is not null;

  -- Determine whose turn it is (snake: odd rounds 1..N, even rounds N..1)
  position_in_round := ((ds.current_pick_number - 1) % total_participants) + 1;
  if ds.current_round % 2 = 1 then
    expected_draft_position := position_in_round;
  else
    expected_draft_position := total_participants - position_in_round + 1;
  end if;

  if my_profile.draft_position != expected_draft_position then
    raise exception 'It is not your turn to pick';
  end if;

  expected_tier := ds.round_order[ds.current_round];

  -- Check team validity
  select * into t from teams where id = team_id_input;
  if t.id is null then
    raise exception 'Team not found';
  end if;
  if t.tier != expected_tier then
    raise exception 'You must draft a % tier team this round', expected_tier;
  end if;
  if t.draft_count >= 2 then
    raise exception 'This team has already been drafted twice';
  end if;

  -- Check participant hasn't already picked this tier
  if exists (select 1 from picks where profile_id = my_profile.id and tier = expected_tier) then
    raise exception 'You have already drafted a % tier team', expected_tier;
  end if;

  -- Record the pick
  insert into picks (profile_id, team_id, tier, pick_number)
  values (my_profile.id, t.id, expected_tier, ds.current_pick_number);

  update teams set draft_count = draft_count + 1 where id = t.id;

  -- Advance draft state
  next_pick := ds.current_pick_number + 1;
  next_round := ds.current_round;
  if (next_pick - 1) >= (ds.current_round * total_participants) then
    next_round := ds.current_round + 1;
  end if;

  if next_round > array_length(ds.round_order, 1) then
    update draft_state set status = 'completed', current_pick_number = next_pick, current_round = next_round where id = 1;
  else
    update draft_state set current_pick_number = next_pick, current_round = next_round where id = 1;
  end if;
end;
$$;

-- ============================================================
-- ADMIN HELPER: assign draft positions randomly to all signed-up profiles
-- Call this once everyone has signed up, then set draft_state.status = 'in_progress'
-- ============================================================
create or replace function assign_draft_positions()
returns void
language plpgsql
security definer
as $$
declare
  r record;
  pos int := 1;
begin
  -- Only admins can call this
  if not exists (select 1 from profiles where id = auth.uid() and is_admin = true) then
    raise exception 'Only admins can assign draft positions';
  end if;

  for r in select id from profiles where draft_position is null order by random()
  loop
    update profiles set draft_position = pos where id = r.id;
    pos := pos + 1;
  end loop;
end;
$$;

-- ============================================================
-- ROW LEVEL SECURITY
-- ============================================================
alter table profiles enable row level security;
alter table picks enable row level security;
alter table teams enable row level security;
alter table draft_state enable row level security;
alter table matches enable row level security;
alter table scoring_events enable row level security;

-- Everyone (including anon) can read public data
create policy "public read teams" on teams for select using (true);
create policy "public read profiles" on profiles for select using (true);
create policy "public read picks" on picks for select using (true);
create policy "public read draft_state" on draft_state for select using (true);
create policy "public read matches" on matches for select using (true);
create policy "public read scoring_events" on scoring_events for select using (true);

-- Users can insert/update their own profile
create policy "users insert own profile" on profiles for insert with check (auth.uid() = id);
create policy "users update own profile" on profiles for update using (auth.uid() = id);

-- Picks: only via make_pick() function (security definer), so no direct insert policy needed for users.
-- Admins can update teams/matches/draft_state directly via service role or admin policies:
create policy "admins manage teams" on teams for update using (
  exists (select 1 from profiles where id = auth.uid() and is_admin = true)
);
create policy "admins manage draft_state" on draft_state for update using (
  exists (select 1 from profiles where id = auth.uid() and is_admin = true)
);
create policy "admins manage matches" on matches for all using (
  exists (select 1 from profiles where id = auth.uid() and is_admin = true)
);

-- Note: the score-update script uses the SUPABASE SERVICE ROLE key (bypasses RLS),
-- so it doesn't need an admin profile policy to write match results.
