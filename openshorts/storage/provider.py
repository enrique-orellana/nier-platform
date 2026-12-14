"""One environment-selected object storage provider for application code."""

from __future__ import annotations

import base64
import email.utils
import io
import os
import posixpath
import ssl
from dataclasses import dataclass
from datetime import datetime
from functools import lru_cache
from pathlib import Path
from typing import Any
from urllib.parse import quote, unquote, urljoin, urlsplit, urlunsplit
import xml.etree.ElementTree as ET

import httpx

from openshorts.storage.s3_config import create_s3_client, get_s3_settings


class StorageConfigurationError(RuntimeError):
    """The selected storage provider is missing required environment values."""


@dataclass(frozen=True)
class StorageSelection:
    provider: str
    artifact_bucket: str
    source_bucket: str
    s3_endpoint: str = ""
    s3_public_endpoint: str = ""
    s3_access_key: str = ""
    s3_secret_key: str = ""
    s3_region: str = ""
    s3_path_style: bool = True
    s3_public_url_base: str = ""
    nextcloud_webdav_url: str = ""
    nextcloud_username: str = ""
    nextcloud_app_password: str = ""
    nextcloud_ca_cert: str = ""
    nextcloud_root_path: str = "Apps"
    nextcloud_artifact_folder: str = "openshorts-media"
    nextcloud_source_folder: str = "youtube-downloads"


def _required(name: str) -> str:
    value = os.environ.get(name, "").strip()
    if not value:
        raise StorageConfigurationError(f"{name} is required for the selected storage provider")
    return value


def _safe_path(value: str, name: str, allow_empty: bool = False) -> str:
    normalized = value.strip().strip("/")
    if allow_empty and not normalized:
        return ""
    if (
        not normalized
        or "\\" in normalized
        or "\x00" in normalized
        or posixpath.normpath(normalized) != normalized
        or any(part in {"", ".", ".."} for part in normalized.split("/"))
    ):
        raise StorageConfigurationError(f"{name} must be a relative path without traversal segments")
    return normalized


def load_storage_selection() -> StorageSelection:
    """Read and validate the required storage provider environment."""
    provider = _required("STORAGE_PROVIDER").lower()
    if provider not in {"s3", "nextcloud"}:
        raise StorageConfigurationError("STORAGE_PROVIDER must be either s3 or nextcloud")

    if provider == "s3":
        settings = get_s3_settings()
        if not settings.access_key:
            _required("AWS_ACCESS_KEY_ID")
        if not settings.secret_key:
            _required("AWS_SECRET_ACCESS_KEY")
        artifact_bucket = _required("AWS_S3_BUCKET")
        source_bucket = _required("AWS_S3_SOURCE_BUCKET")
        return StorageSelection(
            provider=provider,
            artifact_bucket=artifact_bucket,
            source_bucket=source_bucket,
            s3_endpoint=settings.endpoint_url,
            s3_public_endpoint=settings.public_endpoint_url,
            s3_access_key=settings.access_key,
            s3_secret_key=settings.secret_key,
            s3_region=settings.region,
            s3_path_style=settings.force_path_style,
            s3_public_url_base=settings.public_url_base,
        )

    dav_url = _required("NEXTCLOUD_WEBDAV_URL")
    parsed = urlsplit(dav_url)
    if parsed.scheme != "https" or not parsed.netloc or parsed.username or parsed.password or parsed.query or parsed.fragment:
        raise StorageConfigurationError("NEXTCLOUD_WEBDAV_URL must be an absolute HTTPS WebDAV URL without credentials or query parameters")
    if any(segment in {".", ".."} or "\\" in segment or "\x00" in segment for segment in unquote(parsed.path).split("/")):
        raise StorageConfigurationError("NEXTCLOUD_WEBDAV_URL contains an invalid path")
    username = _required("NEXTCLOUD_USERNAME")
    app_password = _required("NEXTCLOUD_APP_PASSWORD")
    root_path = _safe_path(os.environ.get("NEXTCLOUD_ROOT_PATH", "Apps"), "NEXTCLOUD_ROOT_PATH")
    artifact_folder = _safe_path(
        os.environ.get("NEXTCLOUD_ARTIFACT_FOLDER", "openshorts-media"),
        "NEXTCLOUD_ARTIFACT_FOLDER",
    )
    source_folder = _safe_path(
        os.environ.get("NEXTCLOUD_SOURCE_FOLDER", "youtube-downloads"),
        "NEXTCLOUD_SOURCE_FOLDER",
    )
    if (
        artifact_folder == source_folder
        or artifact_folder.startswith(source_folder + "/")
        or source_folder.startswith(artifact_folder + "/")
    ):
        raise StorageConfigurationError("Nextcloud artifact and source folders must be separate, non-nested folders")
    return StorageSelection(
        provider=provider,
        artifact_bucket=artifact_folder,
        source_bucket=source_folder,
        nextcloud_webdav_url=dav_url,
        nextcloud_username=username,
        nextcloud_app_password=app_password,
        nextcloud_ca_cert=os.environ.get("NEXTCLOUD_CA_CERT", "").strip().replace("\\n", "\n"),
        nextcloud_root_path=root_path,
        nextcloud_artifact_folder=artifact_folder,
        nextcloud_source_folder=source_folder,
    )


