from app import main as app_main
from tests.helpers import make_client
from tests.test_delete import cloud_with


def test_storage_reports_the_cloud_host_for_early_connection(monkeypatch):
    c = make_client()
    monkeypatch.setattr("app.storage.get_cloud", lambda: None)
    assert c.get("/api/storage").json()["cloud_host"] is None
    cloud_with(monkeypatch)
    assert c.get("/api/storage").json()["cloud_host"] == "fake-b2.example"


def test_playing_a_song_does_not_trigger_a_database_backup(monkeypatch):
    c = make_client()
    calls = []
    monkeypatch.setattr(app_main.dbsync, "mark_dirty", lambda: calls.append(1))
    c.post("/api/songs", json={"title": "x"})
    assert len(calls) == 1  # real changes still back up
    c.post("/api/recent/1")
    assert len(calls) == 1  # recently played does not
    c.put("/api/favourites/1")
    assert len(calls) == 2
