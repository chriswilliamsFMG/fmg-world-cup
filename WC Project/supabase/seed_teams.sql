-- ============================================================
-- TEAMS SEED DATA
-- Edit this list to match your actual 48-team World Cup field
-- and tier assignments (16 high / 16 medium / 16 low).
--
-- sportsdb_id: look these up at thesportsdb.com once the
-- World Cup event/teams are listed, so score-matching works.
-- You can leave them NULL and fill in later — the app will
-- still work for drafting; only live score-matching needs them.
-- ============================================================

insert into teams (name, tier, sportsdb_id) values
-- HIGH TIER (16)
('Argentina', 'high', null),
('France', 'high', null),
('Brazil', 'high', null),
('England', 'high', null),
('Spain', 'high', null),
('Portugal', 'high', null),
('Netherlands', 'high', null),
('Germany', 'high', null),
('Belgium', 'high', null),
('Italy', 'high', null),
('Croatia', 'high', null),
('Uruguay', 'high', null),
('USA', 'high', null),
('Mexico', 'high', null),
('Colombia', 'high', null),
('Morocco', 'high', null),

-- MEDIUM TIER (16)
('Switzerland', 'medium', null),
('Japan', 'medium', null),
('Senegal', 'medium', null),
('Denmark', 'medium', null),
('Canada', 'medium', null),
('Ecuador', 'medium', null),
('South Korea', 'medium', null),
('Austria', 'medium', null),
('Iran', 'medium', null),
('Australia', 'medium', null),
('Serbia', 'medium', null),
('Poland', 'medium', null),
('Wales', 'medium', null),
('Tunisia', 'medium', null),
('Ghana', 'medium', null),
('Nigeria', 'medium', null),

-- LOW TIER (16)
('Costa Rica', 'low', null),
('Saudi Arabia', 'low', null),
('Qatar', 'low', null),
('Panama', 'low', null),
('Jamaica', 'low', null),
('New Zealand', 'low', null),
('Jordan', 'low', null),
('Uzbekistan', 'low', null),
('Curacao', 'low', null),
('Cape Verde', 'low', null),
('Haiti', 'low', null),
('South Africa', 'low', null),
('Egypt', 'low', null),
('Algeria', 'low', null),
('Ivory Coast', 'low', null),
('Paraguay', 'low', null);

-- IMPORTANT: This must total exactly 48 teams (16 per tier) to match
-- the actual World Cup field. Update names/tiers once qualification
-- is finalized (after March 2026 playoffs).
