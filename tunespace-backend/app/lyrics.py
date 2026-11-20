"""Lyrics from LRCLIB (lrclib.net): free, no account or key. Synced lyrics have a time for every line.
Looked up once per song and remembered in the database; "not found" is remembered for a week."""
import json
import re
import time
import urllib.error
import urllib.parse
import urllib.request

from .names import clean, split_artists

BASE = "https://lrclib.net/api"
AGENT = "TuneSpace (personal music app; https://github.com/RadhaVenkataTarun/tunespace)"
RETRY_NOT_FOUND = 7 * 24 * 3600
_LINE = re.compile(r"^\s*\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]")


def fetch_json(path: str, params: dict):
    """One LRCLIB request. Returns the answer, or None when it has nothing. (Tests replace this.)"""
    url = f"{BASE}/{path}?{urllib.parse.urlencode(params)}"
    req = urllib.request.Request(url, headers={"User-Agent": AGENT, "Accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=8) as r:
            return json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return None
        raise


def search_terms(song: dict) -> dict:
    """Title without site names or "(From …)"-style brackets, the first singer, the album, the length."""
    title = re.sub(r"\s*[\(\[][^)\]]*[\)\]]", "", clean(song["title"], "title") or "").strip() or song["title"]
    singers = [a for a in split_artists(song["artist"]) if a.lower() != "unknown artist"]
    album = clean(song["album"], "album") or ""
    return {"track_name": title, "artist_name": singers[0] if singers else "", "album_name": "" if album == "Unknown album" else album,
            "duration": int(song["duration"] or 0)}


def look_up(song: dict) -> dict | None:
    """{synced, plain} from LRCLIB, or None. Exact match first, then a search that checks the length."""
    t = search_terms(song)
    if t["artist_name"]:
        exact = fetch_json("get", {k: v for k, v in t.items() if v})
        if exact and (exact.get("syncedLyrics") or exact.get("plainLyrics")):
            return {"synced": exact.get("syncedLyrics"), "plain": exact.get("plainLyrics")}
    found = fetch_json("search", {k: v for k, v in (("track_name", t["track_name"]), ("artist_name", t["artist_name"])) if v}) or []
    with_words = [f for f in found if f.get("syncedLyrics") or f.get("plainLyrics")]
    if t["duration"]:
        with_words = [f for f in with_words if not f.get("duration") or abs(f["duration"] - t["duration"]) <= 3]
    with_words.sort(key=lambda f: not f.get("syncedLyrics"))  # time-synced first
    return {"synced": with_words[0].get("syncedLyrics"), "plain": with_words[0].get("plainLyrics")} if with_words else None


def is_synced(text: str) -> bool:
    lines = [ln for ln in text.splitlines() if ln.strip()]
    return bool(lines) and sum(bool(_LINE.match(ln)) for ln in lines) >= max(1, len(lines) // 2)


def plain_of(text: str) -> str:
    """Synced lyrics without the times."""
    return "\n".join(re.sub(r"^(\s*\[[^\]]*\])+\s*", "", ln) for ln in text.splitlines()).strip()


def for_song(db, song: dict, refresh: bool = False) -> dict:
    """The song's lyrics: remembered ones, or looked up now (and remembered)."""
    row = db.execute("SELECT synced, plain, source, fetched_at FROM lyrics WHERE song_id = ?", (song["id"],)).fetchone()
    stale = row is not None and row["source"] == "none" and time.time() - row["fetched_at"] > RETRY_NOT_FOUND
    if row is not None and not refresh and not stale:
        return {"synced": row["synced"], "plain": row["plain"], "source": row["source"]}
    try:
        hit = look_up(song)
    except Exception as e:  # LRCLIB unreachable: say so, remember nothing
        print("Lyrics lookup failed:", e)
        if row is not None:
            return {"synced": row["synced"], "plain": row["plain"], "source": row["source"]}
        return {"synced": None, "plain": None, "source": "error"}
    if hit is None and row is not None and row["source"] in ("you", "lrclib"):  # nothing new: keep what you had
        return {"synced": row["synced"], "plain": row["plain"], "source": row["source"]}
    data = {"synced": hit and hit["synced"], "plain": hit and (hit["plain"] or (hit["synced"] and plain_of(hit["synced"]))), "source": "lrclib" if hit else "none"}
    db.execute("INSERT OR REPLACE INTO lyrics (song_id, synced, plain, source, fetched_at) VALUES (?, ?, ?, ?, ?)",
               (song["id"], data["synced"], data["plain"], data["source"], time.time()))
    return data


def save_own(db, song_id: int, text: str) -> dict:
    text = text.strip()
    synced = text if is_synced(text) else None
    data = {"synced": synced, "plain": plain_of(text) if synced else text, "source": "you"}
    db.execute("INSERT OR REPLACE INTO lyrics (song_id, synced, plain, source, fetched_at) VALUES (?, ?, ?, ?, ?)",
               (song_id, data["synced"], data["plain"], "you", time.time()))
    return data
