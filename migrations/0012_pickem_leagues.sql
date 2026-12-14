-- Pick'em leagues slice 1: private NFL leagues on the existing account system.
-- Apply per docs/pickem-leagues.md rollout order (D1 dashboard console +
-- d1_migrations row). Do NOT use `wrangler d1 migrations apply --remote`
-- unless 0001-0011 are confirmed recorded there: replaying 0002 drops
-- follows, preferences and audit_log.
-- Entry fees and prizes deliberately have no columns or tables here: SportStrata
-- hosts the sheet and standings, never the pot.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS leagues (
    id              TEXT PRIMARY KEY,
    name            TEXT NOT NULL,
    -- Nullable + SET NULL: deleting the commissioner's account must never
    -- cascade-delete the league or other members' picks. The delete endpoint
    -- transfers commissionership to the earliest remaining member first
    -- (functions/api/me.js); SET NULL is the backstop for any other path.
    commissioner_id TEXT REFERENCES user(id) ON DELETE SET NULL,
    sport           TEXT NOT NULL DEFAULT 'nfl' CHECK (sport = 'nfl'),
    settings        TEXT NOT NULL DEFAULT '{}',
    invite_code     TEXT NOT NULL UNIQUE,
    season          INTEGER NOT NULL,
    created_at      INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS league_members (
    league_id    TEXT NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
    user_id      TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
    display_name TEXT NOT NULL,
    role         TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('commissioner', 'member')),
    -- Super Bowl total-points tiebreaker guess (playoff pools); NULL = no guess.
    tiebreaker_total INTEGER CHECK (tiebreaker_total IS NULL OR (tiebreaker_total >= 0 AND tiebreaker_total <= 200)),
    joined_at    INTEGER NOT NULL,
    -- Commissioner removal (review item 12): the row, picks and audit stay;
    -- only active membership ends. Deleting the row would cascade picks.
    removed_at   INTEGER,
    removed_by   TEXT,
    PRIMARY KEY (league_id, user_id)
);

-- One canonical game row shared by every league, synced from nflverse
-- schedules/games.csv.gz (ESPN refuses Cloudflare, D-176). id is the stable
-- nflverse game_id; espn_id is carried for cross-reference. season_type
-- distinguishes regular-season week numbers from postseason rounds; round
-- (WC/DIV/CON/SB) drives playoff confidence multipliers.
-- spread_home is the home team's spread (negative = home favored; nflverse
-- spread_line has the opposite sign and is negated at sync). Before the
-- fixed weekly freeze (Wednesday noon ET, freeze_at) it is provisional and
-- updates with the market; at the freeze it locks (spread_frozen_at) and
-- never moves again. ATS picks open only once a line is frozen.
CREATE TABLE IF NOT EXISTS pickem_games (
    id             TEXT PRIMARY KEY,
    espn_id        TEXT,
    sport          TEXT NOT NULL DEFAULT 'nfl' CHECK (sport = 'nfl'),
    season         INTEGER NOT NULL,
    season_type    INTEGER NOT NULL CHECK (season_type IN (1, 2, 3)),
    week           INTEGER NOT NULL,
    round          TEXT CHECK (round IS NULL OR round IN ('WC', 'DIV', 'CON', 'SB')),
    home_team      TEXT NOT NULL,
    away_team      TEXT NOT NULL,
    home_name      TEXT,
    away_name      TEXT,
    kickoff_at     INTEGER NOT NULL,
    spread_home    REAL,
    spread_details TEXT,
    freeze_at      INTEGER,
    spread_frozen_at INTEGER,
    home_score     INTEGER,
    away_score     INTEGER,
    status         TEXT NOT NULL DEFAULT 'scheduled',
    source         TEXT NOT NULL DEFAULT 'nflverse',
    synced_at      INTEGER NOT NULL,
    graded_at      INTEGER
);

CREATE TABLE IF NOT EXISTS picks (
    league_id  TEXT NOT NULL,
    user_id    TEXT NOT NULL,
    game_id    TEXT NOT NULL REFERENCES pickem_games(id) ON DELETE CASCADE,
    -- Denormalized from pickem_games so confidence uniqueness within a week
    -- is enforceable by a unique index at write time (concurrent submissions
    -- cannot both store the same value; review item 2).
    season     INTEGER NOT NULL,
    season_type INTEGER NOT NULL,
    week       INTEGER NOT NULL,
    selection  TEXT NOT NULL CHECK (selection IN ('home', 'away')),
    confidence INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    result     TEXT CHECK (result IN ('win', 'loss', 'push')),
    points     REAL,
    PRIMARY KEY (league_id, user_id, game_id),
    FOREIGN KEY (league_id, user_id) REFERENCES league_members(league_id, user_id) ON DELETE CASCADE
);

-- Append-only evidence for every accepted pick creation/change. Application
-- code only inserts here; no update/delete path is exposed.
CREATE TABLE IF NOT EXISTS pick_audit (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    league_id  TEXT NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
    user_id    TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
    -- NULL game_id only for tiebreaker-guess entries (the Super Bowl row may
    -- not exist in nflverse yet when the guess is made).
    game_id    TEXT REFERENCES pickem_games(id) ON DELETE CASCADE,
    action     TEXT NOT NULL CHECK (action IN ('create', 'update', 'tiebreaker', 'member_removed', 'member_rejoined')),
    old_value  TEXT,
    new_value  TEXT NOT NULL,
    at         INTEGER NOT NULL
);

-- One row: conditional-fetch validators + last sync outcome. Parsing runs
-- in GitHub Actions (free-tier CPU, D-248); the workflow reads validators
-- from the grade endpoint and POSTs a small payload back. Written only when
-- validators/error state change or the last-checked timestamp is an hour
-- stale, so a no-change sync writes zero game/pick rows (D1 free tier:
-- 100k rows written/day shared with sign-in).
CREATE TABLE IF NOT EXISTS pickem_sync_state (
    id            INTEGER PRIMARY KEY CHECK (id = 1),
    season        INTEGER,
    etag          TEXT,
    last_modified TEXT,
    last_fetch_at INTEGER,
    last_checked_at INTEGER,
    last_error    TEXT,
    last_error_at INTEGER,
    last_skipped  TEXT,
    last_skipped_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_league_members_user ON league_members(user_id, joined_at DESC);
CREATE INDEX IF NOT EXISTS idx_pickem_games_week ON pickem_games(sport, season, season_type, week, kickoff_at);
CREATE INDEX IF NOT EXISTS idx_pickem_games_status ON pickem_games(status, kickoff_at);
CREATE INDEX IF NOT EXISTS idx_picks_league_game ON picks(league_id, game_id);
CREATE INDEX IF NOT EXISTS idx_picks_league_user ON picks(league_id, user_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_league_members_display_name
    ON league_members(league_id, display_name COLLATE NOCASE)
    WHERE removed_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_picks_confidence_unique
    ON picks(league_id, user_id, season, season_type, week, confidence)
    WHERE confidence IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_pick_audit_league_at ON pick_audit(league_id, at DESC);