class S3StorageProvider:
    def __init__(self, selection: StorageSelection, client: Any):
        self.selection = selection
        self.client = client

    def _bucket(self, bucket: str) -> str:
        if bucket not in {self.selection.artifact_bucket, self.selection.source_bucket}:
            raise ValueError("Only configured storage buckets are allowed")
        return bucket

    def upload_file(self, bucket: str, key: str, source_path: str, content_type: str, cache_control: str = "") -> None:
        self._bucket(bucket)
        extra_args: dict[str, str] = {"ContentType": content_type or "application/octet-stream"}
        if cache_control:
            extra_args["CacheControl"] = cache_control
        self.client.upload_file(source_path, bucket, key, ExtraArgs=extra_args)

    def list_objects(self, bucket: str, prefix: str = "", continuation_token: str | None = None, max_keys: int = 1000) -> dict:
        self._bucket(bucket)
        request = {"Bucket": bucket, "Prefix": prefix, "MaxKeys": max(1, min(int(max_keys), 1000))}
        if continuation_token:
            request["ContinuationToken"] = continuation_token
        response = self.client.list_objects_v2(**request)
        return {
            "Contents": response.get("Contents") or [],
            "IsTruncated": bool(response.get("IsTruncated")),
            "NextContinuationToken": response.get("NextContinuationToken"),
        }

    def get_object(self, bucket: str, key: str) -> dict:
        self._bucket(bucket)
        return self.client.get_object(Bucket=bucket, Key=key)

    def head_object(self, bucket: str, key: str) -> dict:
        self._bucket(bucket)
        return self.client.head_object(Bucket=bucket, Key=key)

    def download_file(self, bucket: str, key: str, destination: str, callback=None, config=None) -> None:
        self._bucket(bucket)
        kwargs: dict[str, Any] = {}
        if callback is not None:
            kwargs["Callback"] = callback
        if config is not None:
            kwargs["Config"] = config
        self.client.download_file(bucket, key, destination, **kwargs)

    def delete_prefix(self, bucket: str, prefix: str) -> int:
        self._bucket(bucket)
        deleted = 0
        token = None
        while True:
            page = self.list_objects(bucket, prefix, token, 1000)
            keys = [item["Key"] for item in page["Contents"] if item.get("Key")]
            if keys:
                response = self.client.delete_objects(
                    Bucket=bucket,
                    Delete={"Objects": [{"Key": key} for key in keys], "Quiet": True},
                )
                deleted += len(response.get("Deleted") or keys)
            if not page["IsTruncated"]:
                return deleted
            token = page["NextContinuationToken"]
            if not token:
                return deleted

    def direct_url(self, bucket: str, key: str, expiration: int = 3600, download_name: str | None = None) -> str | None:
        self._bucket(bucket)
        try:
            params = {"Bucket": bucket, "Key": key}
            if download_name:
                params["ResponseContentDisposition"] = f'attachment; filename="{download_name}"'
            client = create_s3_client(public_endpoint=True)
            if client is None:
                return None
            return client.generate_presigned_url(
                "get_object",
                Params=params,
                ExpiresIn=expiration,
            )
        except Exception:
            return None


_PROPFIND_BODY = b'<?xml version="1.0" encoding="utf-8" ?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/><d:getcontentlength/><d:getlastmodified/></d:prop></d:propfind>'
_DAV_NS = {"d": "DAV:"}
_MAX_LISTED_OBJECTS = 20_000
_MAX_DAV_RESPONSE_BYTES = 4 * 1024 * 1024
_DAV_READ_CHUNK_BYTES = 64 * 1024


