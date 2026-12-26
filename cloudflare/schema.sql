CREATE TABLE IF NOT EXISTS content (
  id INTEGER PRIMARY KEY CHECK (id = 1), body TEXT NOT NULL, revision TEXT NOT NULL, save_id TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS files (
  id TEXT PRIMARY KEY, path TEXT NOT NULL, size INTEGER NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('staged', 'live', 'dropped')), created INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS files_live_path ON files (path) WHERE state = 'live';
CREATE INDEX IF NOT EXISTS files_state ON files (state, created);
CREATE TABLE IF NOT EXISTS parts (file TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (file, n)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS login_fails (client TEXT PRIMARY KEY, fails INTEGER NOT NULL, since INTEGER NOT NULL);
