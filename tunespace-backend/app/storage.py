"""Backblaze B2 cloud storage (S3-compatible). Private bucket: files are only reachable through short-lived signed links."""
from functools import lru_cache

from . import config


class StoreError(Exception):
    """A file could not be saved where it has to be saved. The message is safe to show to the user."""


class DeleteError(Exception):
    """A file could not be removed from storage. The message is safe to show to the user."""


def describe(e: Exception) -> str:
    err = getattr(e, "response", {}).get("Error", {}) if hasattr(e, "response") else {}
    return f"{err['Code']}: {err.get('Message', '')}".strip() if err.get("Code") else str(e)


class Cloud:
    def __init__(self, client, bucket: str):
        self.client, self.bucket = client, bucket

    def upload_file(self, path, key: str, content_type: str | None = None):
        extra = {"ContentType": content_type} if content_type else None
        self.client.upload_file(str(path), self.bucket, key, ExtraArgs=extra)

    def list_versions(self, prefix: str) -> list[dict]:
        """Every stored version AND delete marker whose name starts with prefix. A Backblaze bucket keeps old versions."""
        out, kw = [], {"Bucket": self.bucket, "Prefix": prefix}
        while True:
            page = self.client.list_object_versions(**kw)
            for v in page.get("Versions", []):
                out.append({"key": v["Key"], "version_id": v["VersionId"], "marker": False,
                            "latest": v.get("IsLatest"), "modified": v.get("LastModified"), "size": v.get("Size") or 0})
            for v in page.get("DeleteMarkers", []):
                out.append({"key": v["Key"], "version_id": v["VersionId"], "marker": True,
                            "latest": v.get("IsLatest"), "modified": v.get("LastModified"), "size": 0})
            if not page.get("IsTruncated"):
                return out
            kw["KeyMarker"] = page["NextKeyMarker"]
            if page.get("NextVersionIdMarker"):
                kw["VersionIdMarker"] = page["NextVersionIdMarker"]

    def delete(self, key: str) -> int:
        """Permanently removes EVERY version of exactly this file and checks that nothing is left.

        A plain delete on a Backblaze bucket only hides the file (the data stays and still counts towards
        your 10 GB), so each version is deleted by its version id. Raises DeleteError on any problem.
        Returns how many versions were removed (0 means the file was already gone).
        """
        try:
            mine = [v for v in self.list_versions(key) if v["key"] == key]  # exact name only, never similar names
            for v in mine:
                self.client.delete_object(Bucket=self.bucket, Key=key, VersionId=v["version_id"])
            left = [v for v in self.list_versions(key) if v["key"] == key]
        except Exception as e:
            raise DeleteError(f"Backblaze could not delete {key} ({describe(e)}). Check that your application key allows deleting files.") from e
        if left:
            raise DeleteError(f"{len(left)} version(s) of {key} are still in the Backblaze bucket.")
        return len(mine)

    def prune_versions(self, key: str, keep: int) -> int:
        """Keeps only the `keep` newest saved versions of exactly this file; permanently removes older versions
        and hide markers, so they stop using your 10 GB. The newest version is never removed.
        Returns how many were removed. Raises DeleteError on any problem.
        """
        keep = max(1, keep)
        try:
            mine = [v for v in self.list_versions(key) if v["key"] == key]  # exact name only
            data = [v for v in mine if not v["marker"]]
            if data and all(v["modified"] for v in data):
                data.sort(key=lambda v: v["modified"], reverse=True)  # newest first
            data.sort(key=lambda v: not v["latest"])  # the current version always comes first (stable sort)
            old = data[keep:] + [v for v in mine if v["marker"]]
            for v in old:
                self.client.delete_object(Bucket=self.bucket, Key=key, VersionId=v["version_id"])
        except Exception as e:
            raise DeleteError(f"Backblaze could not remove old versions of {key} ({describe(e)}).") from e
        return len(old)

    def usage(self) -> dict:
        """What the whole bucket really holds, in bytes, the way Backblaze counts it (old hidden versions included)."""
        out = {"songs": 0, "covers": 0, "backups": 0, "old_versions": 0, "other": 0}
        for v in self.list_versions(""):
            if v["marker"]:
                continue
            if v["latest"] is False:
                out["old_versions"] += v["size"]  # hidden older copies still count towards the 10 GB
            elif v["key"].startswith("audio/"):
                out["songs"] += v["size"]
            elif v["key"].startswith("covers/"):
                out["covers"] += v["size"]
            elif v["key"].startswith("backup/"):
                out["backups"] += v["size"]
            else:
                out["other"] += v["size"]
        out["total"] = sum(out.values())
        return out

    def presign_get(self, key: str, seconds: int = 3600) -> str:
        return self.client.generate_presigned_url(
            "get_object", Params={"Bucket": self.bucket, "Key": key}, ExpiresIn=seconds
        )

    def download_file(self, key: str, dest) -> bool:
        """Returns False if the object does not exist."""
        try:
            self.client.download_file(self.bucket, key, str(dest))
            return True
        except Exception as e:
            code = str(getattr(e, "response", {}).get("Error", {}).get("Code", ""))
            if code in ("404", "NoSuchKey", "NotFound"):
                return False
            raise


# Measuring the bucket lists every file, which the free plan limits per day, so the result is kept for a while
# and measured again only after something changed (or after USAGE_MAX_AGE seconds).
USAGE_MAX_AGE = 600
_usage = {"at": None, "data": None}  # at: when measured (None = needs measuring)


def cloud_usage(force: bool = False) -> dict | None:
    """Real bucket usage, or None when it cannot be measured. Falls back to the last measurement on errors."""
    import time
    cloud = get_cloud()
    if cloud is None:
        return None
    if not force and _usage["at"] is not None and time.monotonic() - _usage["at"] < USAGE_MAX_AGE:
        return _usage["data"]
    try:
        _usage["data"], _usage["at"] = cloud.usage(), time.monotonic()
    except Exception as e:
        print("Could not measure the cloud storage:", describe(e))
    return _usage["data"]


def usage_changed():
    """Something was uploaded or deleted: measure again next time (the old number stays as a fallback)."""
    _usage["at"] = None


def last_usage_total() -> int:
    return (_usage["data"] or {}).get("total", 0)


@lru_cache
def get_cloud() -> Cloud | None:
    s = config.b2_settings()
    if not s:
        return None
    import boto3
    from botocore.config import Config

    region = s["endpoint"].split("//")[-1].split(".")[1]  # s3.us-west-004.backblazeb2.com -> us-west-004
    client = boto3.client(
        "s3",
        endpoint_url=s["endpoint"],
        aws_access_key_id=s["key_id"],
        aws_secret_access_key=s["app_key"],
        region_name=region,
        config=Config(signature_version="s3v4"),
    )
    return Cloud(client, s["bucket"])


def delete_stored(where: str, key: str, local_path) -> None:
    """Deletes one stored file for good, from Backblaze ('b2') or from this computer. Raises DeleteError on failure."""
    if where == "b2":
        cloud = get_cloud()
        if cloud is None:
            raise DeleteError("Cloud storage is not set up on this server, so the Backblaze file cannot be deleted.")
        cloud.delete(key)
        return
    try:
        local_path.unlink(missing_ok=True)
    except OSError as e:
        raise DeleteError(f"The file on this computer could not be deleted ({e}).") from e
