-- The position shown on the live-stream page (/live/): opened, moved and closed from the desk by the
-- owner, read by the public /api/live/position. One open position at a time.
CREATE TABLE live_positions (
  id TEXT PRIMARY KEY,
  market TEXT NOT NULL CHECK(market IN ('btc','eth','sol','xau')),
  side TEXT NOT NULL CHECK(side IN ('long','short')),
  entry REAL NOT NULL,
  -- The stop at entry: the distance to it is 1R for the whole trade, however the stop moves later.
  stop REAL NOT NULL,
  current_stop REAL NOT NULL,
  targets TEXT NOT NULL DEFAULT '[]',
  stop_moves TEXT NOT NULL DEFAULT '[]',
  note TEXT NOT NULL DEFAULT '',
  opened_at TEXT NOT NULL,
  opened_by TEXT NOT NULL,
  closed_at TEXT,
  exit_price REAL,
  r REAL
);
CREATE INDEX live_positions_opened ON live_positions(opened_at);
CREATE INDEX live_positions_open ON live_positions(opened_at) WHERE closed_at IS NULL;
