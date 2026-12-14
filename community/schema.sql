-- One private database for one Pochi deployment. Do not share this table with the desktop app.
CREATE TABLE IF NOT EXISTS pochi (
  k TEXT PRIMARY KEY NOT NULL,
  v TEXT NOT NULL,
  expires INTEGER,
  owner TEXT REFERENCES pochi(k) ON DELETE CASCADE
) STRICT;
CREATE INDEX IF NOT EXISTS pochi_expiry ON pochi(expires) WHERE expires IS NOT NULL;
CREATE INDEX IF NOT EXISTS pochi_owner ON pochi(owner) WHERE owner IS NOT NULL;
