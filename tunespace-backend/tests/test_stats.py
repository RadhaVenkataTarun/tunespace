"""Play counts (for "Most played") and reordering songs inside a playlist."""
from tests.helpers import make_client
from tests.test_api import upload


def test_plays_are_counted_and_shown_everywhere():
    c = make_client()
    a = upload(c, title="A").json()
    b = upload(c, title="B").json()
    assert a["plays"] == 0
    assert c.post(f"/api/songs/{a['id']}/played").json() == {"plays": 1}
    assert c.post(f"/api/songs/{a['id']}/played").json() == {"plays": 2}
    plays = {s["title"]: s["plays"] for s in c.get("/api/songs").json()}
    assert plays == {"A": 2, "B": 0}
    c.put(f"/api/favourites/{a['id']}")
    assert c.get("/api/favourites").json()[0]["plays"] == 2
    p = c.post("/api/playlists", json={"name": "Mix"}).json()
    c.put(f"/api/playlists/{p['id']}/songs/{a['id']}")
    assert c.get(f"/api/playlists/{p['id']}").json()["songs"][0]["plays"] == 2
    assert c.post("/api/songs/999/played").status_code == 404


def test_counting_a_play_needs_login():
    c = make_client()
    a = upload(c).json()
    c.headers.pop("Authorization")
    assert c.post(f"/api/songs/{a['id']}/played").status_code == 401


def make_playlist(c, n=4):
    ids = [upload(c, title=f"S{i}").json()["id"] for i in range(n)]
    p = c.post("/api/playlists", json={"name": "Road trip"}).json()
    for i in ids:
        c.put(f"/api/playlists/{p['id']}/songs/{i}")
    return p["id"], ids


def test_reorder_a_playlist():
    c = make_client()
    pid, ids = make_playlist(c)
    new = [ids[3], ids[0], ids[2], ids[1]]
    r = c.put(f"/api/playlists/{pid}/order", json={"song_ids": new})
    assert r.status_code == 200 and r.json()["song_ids"] == new
    assert [s["id"] for s in c.get(f"/api/playlists/{pid}").json()["songs"]] == new
    assert next(p for p in c.get("/api/playlists").json() if p["id"] == pid)["song_ids"] == new
    # a song added afterwards goes to the end of the new order
    extra = upload(c, title="Extra").json()["id"]
    assert c.put(f"/api/playlists/{pid}/songs/{extra}").json()["song_ids"] == new + [extra]


def test_reorder_must_contain_exactly_the_playlists_songs():
    c = make_client()
    pid, ids = make_playlist(c)
    other = upload(c, title="Not in it").json()["id"]
    for bad in (ids[:3], ids + [other], [ids[0], ids[0], ids[1], ids[2]], ids[:3] + [other]):
        assert c.put(f"/api/playlists/{pid}/order", json={"song_ids": bad}).status_code == 409
    assert c.get(f"/api/playlists/{pid}").json()["song_ids"] == ids  # nothing changed
    assert c.put("/api/playlists/999/order", json={"song_ids": []}).status_code == 404
