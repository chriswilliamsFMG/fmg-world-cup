# World Cup Pick'em

A draft-and-score web app for a 26-person World Cup pick'em league.
Static frontend on GitHub Pages, Supabase for auth/database, and a
scheduled GitHub Action that pulls live scores from TheSportsDB.

## How it works

- **48 teams**, split into **High / Medium / Low** tiers (16 each).
- **26 managers** sign up, choose a squad name, and get a random draft position.
- A **snake draft** (order reverses each round) runs across 3 rounds —
  each manager ends up with one team per tier.
- Each team can be drafted by **at most 2 managers**.
- When a match finishes, points are awarded automatically based on the
  tier matchup (see scoring matrix in the Rules tab). Ties split points in half.
- A **GitHub Action** runs every 30 minutes, fetches results from TheSportsDB,
  and writes them to the database — a trigger then calculates points.

---

## Setup

### 1. Create a Supabase project

1. Go to [supabase.com](https://supabase.com) and create a free project.
2. In **Project Settings > API**, note down:
   - **Project URL**
   - **anon public key**
   - **service_role key** (keep this secret!)
3. Open the **SQL Editor** and run, in order:
   - `supabase/schema.sql`
   - `supabase/seed_teams.sql` (edit team names/tiers first to match the actual 2026 field)

### 2. Configure email auth

In **Authentication > Providers**, email/password is enabled by default.
For a private league, you may want to **disable "Confirm email"** under
**Authentication > Settings** so people can sign up and play immediately,
or leave it on for extra security.

### 3. Make yourself an admin

After you sign up through the app once, run this in the SQL Editor
(replace with your email):

```sql
update profiles set is_admin = true
where id = (select id from auth.users where email = 'you@example.com');
```

### 4. Fill in `docs/config.js`

```js
const SUPABASE_URL = "https://YOUR-PROJECT-REF.supabase.co";
const SUPABASE_ANON_KEY = "YOUR-ANON-PUBLIC-KEY";
```

This key is safe to publish — Row Level Security policies control what it can do.

### 5. Enable GitHub Pages

1. Push this repo to GitHub.
2. Go to **Settings > Pages**.
3. Set **Source** to "Deploy from a branch", branch `main`, folder `/docs`.
4. Your app will be live at `https://<username>.github.io/<repo>/`.

### 6. Set up the score-update Action

In **Settings > Secrets and variables > Actions**, add these repository secrets:

| Secret | Value |
|---|---|
| `SUPABASE_URL` | Your Supabase project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | Your Supabase **service_role** key (never expose this client-side) |
| `SPORTSDB_API_KEY` | Your TheSportsDB API key (or `3` for the free test key) |
| `SPORTSDB_LEAGUE_ID` | TheSportsDB league ID for the World Cup |
| `SPORTSDB_SEASON` | Season string, e.g. `2026` |

**Finding the TheSportsDB league ID:** search
`https://www.thesportsdb.com/api/v1/json/3/search_all_leagues.php?s=Soccer`
or browse thesportsdb.com for "FIFA World Cup" and note the `idLeague` value.

**Matching teams to TheSportsDB:** for live scoring to work, each row in
the `teams` table needs the correct `sportsdb_id`. Look up team IDs via:
```
https://www.thesportsdb.com/api/v1/json/3/searchteams.php?t=Brazil
```
and update the `teams` table:
```sql
update teams set sportsdb_id = '133738' where name = 'Brazil';
```
If `sportsdb_id` is left blank, the script falls back to matching by team
name — works fine as long as names match exactly.

The workflow also has a "Run workflow" button in the **Actions** tab for
manual runs/testing.

---

## Running the draft

1. Once all 26 people have signed up, go to the **Admin** tab.
2. Click **"Randomly assign draft order"** — assigns draft positions 1–26.
3. Click **"Start draft"**.
4. Managers visit the **Draft** tab. When it's their turn, available teams
   for the current tier appear and they click to pick.
5. The draft proceeds in snake order automatically: Round 1 goes 1→26,
   Round 2 goes 26→1, Round 3 goes 1→26.
6. Use **Pause/resume** if you need to stop mid-draft (e.g., overnight).

---

## Editing teams / tiers

Edit `supabase/seed_teams.sql` before running it, or update the `teams`
table directly in the Supabase dashboard / SQL editor once qualification
is finalized. Each tier must have exactly 16 teams for the draft math to
work as described (3 rounds × 26 picks per tier... actually only 26 of
the 16 — note below).

> **Note on tier sizes vs. participants:** with 16 teams per tier and 26
> managers each drafting one team per tier, and each team draftable twice,
> a tier can supply at most 32 picks (16 × 2) — comfortably covering 26.
> The `make_pick` function enforces the "max 2 drafts per team" rule
> automatically, so the math works out without further configuration.

---

## Local development

This is a static site — no build step. To preview locally:

```bash
cd docs
python3 -m http.server 8080
```

Then open `http://localhost:8080`. Note: Supabase auth typically requires
`http://localhost` to be added to **Authentication > URL Configuration >
Redirect URLs** in your Supabase project.

---

## File structure

```
docs/                  → GitHub Pages site (frontend)
  index.html
  styles.css
  app.js
  config.js            → your Supabase keys (edit this)
supabase/
  schema.sql           → run first in Supabase SQL editor
  seed_teams.sql        → edit & run second
scripts/
  update_scores.js     → score-fetch script run by GitHub Actions
  package.json
.github/workflows/
  update-scores.yml    → scheduled job (every 30 min)
```
