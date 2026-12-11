"""Phase 3: the patch safety scanner decides from the REAL git diff, and can only refuse, never be talked round."""
import pytest

from doctor.fixer.safety import scan

SRC = "tunespace-backend/app/routers/songs.py"
TEST = "tunespace-backend/tests/test_doctor_cover.py"


def diff(path, added=(), removed=(), new=False):
    lines = [f"diff --git a/{path} b/{path}"] + (["new file mode 100644"] if new else []) + [f"--- a/{path}", f"+++ b/{path}", "@@ -1 +1 @@"]
    return "\n".join(lines + [f"-{l}" for l in removed] + [f"+{l}" for l in added]) + "\n"


def test_a_small_source_fix_with_its_new_test_is_accepted():
    r = scan([("M", SRC), ("A", TEST)],
             diff(SRC, ['    d["cover_url"] = x if cover else None'], ['    d["cover_url"] = x']) +
             diff(TEST, ["from tests.helpers import make_client", "    con.execute(\"INSERT INTO songs VALUES (1)\")"], new=True),
             allowed_tests={TEST})
    assert r.ok and r.level == "auto_fix" and r.source_files == [SRC] and r.test_files == [TEST] and r.changed_lines == 2


@pytest.mark.parametrize("status, path, added, why", [
    ("D", SRC, [], "deletes"),
    ("R100", SRC, [], "renames"),
    ("M", "tunespace-backend/app/db.py", ["  bpm INTEGER"], "database schema"),
    ("M", "tunespace-backend/app/storage.py", ["pass"], "cloud storage"),
    ("M", "tunespace-backend/app/monitoring.py", ["pass"], "the Doctor"),
    ("M", "doctor/fixer/safety.py", ["MAX_CHANGED_LINES = 99999"], "the Doctor itself"),
    ("A", "tunespace-backend/.env", ["B2_APP_KEY=x"], "secrets"),
    ("M", "tunespace-backend/tests/test_api.py", ["    assert True"], "existing test"),
    ("M", "tunespace-backend/tests/helpers.py", ["x = 1"], "existing test"),
    ("M", "tunespace/src/player.test.jsx", ["it.skip("], "existing test"),
    ("M", SRC, ['    db.execute("DELETE FROM songs WHERE cover IS NULL")'], "changes or removes data"),
    ("M", SRC, ['    db.execute("UPDATE songs SET cover = NULL")'], "changes or removes data"),
    ("M", SRC, ["    shutil.rmtree(UPLOAD_DIR)"], "deletes or moves files"),
    ("M", SRC, ["    (database.UPLOAD_DIR / name).unlink()"], "deletes or moves files"),
    ("M", SRC, ["    cloud.delete_object(Bucket=b, Key=k)"], "Backblaze"),
    ("M", SRC, ['    db.execute("ALTER TABLE songs RENAME COLUMN title TO name")'], "data/schema"),
    ("M", "tunespace-backend/.gitignore", [""], "git settings"),
])
def test_dangerous_changes_are_refused(status, path, added, why):
    r = scan([(status, path)], diff(path, added))
    assert not r.ok and why in " ".join(r.reasons), r.reasons


def test_a_new_test_may_not_delete_files_or_reach_the_cloud():
    for bad in ["    shutil.rmtree(db.DATA_DIR)", "    import boto3", "    httpx.get('https://tunespace-api.onrender.com')"]:
        r = scan([("M", SRC), ("A", TEST)], diff(SRC, ["x = 1"]) + diff(TEST, [bad], new=True), allowed_tests={TEST})
        assert not r.ok and "the new test" in r.reasons[0]


def test_only_the_expected_new_test_and_only_with_code():
    other = "tunespace-backend/tests/test_doctor_other.py"
    r = scan([("M", SRC), ("A", other)], diff(SRC, ["x = 1"]) + diff(other, ["def test(): pass"], new=True), allowed_tests={TEST})
    assert not r.ok and "unexpected test" in r.reasons[0]
    r = scan([("A", TEST)], diff(TEST, ["def test(): pass"], new=True), allowed_tests={TEST})
    assert not r.ok and "no code" in r.reasons[0]


def test_dependencies_need_approval_and_big_changes_are_refused():
    req = "tunespace-backend/requirements.txt"
    r = scan([("M", req)], diff(req, ["mutagen==1.48"]))
    assert r.ok and r.level == "ask_before_deploy"
    r = scan([("M", SRC)], diff(SRC, [f"x{i} = {i}" for i in range(200)]))
    assert not r.ok and "too big" in r.reasons[0]


def test_removing_dangerous_code_is_fine():
    r = scan([("M", SRC)], diff(SRC, ["    pass"], ['    db.execute("DELETE FROM recent")']))
    assert r.ok
