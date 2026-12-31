-- Private Cloudflare D1 binding. Never expose this database to browser clients.
CREATE TABLE IF NOT EXISTS desk (
 id INTEGER PRIMARY KEY CHECK(id=1), version INTEGER NOT NULL,
 draft TEXT NOT NULL CHECK(json_valid(draft)), revision INTEGER NOT NULL,
 published TEXT NOT NULL CHECK(json_valid(published)),
 actor TEXT NOT NULL, changed INTEGER NOT NULL, action TEXT NOT NULL, mutation TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS history (
 version INTEGER PRIMARY KEY, actor TEXT NOT NULL, changed INTEGER NOT NULL,
 action TEXT NOT NULL, revision INTEGER NOT NULL, snapshot TEXT
);
CREATE TRIGGER IF NOT EXISTS audit AFTER UPDATE ON desk BEGIN
 INSERT INTO history VALUES(new.version,new.actor,new.changed,new.action,new.revision,
 CASE WHEN old.revision<>new.revision THEN new.published ELSE NULL END);
END;
CREATE TABLE IF NOT EXISTS media (
 id TEXT PRIMARY KEY, jpeg TEXT NOT NULL, created INTEGER NOT NULL, owner TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS invites (
 hash TEXT PRIMARY KEY, artist TEXT UNIQUE NOT NULL, expires INTEGER NOT NULL,
 suggestion TEXT, created INTEGER NOT NULL, baseline TEXT NOT NULL
);
-- Only a hash and expiry remain when an organiser closes a submitted link.
CREATE TABLE IF NOT EXISTS receipts (
 hash TEXT PRIMARY KEY, expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS receipts_expiry ON receipts(expires);
CREATE TRIGGER IF NOT EXISTS record_receipt AFTER UPDATE OF suggestion ON invites
WHEN new.suggestion IS NOT NULL AND old.suggestion IS NULL BEGIN
 DELETE FROM receipts WHERE expires<=unixepoch()*1000;
 INSERT INTO receipts VALUES(new.hash,new.expires);
END;
CREATE TABLE IF NOT EXISTS challenges (
 id TEXT PRIMARY KEY, actor TEXT NOT NULL, proof TEXT NOT NULL, issued INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS sessions (
 id TEXT PRIMARY KEY, actor TEXT NOT NULL, expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS limits (
 id TEXT PRIMARY KEY, count INTEGER NOT NULL, expires INTEGER NOT NULL
);

CREATE TRIGGER IF NOT EXISTS new_reply AFTER UPDATE OF suggestion ON invites
WHEN new.suggestion IS NOT NULL AND old.suggestion IS NULL BEGIN
 UPDATE desk SET version=version+1,actor='Artist',action='Review received · ' || new.artist,
 changed=unixepoch()*1000,mutation='reply' WHERE id=1;
END;
