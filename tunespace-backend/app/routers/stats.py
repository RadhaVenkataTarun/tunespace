"""Listening stats and smart playlists, from the history of counted listens (30 seconds or more)."""
import time
from collections import Counter
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException

from ..db import get_db
from ..names import split_artists

router = APIRouter(tags=["stats"])
PERIODS = {"week": 7, "month": 30, "year": 365, "all": None}
DAY = 86400


@router.get("/stats")
def stats(period: str = "month", tz: int = 0, db=Depends(get_db)):
    """Totals, top songs / singers / albums and listening per day (week, month) or per month (year, all).
    tz = minutes the device's clock is ahead of UTC (India: 330), so days are counted by your own clock."""
    if period not in PERIODS:
        raise HTTPException(422, "period must be week, month, year or all.")
    now = time.time()
    days = PERIODS[period]
    since = now - days * DAY if days else 0
    rows = db.execute(
        "SELECT p.song_id, p.played_at, s.artist, s.album, s.duration FROM plays p JOIN songs s ON s.id = p.song_id "
        "WHERE p.played_at >= ? ORDER BY p.played_at", (since,)).fetchall()
    local = timezone(timedelta(minutes=tz))
    songs, singers, albums, buckets = Counter(), Counter(), Counter(), Counter()
    album_song = {}
    seconds = 0
    for r in rows:
        dur = r["duration"] or 0
        seconds += dur
        songs[r["song_id"]] += 1
        for name in split_artists(r["artist"]):
            if name.lower() != "unknown artist":
                singers[name] += 1
        if r["album"] and r["album"] != "Unknown album":
            albums[r["album"]] += 1
            album_song.setdefault(r["album"], r["song_id"])
        when = datetime.fromtimestamp(r["played_at"], local)
        buckets[when.strftime("%Y-%m-%d" if days and days <= 30 else "%Y-%m")] += dur
    # the time axis: every day (or month) in the period, also the ones without listening
    today = datetime.fromtimestamp(now, local)
    if days and days <= 30:
        axis = [(today - timedelta(days=n)).strftime("%Y-%m-%d") for n in range(days - 1, -1, -1)]
    else:
        first = datetime.fromtimestamp(rows[0]["played_at"], local) if rows else today
        start = today.replace(day=1) - timedelta(days=330) if days else first.replace(day=1)
        axis, m = [], start.replace(day=1)
        while m <= today:
            axis.append(m.strftime("%Y-%m"))
            m = (m.replace(day=28) + timedelta(days=4)).replace(day=1)
        axis = axis[-12:] if days else axis
    started = db.execute("SELECT MIN(played_at) FROM plays").fetchone()[0]
    return {
        "period": period, "plays": len(rows), "seconds": seconds, "songs": len(songs), "singers": len(singers),
        "top_songs": [{"id": i, "plays": n} for i, n in songs.most_common(10)],
        "top_singers": [{"name": k, "plays": n} for k, n in singers.most_common(10)],
        "top_albums": [{"name": k, "plays": n, "song_id": album_song[k]} for k, n in albums.most_common(10)],
        "timeline": [{"label": a, "seconds": buckets.get(a, 0)} for a in axis],
        "history_since": started,
    }


@router.get("/smart")
def smart(db=Depends(get_db)):
    """Playlists that fill themselves (song ids, best first)."""
    now = time.time()
    on_repeat = [r[0] for r in db.execute(
        "SELECT song_id, COUNT(*) n FROM plays WHERE played_at >= ? GROUP BY song_id HAVING n >= 2 ORDER BY n DESC, MAX(played_at) DESC LIMIT 25",
        (now - 30 * DAY,))]
    last = {r[0]: r[1] for r in db.execute(
        "SELECT song_id, MAX(t) FROM (SELECT song_id, played_at t FROM plays UNION ALL SELECT song_id, played_at t FROM recent) GROUP BY song_id")}
    liked = {r[0] for r in db.execute("SELECT song_id FROM favourites")}
    loved = [r for r in db.execute("SELECT id, play_count FROM songs").fetchall() if r["id"] in liked or r["play_count"] >= 3]
    forgotten = sorted((r for r in loved if r["id"] in last and now - last[r["id"]] > 60 * DAY),
                       key=lambda r: (-r["play_count"], last[r["id"]]))
    never = [r[0] for r in db.execute("SELECT id FROM songs WHERE play_count = 0 ORDER BY id DESC LIMIT 100")]
    return {"on_repeat": on_repeat, "forgotten": [r["id"] for r in forgotten][:50], "never_played": never}
