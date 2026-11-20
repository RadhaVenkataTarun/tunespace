"""Your own picture for a playlist."""
from app import db
from tests.helpers import make_client
from tests.test_api import upload
from tests.test_covers import put_cover

PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64
PNG2 = b"\x89PNG\r\n\x1a\n" + b"\x01" * 64


def media(c):
    return c.post("/api/auth/media-token").json()["media_token"]


def set_pic(c, pid, data=PNG):
    return c.put(f"/api/playlists/{pid}/cover", files={"file": ("pic.png", data, "image/png")})


def test_set_show_and_remove_a_playlist_picture():
    c = make_client()
    p = c.post("/api/playlists", json={"name": "Melody"}).json()
    assert p["cover_url"] is None
    r = set_pic(c, p["id"])
    assert r.status_code == 200 and r.json()["cover_url"].startswith(f"/api/playlists/{p['id']}/cover?v=")
    assert c.get("/api/playlists").json()[0]["cover_url"] == r.json()["cover_url"]
    pic = c.get(f"/api/playlists/{p['id']}/cover", params={"mt": media(c)}, headers={"Authorization": ""})
    assert pic.status_code == 200 and pic.content == PNG  # opens with the media token, like song pictures
    assert c.get(f"/api/playlists/{p['id']}/cover", headers={"Authorization": ""}).status_code == 401
    assert c.delete(f"/api/playlists/{p['id']}/cover").json()["cover_url"] is None
    assert list(db.COVER_DIR.iterdir()) == []  # the file is gone too


def test_replacing_or_deleting_cleans_up_but_never_a_picture_still_in_use():
    c = make_client()
    p = c.post("/api/playlists", json={"name": "Melody"}).json()
    set_pic(c, p["id"], PNG)
    set_pic(c, p["id"], PNG2)
    assert len(list(db.COVER_DIR.iterdir())) == 1  # the replaced picture was deleted
    s = upload(c, title="Song").json()
    put_cover(c, s["id"], data=PNG2)  # a song now uses the same picture
    c.delete(f"/api/playlists/{p['id']}")
    assert len(list(db.COVER_DIR.iterdir())) == 1  # still there: the song uses it
    c.delete(f"/api/songs/{s['id']}/cover")
    assert list(db.COVER_DIR.iterdir()) == []  # now nobody uses it: deleted


def test_wrong_files_are_refused():
    c = make_client()
    p = c.post("/api/playlists", json={"name": "Melody"}).json()
    assert set_pic(c, p["id"], b"not a picture").status_code == 415
    assert set_pic(c, 999).status_code == 404
