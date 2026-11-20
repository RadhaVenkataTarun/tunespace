"""The same song from a different site (a different file) is noticed, held, and then kept or skipped as you choose."""
from app import db
from app.routers import songs as songs_router
from tests.helpers import make_client
from tests.test_api import upload, wav_bytes


def ask(c, seed, **form):
    return upload(c, content=wav_bytes(seed=seed), allow_similar="false", **form)


def test_same_song_from_another_site_is_noticed_and_held():
    c = make_client()
    upload(c, title="Kesariya", artist="Arijit Singh, Pritam", album="Brahmastra", duration="268")
    r = ask(c, 2, title="Kesariya (From \"Brahmastra\") :: SenSongsMp3.Co", artist="Arijit Singh", duration="270")
    assert r.status_code == 409
    d = r.json()["detail"]
    assert d["code"] == "similar" and d["match"]["title"] == "Kesariya" and d["new"]["title"] == 'Kesariya (From "Brahmastra")'
    assert len(c.get("/api/songs").json()) == 1  # not stored yet
    assert d["token"] in songs_router.PENDING


def test_upload_anyway_finishes_without_sending_the_file_again():
    c = make_client()
    upload(c, title="Kesariya", artist="Arijit Singh", duration="268")
    token = ask(c, 2, title="Kesariya", artist="Arijit Singh", duration="268").json()["detail"]["token"]
    r = c.post(f"/api/songs/upload/confirm/{token}")
    assert r.status_code == 201 and r.json()["title"] == "Kesariya"
    assert len(c.get("/api/songs").json()) == 2
    assert c.post(f"/api/songs/upload/confirm/{token}").status_code == 410  # only once


def test_skip_throws_the_held_file_away():
    c = make_client()
    upload(c, title="Kesariya", artist="Arijit Singh")
    token = ask(c, 2, title="Kesariya", artist="Arijit Singh").json()["detail"]["token"]
    held = songs_router.PENDING[token]["dest"]
    assert held.exists()
    assert c.delete(f"/api/songs/upload/{token}").status_code == 204
    assert not held.exists() and len(c.get("/api/songs").json()) == 1


def test_different_songs_are_not_flagged():
    c = make_client()
    upload(c, title="Kesariya", artist="Arijit Singh", duration="268")
    assert ask(c, 2, title="Kesariya", artist="Arijit Singh", duration="320").status_code == 201  # a different version (length)
    assert ask(c, 3, title="Kesariya", artist="Shreya Ghoshal", album="Other").status_code == 201  # another singer
    assert ask(c, 4, title="Tum Hi Ho", artist="Arijit Singh").status_code == 201  # another title
    assert ask(c, 5, title="Kesariya Rangu", artist="Somebody", album="Else").status_code == 201


def test_held_files_expire():
    c = make_client()
    upload(c, title="Kesariya", artist="Arijit Singh")
    token = ask(c, 2, title="Kesariya", artist="Arijit Singh").json()["detail"]["token"]
    held = songs_router.PENDING[token]["dest"]
    songs_router.PENDING[token]["at"] -= songs_router.PENDING_TTL + 1
    assert c.post(f"/api/songs/upload/confirm/{token}").status_code == 410
    assert not held.exists()
