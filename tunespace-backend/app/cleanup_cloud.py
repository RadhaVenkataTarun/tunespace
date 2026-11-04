"""Finds files in your Backblaze bucket that no song uses (for example from songs deleted before the fix).

Safe by default: it only LISTS them. Run it on the computer that has your real database:

    python -m app.cleanup_cloud            (list only)
    python -m app.cleanup_cloud --delete   (asks you to type DELETE first)

It only looks inside audio/ and covers/. It never touches backup/ or anything else.
"""
import sqlite3
import sys

from . import db as database
from . import storage

PREFIXES = ("audio/", "covers/")


def referenced_keys(con) -> set[str]:
    keys = {f"audio/{r[0]}" for r in con.execute("SELECT filename FROM songs WHERE storage = 'b2' AND filename IS NOT NULL")}
    keys |= {f"covers/{r[0]}" for r in con.execute("SELECT cover FROM songs WHERE cover_storage = 'b2' AND cover IS NOT NULL")}
    return keys


def find_orphans(cloud, referenced: set[str]) -> list[str]:
    found: set[str] = set()
    for prefix in PREFIXES:
        found |= {v["key"] for v in cloud.list_versions(prefix)}
    return sorted(k for k in found if k.startswith(PREFIXES) and k not in referenced)


def main(argv: list[str]) -> int:
    cloud = storage.get_cloud()
    if cloud is None:
        print("Cloud storage is not set up (check the B2 lines in your .env file).")
        return 1
    if not database.DB_FILE.exists():
        print(f"No database found at {database.DB_FILE}. Run this on the computer that has your real library.")
        return 1
    con = sqlite3.connect(database.DB_FILE)
    referenced = referenced_keys(con)
    con.close()
    orphans = find_orphans(cloud, referenced)
    print(f"{len(referenced)} cloud files are used by your songs.")
    if not orphans:
        print("No unused files found. Nothing to clean up.")
        return 0
    print(f"{len(orphans)} unused file(s) found in the bucket:")
    for key in orphans:
        print("  ", key)
    if not referenced:
        print("WARNING: your database lists NO cloud songs. Make sure this is your real database before deleting anything.")
    if "--delete" not in argv:
        print("Nothing was deleted. Run again with --delete to remove them.")
        return 0
    if input("Type DELETE to permanently remove these files (all versions): ") != "DELETE":
        print("Cancelled. Nothing was deleted.")
        return 0
    failed = 0
    for key in orphans:
        try:
            print(f"deleted {key} ({cloud.delete(key)} version(s))")
        except storage.DeleteError as e:
            failed += 1
            print("FAILED:", e)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
