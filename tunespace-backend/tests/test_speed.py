from app import main as app_main
from tests.helpers import make_client
from tests.test_delete import cloud_with


def test_storage_reports_the_cloud_host_for_early_connection(monkeypatch):
    c = make_client()
    monkeypatch.setattr("app.storage.get_cloud", lambda: None)
    assert c.get("/api/storage").json()["cloud_host"] is None
    cloud_with(monkeypatch)
    assert c.get("/api/storage").json()["cloud_host"] == "fake-b2.example"


def test_only_real_changes_back_up_at_once(monkeypatch):
    c = make_client()
    calls, measured = [], []
    monkeypatch.setattr(app_main.dbsync, "mark_dirty", lambda lazy=False: calls.append("lazy" if lazy else "now"))
    monkeypatch.setattr(app_main.storage, "usage_changed", lambda: measured.append(1))
    song = c.post("/api/songs", json={"title": "x"}).json()["id"]
    assert calls == ["now"] and len(measured) == 1  # real changes still back up straight away
    c.post(f"/api/recent/{song}")
    c.post(f"/api/songs/{song}/played")
    assert calls == ["now", "lazy", "lazy"]  # plays and "recently played": backed up a few minutes later
    assert len(measured) == 1  # no files changed, so the cloud storage is not measured again
    c.post("/api/auth/media-token")
    c.post("/api/auth/login", json={"username": "owner", "password": "correct horse"})
    assert calls == ["now", "lazy", "lazy"]  # these change nothing at all
    c.put(f"/api/favourites/{song}")
    assert calls[-1] == "now"
