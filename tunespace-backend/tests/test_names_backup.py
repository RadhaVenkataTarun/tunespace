"""Download-site names are removed from song details; the library can be downloaded as a backup file."""
import json
import sqlite3

import pytest

from app.names import clean
from tests.helpers import make_client
from tests.test_api import upload


@pytest.mark.parametrize("before, field, after", [
    ("Merise Merise :: SenSongsMp3.Co", "title", "Merise Merise"),
    ("Choopulatho-SenSongsMp3.Co", "title", "Choopulatho"),
    ("03 - Andala Aakashamanta -(www.SenSongsMp3.Co)", "title", "Andala Aakashamanta"),
    ("Singari (Telugu)(KoshalWorld.Com)", "title", "Singari (Telugu)"),
    ("Chellame Magale (Mohan Kannan Version) - MassTamilan", "title", "Chellame Magale (Mohan Kannan Version)"),
    ("Sai Abhyankkar, Harini - MassTamilan", "artist", "Sai Abhyankkar, Harini"),
    ("Bachelor - MassTamilan.fm", "album", "Bachelor"),
    ("(SenSongsMp3.Com)", "genre", "Unknown"),
    ("My3Songs.In", "genre", "Unknown"),
    # normal details stay exactly as they are
    ("Rang De Basanti - Title Track", "title", "Rang De Basanti - Title Track"),
    ("Kesariya - Brahmastra", "title", "Kesariya - Brahmastra"),
    ("Hey-Ya", "title", "Hey-Ya"),
    ("A.R. Rahman", "artist", "A.R. Rahman"),
    ("Hello (2017)", "album", "Hello (2017)"),
    ("2 States", "album", "2 States"),
    ("Telugu", "genre", "Telugu"),
])
def test_clean(before, field, after):
    assert clean(before, field) == after


def test_new_uploads_are_cleaned():
    c = make_client()
    s = upload(c, title="Hangova :: SenSongsMp3.Com", artist="Anirudh - MassTamilan", album="DC (KoshalWorld.Com)", genre="(SenSongsMp3.Com)").json()
    assert (s["title"], s["artist"], s["album"], s["genre"]) == ("Hangova", "Anirudh", "DC", "Unknown")


def test_existing_songs_are_checked_first_then_cleaned():
    c = make_client()
    a = upload(c, title="Fine Song", artist="Someone").json()
    con = sqlite3.connect(__import__("app.db", fromlist=["x"]).DB_FILE)  # as uploaded before cleaning existed
    con.execute("UPDATE songs SET title = 'Kadalalle :: SenSongsMp3.Co', genre = 'Telugumusic.in' WHERE id = ?", (a["id"],))
    con.commit(); con.close()
    upload(c, title="Clean One", artist="Clean")
    check = c.post("/api/songs/clean-names").json()
    assert check["applied"] is False and check["songs"] == 1
    assert check["changes"][0]["changes"] == {"title": {"from": "Kadalalle :: SenSongsMp3.Co", "to": "Kadalalle"},
                                              "genre": {"from": "Telugumusic.in", "to": "Unknown"}}
    assert c.get(f"/api/songs/{a['id']}").json()["title"] == "Kadalalle :: SenSongsMp3.Co"  # nothing changed yet
    assert c.post("/api/songs/clean-names", params={"apply": "true"}).json()["songs"] == 1
    assert c.get(f"/api/songs/{a['id']}").json()["title"] == "Kadalalle"
    assert c.post("/api/songs/clean-names").json()["songs"] == 0  # nothing left to clean


def test_backup_files():
    c = make_client()
    a = upload(c, title="Bang Bang", artist="Haricharan").json()
    p = c.post("/api/playlists", json={"name": "Melody"}).json()
    c.put(f"/api/playlists/{p['id']}/songs/{a['id']}")
    c.put(f"/api/favourites/{a['id']}")
    r = c.get("/api/backup", params={"format": "json"})
    assert r.status_code == 200 and "tunespace-library-" in r.headers["content-disposition"]
    data = json.loads(r.content)
    assert data["playlists"] == [{"name": "Melody", "songs": ["Bang Bang - Haricharan"]}]
    assert data["favourites"] == ["Bang Bang - Haricharan"] and data["songs"][0]["title"] == "Bang Bang"
    r = c.get("/api/backup")
    assert r.status_code == 200 and r.content[:16] == b"SQLite format 3\x00"  # a real, complete database
    assert c.get("/api/backup", params={"format": "zip"}).status_code == 422
    c.headers.pop("Authorization")
    assert c.get("/api/backup").status_code == 401  # only for you
