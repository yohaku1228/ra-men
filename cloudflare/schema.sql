PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS stores (
 id TEXT PRIMARY KEY, name TEXT NOT NULL, official_menu_url TEXT,
 position INTEGER NOT NULL, metadata TEXT NOT NULL CHECK(json_valid(metadata)),
 last_checked_at TEXT, last_attempt_at TEXT, last_error TEXT,
 refresh_enabled INTEGER NOT NULL DEFAULT 1 CHECK(refresh_enabled IN (0,1))
);
CREATE TABLE IF NOT EXISTS menu_items (
 id TEXT PRIMARY KEY, store_id TEXT NOT NULL REFERENCES stores(id), name TEXT NOT NULL,
 price INTEGER CHECK(price IS NULL OR price BETWEEN 0 AND 100000),
 category TEXT NOT NULL, position INTEGER NOT NULL, metadata TEXT NOT NULL CHECK(json_valid(metadata)),
 last_checked_at TEXT
);
CREATE INDEX IF NOT EXISTS menu_store ON menu_items(store_id,position);
CREATE TABLE IF NOT EXISTS refresh_runs (
 id TEXT PRIMARY KEY, started_at TEXT NOT NULL, finished_at TEXT, trigger_type TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'running', success_count INTEGER NOT NULL DEFAULT 0,
 failure_count INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS refresh_results (
 run_id TEXT NOT NULL REFERENCES refresh_runs(id), store_id TEXT NOT NULL REFERENCES stores(id),
 status TEXT NOT NULL, item_count INTEGER NOT NULL DEFAULT 0, message TEXT NOT NULL,
 checked_at TEXT NOT NULL, PRIMARY KEY(run_id,store_id)
);
CREATE TABLE IF NOT EXISTS refresh_lock (id INTEGER PRIMARY KEY CHECK(id=1), token TEXT NOT NULL, expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS seed_imports (id TEXT PRIMARY KEY);
INSERT OR IGNORE INTO seed_imports(id) SELECT 'catalog-v1' WHERE EXISTS(SELECT 1 FROM stores);