class NextcloudStorageProvider:
    def __init__(self, selection: StorageSelection, client: httpx.Client | None = None):
        self.selection = selection
        self._base = urlsplit(selection.nextcloud_webdav_url)
        if client is not None:
            self.client = client
            return
        verify: bool | ssl.SSLContext = True
        if selection.nextcloud_ca_cert:
            try:
                verify = ssl.create_default_context(cadata=selection.nextcloud_ca_cert)
            except (ssl.SSLError, ValueError) as error:
                raise StorageConfigurationError("NEXTCLOUD_CA_CERT must contain a valid PEM certificate") from error
        self.client = httpx.Client(
            auth=(selection.nextcloud_username, selection.nextcloud_app_password),
            timeout=httpx.Timeout(300.0, connect=20.0),
            follow_redirects=True,
            verify=verify,
        )

    def _folder(self, bucket: str) -> str:
        if bucket == self.selection.artifact_bucket:
            return self.selection.nextcloud_artifact_folder
        if bucket == self.selection.source_bucket:
            return self.selection.nextcloud_source_folder
        raise ValueError("Only configured Nextcloud folders are allowed")

    def _url(self, bucket: str, key: str = "") -> str:
        folder = self._folder(bucket)
        segments = [*self.selection.nextcloud_root_path.split("/"), *folder.split("/")]
        if key:
            _safe_path(key, "object key")
            segments.extend(key.split("/"))
        base_path = self._base.path.rstrip("/")
        encoded = "/".join(quote(segment, safe="") for segment in segments)
        return urlunsplit((self._base.scheme, self._base.netloc, f"{base_path}/{encoded}", "", ""))

    @staticmethod
    def _raise_status(response: httpx.Response, operation: str) -> None:
        if response.status_code == 404:
            raise FileNotFoundError("Nextcloud object not found")
        if response.status_code < 200 or response.status_code >= 300:
            raise RuntimeError(f"Nextcloud {operation} failed with HTTP {response.status_code}")

    def _ensure_collections(self, bucket: str, key: str) -> None:
        folder = self._folder(bucket)
        base_path = self._base.path.rstrip("/")
        segments = [*self.selection.nextcloud_root_path.split("/"), *folder.split("/")]
        parent = posixpath.dirname(key)
        if parent:
            segments.extend(parent.split("/"))
        current = base_path
        for segment in segments:
            current += "/" + quote(segment, safe="")
            url = urlunsplit((self._base.scheme, self._base.netloc, current, "", ""))
            response = self.client.request("MKCOL", url)
            if response.status_code not in {201, 405}:
                self._raise_status(response, "folder creation")

    def upload_file(self, bucket: str, key: str, source_path: str, content_type: str, cache_control: str = "") -> None:
        self._ensure_collections(bucket, key)
        headers = {"Content-Type": content_type or "application/octet-stream"}
        if cache_control:
            headers["Cache-Control"] = cache_control
        with open(source_path, "rb") as source:
            response = self.client.put(self._url(bucket, key), content=source, headers=headers)
        self._raise_status(response, "upload")

    def _list_collection(self, bucket: str, key: str) -> list[ET.Element]:
        url = self._url(bucket, key)
        if not url.endswith("/"):
            url += "/"
        with self.client.stream(
            "PROPFIND",
            url,
            content=_PROPFIND_BODY,
            headers={"Depth": "1", "Content-Type": "application/xml; charset=utf-8"},
        ) as response:
            if response.status_code == 404:
                return []
            if response.status_code != 207:
                self._raise_status(response, "directory listing")
            content_length = response.headers.get("content-length", "")
            if content_length.isdigit() and int(content_length) > _MAX_DAV_RESPONSE_BYTES:
                raise RuntimeError("Nextcloud WebDAV listing exceeds the configured response size limit")
            payload = bytearray()
            for chunk in response.iter_bytes(chunk_size=_DAV_READ_CHUNK_BYTES):
                if len(payload) + len(chunk) > _MAX_DAV_RESPONSE_BYTES:
                    raise RuntimeError("Nextcloud WebDAV listing exceeds the configured response size limit")
                payload.extend(chunk)
        try:
            root = ET.fromstring(payload)
        except ET.ParseError as error:
            raise RuntimeError("Nextcloud returned an invalid WebDAV listing") from error
        return root.findall("d:response", _DAV_NS)

    def _list_all(self, bucket: str) -> list[dict]:
        root_url = urlsplit(self._url(bucket))
        root_path = unquote(root_url.path).rstrip("/")
        queue = [""]
        seen = {""}
        objects: list[dict] = []
        while queue:
            current = queue.pop(0)
            if current.count("/") > 32:
                raise RuntimeError("Nextcloud folder nesting exceeds the supported depth")
            for item in self._list_collection(bucket, current):
                href = item.findtext("d:href", default="", namespaces=_DAV_NS)
                if not href:
                    continue
                href_path = unquote(urlsplit(urljoin(self._url(bucket), href)).path).rstrip("/")
                if href_path == root_path or not href_path.startswith(root_path + "/"):
                    continue
                key = href_path[len(root_path) + 1 :]
                if not key or _safe_path(key, "Nextcloud object key") != key:
                    continue
                propstat = item.find("d:propstat", _DAV_NS)
                prop = propstat.find("d:prop", _DAV_NS) if propstat is not None else None
                if prop is None:
                    continue
                is_collection = prop.find("d:resourcetype/d:collection", _DAV_NS) is not None
                if is_collection:
                    if key not in seen:
                        seen.add(key)
                        queue.append(key)
                    continue
                size_text = prop.findtext("d:getcontentlength", default="0", namespaces=_DAV_NS)
                modified_text = prop.findtext("d:getlastmodified", default="", namespaces=_DAV_NS)
                modified = None
                if modified_text:
                    try:
                        modified = email.utils.parsedate_to_datetime(modified_text)
                    except (TypeError, ValueError, OverflowError):
                        pass
                try:
                    size = max(0, int(size_text or 0))
                except ValueError:
                    size = 0
                objects.append({"Key": key, "Size": size, "LastModified": modified})
                if len(objects) > _MAX_LISTED_OBJECTS:
                    raise RuntimeError("Nextcloud folder contains more objects than the configured listing limit")
        return sorted(objects, key=lambda item: item["Key"])

    def list_objects(self, bucket: str, prefix: str = "", continuation_token: str | None = None, max_keys: int = 1000) -> dict:
        self._folder(bucket)
        if prefix:
            _safe_path(prefix.rstrip("/"), "object prefix")
        objects = [item for item in self._list_all(bucket) if item["Key"].startswith(prefix)]
        offset = 0
        if continuation_token:
            try:
                offset = int(base64.urlsafe_b64decode(continuation_token.encode("ascii")).decode("ascii"))
            except (ValueError, UnicodeError) as error:
                raise ValueError("Invalid storage continuation token") from error
            if offset < 0 or offset > len(objects):
                raise ValueError("Storage continuation token is outside the current listing")
        page_size = max(1, min(int(max_keys), 1000))
        page = objects[offset : offset + page_size]
        end = offset + len(page)
        return {
            "Contents": page,
            "IsTruncated": end < len(objects),
            "NextContinuationToken": base64.urlsafe_b64encode(str(end).encode("ascii")).decode("ascii") if end < len(objects) else None,
        }

    def get_object(self, bucket: str, key: str) -> dict:
        response = self.client.get(self._url(bucket, key))
        self._raise_status(response, "object read")
        return {
            "Body": io.BytesIO(response.content),
            "ContentLength": len(response.content),
            "ContentType": response.headers.get("content-type", "application/octet-stream"),
        }

    def head_object(self, bucket: str, key: str) -> dict:
        response = self.client.head(self._url(bucket, key))
        self._raise_status(response, "object metadata read")
        length = response.headers.get("content-length")
        return {"ContentLength": int(length) if length and length.isdigit() else None}

    def download_file(self, bucket: str, key: str, destination: str, callback=None, config=None) -> None:
        del config
        Path(destination).parent.mkdir(parents=True, exist_ok=True)
        with self.client.stream("GET", self._url(bucket, key)) as response:
            self._raise_status(response, "download")
            with open(destination, "wb") as target:
                for chunk in response.iter_bytes(1024 * 1024):
                    if not chunk:
                        continue
                    target.write(chunk)
                    if callback:
                        callback(len(chunk))

    def delete_prefix(self, bucket: str, prefix: str) -> int:
        normalized = prefix.rstrip("/")
        _safe_path(normalized, "object prefix")
        matches = [
            item["Key"]
            for item in self._list_all(bucket)
            if item["Key"] == normalized or item["Key"].startswith(normalized + "/")
        ]
        if not matches:
            return 0
        response = self.client.delete(self._url(bucket, normalized))
        self._raise_status(response, "delete")
        return len(matches)

    def direct_url(self, bucket: str, key: str, expiration: int = 3600, download_name: str | None = None) -> str | None:
        del expiration
        self._folder(bucket)
        if bucket != self.selection.artifact_bucket:
            return None
        _safe_path(key, "object key")
        from urllib.parse import urlencode

        query = {"bucket": bucket, "key": key}
        if download_name:
            if "\r" in download_name or "\n" in download_name:
                raise ValueError("Download filename is invalid")
            query["download"] = download_name
        return "/api/storage/content?" + urlencode(query)


@lru_cache(maxsize=8)
def _provider_for(selection: StorageSelection):
    if selection.provider == "s3":
        client = create_s3_client()
        if client is None:
            raise StorageConfigurationError("S3-compatible storage credentials are not configured")
        return S3StorageProvider(selection, client)
    return NextcloudStorageProvider(selection)


def get_storage_provider():
    """Return the cached implementation selected by the required environment."""
    return _provider_for(load_storage_selection())
