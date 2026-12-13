-- Pick'em leagues slice 1: private NFL leagues on the existing account system.
-- Apply to USER_DB: wrangler d1 migrations apply USER_DB --remote
-- Entry fees and prizes deliberately have no columns or tables here: SportStrata
-- hosts the sheet and standings, never the pot.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS leagues (
    id              TEXT PRIMARY KEY,
    name            TEXT NOT NULL,
    commissioner_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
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
    joined_at    INTEGER NOT NULL,
    PRIMARY KEY (league_id, user_id)
);

-- One canonical game row shared by every league. season_type distinguishes
-- regular-season week numbers from postseason rounds (playoff-pool ready).
-- spread_home is the home team's spread (negative = home favored), frozen at
-- first sync; later syncs update kickoff/status/scores but never the spread.
CREATE TABLE IF NOT EXISTS pickem_games (
    id             TEXT PRIMARY KEY,
    sport          TEXT NOT NULL DEFAULT 'nfl' CHECK (sport = 'nfl'),
    season         INTEGER NOT NULL,
    season_type    INTEGER NOT NULL CHECK (season_type IN (1, 2, 3)),
    week           INTEGER NOT NULL,
    home_team      TEXT NOT NULL,
    away_team      TEXT NOT NULL,
    home_name      TEXT,
    away_name      TEXT,
    kickoff_at     INTEGER NOT NULL,
    spread_home    REAL,
    spread_details TEXT,
    home_score     INTEGER,
    away_score     INTEGER,
    status         TEXT NOT NULL DEFAULT 'scheduled',
    source         TEXT NOT NULL DEFAULT 'espn-scoreboard',
    synced_at      INTEGER NOT NULL,
    graded_at      INTEGER
);

CREATE TABLE IF NOT EXISTS picks (
    league_id  TEXT NOT NULL,
    user_id    TEXT NOT NULL,
    game_id    TEXT NOT NULL REFERENCES pickem_games(id) ON DELETE CASCADE,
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
    game_id    TEXT NOT NULL REFERENCES pickem_games(id) ON DELETE CASCADE,
    action     TEXT NOT NULL CHECK (action IN ('create', 'update')),
    old_value  TEXT,
    new_value  TEXT NOT NULL,
    at         INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_league_members_user ON league_members(user_id, joined_at DESC);
CREATE INDEX IF NOT EXISTS idx_pickem_games_week ON pickem_games(sport, season, season_type, week, kickoff_at);
CREATE INDEX IF NOT EXISTS idx_pickem_games_status ON pickem_games(status, kickoff_at);
CREATE INDEX IF NOT EXISTS idx_picks_league_game ON picks(league_id, game_id);
CREATE INDEX IF NOT EXISTS idx_picks_league_user ON picks(league_id, user_id);
CREATE INDEX IF NOT EXISTS idx_pick_audit_league_at ON pick_audit(league_id, at DESC);
