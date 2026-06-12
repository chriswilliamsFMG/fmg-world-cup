// ============================================================
// update_scores.js
//
// Fetches World Cup results from TheSportsDB and writes them
// into the Supabase `matches` table. A database trigger then
// automatically computes and stores points (see schema.sql).
//
// Required environment variables (set as GitHub Actions secrets):
//   SUPABASE_URL              - your Supabase project URL
//   SUPABASE_SERVICE_ROLE_KEY - service role key (bypasses RLS)
//   SPORTSDB_API_KEY          - TheSportsDB API key (free tier: "3" for test)
//   SPORTSDB_LEAGUE_ID        - TheSportsDB league id for the World Cup
//
// TheSportsDB free tier docs: https://www.thesportsdb.com/free_sports_api
// ============================================================

import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const SPORTSDB_API_KEY = process.env.SPORTSDB_API_KEY || '3'; // "3" is TheSportsDB's public test key
const SPORTSDB_LEAGUE_ID = process.env.SPORTSDB_LEAGUE_ID;

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY || !SPORTSDB_LEAGUE_ID) {
  console.error('Missing required environment variables. See header comments for the list.');
  process.exit(1);
}

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

// TheSportsDB endpoint for all events in a league/season.
// Adjust SEASON to match the World Cup year (e.g. "2026").
const SEASON = process.env.SPORTSDB_SEASON || '2026';
const EVENTS_URL = `https://www.thesportsdb.com/api/v1/json/${SPORTSDB_API_KEY}/eventsseason.php?id=${SPORTSDB_LEAGUE_ID}&s=${SEASON}`;

async function main() {
  console.log(`Fetching events from: ${EVENTS_URL}`);
  const res = await fetch(EVENTS_URL);
  if (!res.ok) {
    throw new Error(`TheSportsDB request failed: ${res.status} ${res.statusText}`);
  }
  const data = await res.json();
  const events = data.events || [];
  console.log(`Fetched ${events.length} events.`);

  // Build a lookup of our local teams by sportsdb_id and by name (fallback)
  const { data: teams, error: teamsError } = await supabase.from('teams').select('*');
  if (teamsError) throw teamsError;

  const teamByExternalId = new Map();
  const teamByName = new Map();
  for (const t of teams) {
    if (t.sportsdb_id) teamByExternalId.set(String(t.sportsdb_id), t);
    teamByName.set(normalizeName(t.name), t);
  }

  let upserts = 0;
  let skipped = 0;

  for (const ev of events) {
    const homeTeam = teamByExternalId.get(String(ev.idHomeTeam)) || teamByName.get(normalizeName(ev.strHomeTeam));
    const awayTeam = teamByExternalId.get(String(ev.idAwayTeam)) || teamByName.get(normalizeName(ev.strAwayTeam));

    if (!homeTeam || !awayTeam) {
      skipped++;
      continue; // not a team in our drafted pool — ignore
    }

    const homeScore = ev.intHomeScore !== null && ev.intHomeScore !== '' ? Number(ev.intHomeScore) : null;
    const awayScore = ev.intAwayScore !== null && ev.intAwayScore !== '' ? Number(ev.intAwayScore) : null;

    // TheSportsDB marks finished matches with strStatus "Match Finished" or similar.
    // Fall back to "scores present" as a finished indicator.
    const isFinished =
      (ev.strStatus && /finished|ft\b/i.test(ev.strStatus)) ||
      (homeScore !== null && awayScore !== null && ev.strStatus !== 'Not Started');

    const row = {
      sportsdb_event_id: String(ev.idEvent),
      home_team_id: homeTeam.id,
      away_team_id: awayTeam.id,
      home_score: homeScore,
      away_score: awayScore,
      status: isFinished ? 'finished' : 'scheduled',
      match_date: ev.strTimestamp || ev.dateEvent || null
    };

    const { error } = await supabase
      .from('matches')
      .upsert(row, { onConflict: 'sportsdb_event_id' });

    if (error) {
      console.error(`Failed to upsert event ${ev.idEvent}:`, error.message);
    } else {
      upserts++;
    }
  }

  console.log(`Upserted ${upserts} matches involving drafted teams. Skipped ${skipped} (teams not in pool).`);
  console.log('Point calculation runs automatically via the database trigger on matches.');
}

function normalizeName(name) {
  return (name || '').trim().toLowerCase();
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
