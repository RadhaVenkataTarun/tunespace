"""Play history, listening stats and smart playlists."""
import sqlite3
import time

from app import db
from tests.helpers import make_client
from tests.test_api import upload

DAY = 86400


def add_plays(song_id, *days_ago):
    con = sqlite3.connect(db.DB_FILE)
    con.executemany("INSERT INTO plays (song_id, played_at) VALUES (?, ?)", [(song_id, time.time() - d * DAY) for d in days_ago])
    con.commit(); con.close()


def test_every_counted_listen_is_remembered_with_its_time():
    c = make_client()
    s = upload(c, title="Kesariya", artist="Arijit Singh", duration="268").json()
    c.post(f"/api/songs/{s['id']}/played"); c.post(f"/api/songs/{s['id']}/played")
    st = c.get("/api/stats", params={"period": "week"}).json()
    assert st["plays"] == 2 and st["seconds"] == 536 and st["songs"] == 1
    assert st["top_songs"] == [{"id": s["id"], "plays": 2}]
    assert len(st["timeline"]) == 7 and st["timeline"][-1]["seconds"] == 536  # today


def test_stats_by_period_singers_and_albums():
    c = make_client()
    a = upload(c, title="A", artist="Sid Sriram, Chinmayi", album="Premam", duration="200").json()
    b = upload(c, title="B", artist="Sid Sriram", album="Hello", duration="100").json()
    add_plays(a["id"], 1, 2, 40)
    add_plays(b["id"], 3, 400)
    week = c.get("/api/stats", params={"period": "week"}).json()
    assert week["plays"] == 3 and week["top_singers"][0] == {"name": "Sid Sriram", "plays": 3}
    assert {x["name"] for x in week["top_singers"]} == {"Sid Sriram", "Chinmayi"}  # both singers count
    assert week["top_albums"][0]["name"] == "Premam"
    assert c.get("/api/stats", params={"period": "month"}).json()["plays"] == 3
    assert c.get("/api/stats", params={"period": "year"}).json()["plays"] == 4
    everything = c.get("/api/stats", params={"period": "all"}).json()
    assert everything["plays"] == 5 and len(everything["timeline"]) >= 12  # per month
    assert c.get("/api/stats", params={"period": "decade"}).status_code == 422


def test_days_follow_your_own_clock():
    c = make_client()
    s = upload(c, title="A", duration="60").json()
    c.post(f"/api/songs/{s['id']}/played")
    utc = c.get("/api/stats", params={"period": "week", "tz": 0}).json()["timeline"]
    ist = c.get("/api/stats", params={"period": "week", "tz": 330}).json()["timeline"]
    assert sum(d["seconds"] for d in utc) == sum(d["seconds"] for d in ist) == 60


def test_smart_playlists():
    c = make_client()
    rep = upload(c, title="On repeat").json()
    old = upload(c, title="Old love").json()
    new = upload(c, title="Never heard").json()
    add_plays(rep["id"], 1, 2, 3)
    add_plays(old["id"], 90, 91, 92)
    con = sqlite3.connect(db.DB_FILE); con.execute("UPDATE songs SET play_count = 3 WHERE id IN (?, ?)", (rep["id"], old["id"])); con.commit(); con.close()
    sm = c.get("/api/smart").json()
    assert sm["on_repeat"] == [rep["id"]]
    assert sm["forgotten"] == [old["id"]]
    assert sm["never_played"] == [new["id"]]
