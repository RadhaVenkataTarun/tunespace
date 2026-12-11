"""SQLite database and file folders (Phase 4). Everything lives in the local `data/` folder."""
import os
import sqlite3
from pathlib import Path

DATA_DIR = Path(os.getenv("TUNESPACE_DATA_DIR", Path(__file__).resolve().parent.parent / "data"))
UPLOAD_DIR = DATA_DIR / "uploads"
COVER_DIR = DATA_DIR / "covers"
DB_FILE = DATA_DIR / "tunespace.db"

SCHEMA = """
CREATE TABLE IF NOT EXISTS songs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL, artist TEXT NOT NULL, album TEXT NOT NULL, genre TEXT NOT NULL,
  duration INTEGER NOT NULL DEFAULT 0,
  filename TEXT,
  size INTEGER NOT NULL DEFAULT 0,
  storage TEXT NOT NULL DEFAULT 'local',  -- 'local' (this computer) or 'b2' (Backblaze cloud)
  cover TEXT,                              -- picture file name (shared by songs of one album)
  cover_storage TEXT NOT NULL DEFAULT 'local'
);
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS playlists (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS playlist_songs (
  playlist_id INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
  song_id INTEGER NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  PRIMARY KEY (playlist_id, song_id)
);
CREATE TABLE IF NOT EXISTS favourites (
  song_id INTEGER PRIMARY KEY REFERENCES songs(id) ON DELETE CASCADE, added_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS recent (
  song_id INTEGER PRIMARY KEY REFERENCES songs(id) ON DELETE CASCADE, played_at REAL NOT NULL
);
-- every counted listen (30 s or more), for listening stats and smart playlists
CREATE TABLE IF NOT EXISTS plays (
  id INTEGER PRIMARY KEY AUTOINCREMENT, song_id INTEGER NOT NULL REFERENCES songs(id) ON DELETE CASCADE, played_at REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS plays_time ON plays (played_at);
-- TuneSpace Doctor: problems the app noticed (server crashes, errors in the app on your phone or computer).
-- Only ever added to; never needed for your library. Old events are trimmed (see monitoring.py).
CREATE TABLE IF NOT EXISTS doctor_issues (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  signature TEXT NOT NULL UNIQUE,   -- the same problem always gets the same signature, so repeats become one issue
  source TEXT NOT NULL,             -- server | client
  severity TEXT NOT NULL,           -- critical | high | medium | low
  title TEXT NOT NULL,
  route TEXT,
  status TEXT NOT NULL DEFAULT 'open',  -- open | resolved | ignored
  count INTEGER NOT NULL DEFAULT 0,
  first_seen REAL NOT NULL, last_seen REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS doctor_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  issue_id INTEGER NOT NULL REFERENCES doctor_issues(id) ON DELETE CASCADE,
  at REAL NOT NULL,
  method TEXT, path TEXT, status INTEGER,
  message TEXT NOT NULL,
  detail TEXT                       -- JSON: traceback or stack, request parameters (passwords and tokens hidden)
);
CREATE INDEX IF NOT EXISTS doctor_events_issue ON doctor_events (issue_id, at);
"""


def init_db():
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    COVER_DIR.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(DB_FILE)
    con.executescript(SCHEMA)
    have = [r[1] for r in con.execute("PRAGMA table_info(songs)")]
    for name, ddl in (("storage", "TEXT NOT NULL DEFAULT 'local'"), ("cover", "TEXT"), ("cover_storage", "TEXT NOT NULL DEFAULT 'local'"),
                      ("file_hash", "TEXT"),  # SHA-256 fingerprint of the audio file, to refuse duplicates
                      ("play_count", "INTEGER NOT NULL DEFAULT 0")):  # times listened to (30 s or more)
        if name not in have:  # upgrade a database made by an earlier phase
            con.execute(f"ALTER TABLE songs ADD COLUMN {name} {ddl}")
    con.execute("CREATE INDEX IF NOT EXISTS songs_file_hash ON songs (file_hash)")
    have_pl = {r[1] for r in con.execute("PRAGMA table_info(playlists)")}
    for name, ddl in (("cover", "TEXT"), ("cover_storage", "TEXT NOT NULL DEFAULT 'local'")):  # your own playlist picture
        if name not in have_pl:
            con.execute(f"ALTER TABLE playlists ADD COLUMN {name} {ddl}")
    con.commit()
    con.close()


def get_db():
    """One connection per request. Commits on success, rolls back on error."""
    con = sqlite3.connect(DB_FILE, check_same_thread=False)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA foreign_keys = ON")
    try:
        yield con
        con.commit()
    except Exception:
        con.rollback()
        raise
    finally:
        con.close()
