from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import httpx
import pytest

from openshorts.storage.provider import (
    NextcloudStorageProvider,
    StorageConfigurationError,
    StorageSelection,
    load_storage_selection,
)


def test_storage_provider_is_required(monkeypatch):
    monkeypatch.delenv("STORAGE_PROVIDER", raising=False)

    with pytest.raises(StorageConfigurationError, match="STORAGE_PROVIDER is required"):
        load_storage_selection()


def test_storage_provider_rejects_unknown_selection(monkeypatch):
    monkeypatch.setenv("STORAGE_PROVIDER", "local")

    with pytest.raises(StorageConfigurationError, match="must be either s3 or nextcloud"):
        load_storage_selection()


def test_s3_selection_requires_both_buckets(monkeypatch):
    monkeypatch.setenv("STORAGE_PROVIDER", "s3")
    monkeypatch.setenv("AWS_ACCESS_KEY_ID", "test-access")
    monkeypatch.setenv("AWS_SECRET_ACCESS_KEY", "test-secret")
    monkeypatch.setenv("AWS_S3_BUCKET", "openshorts-media")
    monkeypatch.delenv("AWS_S3_SOURCE_BUCKET", raising=False)

    with pytest.raises(StorageConfigurationError, match="AWS_S3_SOURCE_BUCKET is required"):
        load_storage_selection()


def test_nextcloud_selection_requires_webdav_credentials_and_uses_folder_names(monkeypatch):
    monkeypatch.setenv("STORAGE_PROVIDER", "nextcloud")
    monkeypatch.setenv(
        "NEXTCLOUD_WEBDAV_URL",
        "https://drive.example/remote.php/dav/files/openshorts",
    )
    monkeypatch.setenv("NEXTCLOUD_USERNAME", "openshorts")
    monkeypatch.setenv("NEXTCLOUD_APP_PASSWORD", "app-token")
    monkeypatch.setenv("NEXTCLOUD_ROOT_PATH", "Apps")
    monkeypatch.setenv("NEXTCLOUD_ARTIFACT_FOLDER", "openshorts-media")
    monkeypatch.setenv("NEXTCLOUD_SOURCE_FOLDER", "youtube-downloads")

    selection = load_storage_selection()

    assert selection.provider == "nextcloud"
    assert selection.artifact_bucket == "openshorts-media"
    assert selection.source_bucket == "youtube-downloads"


def test_nextcloud_selection_rejects_nested_storage_folders(monkeypatch):
    monkeypatch.setenv("STORAGE_PROVIDER", "nextcloud")
    monkeypatch.setenv("NEXTCLOUD_WEBDAV_URL", "https://drive.example/remote.php/dav/files/user")
    monkeypatch.setenv("NEXTCLOUD_USERNAME", "user")
    monkeypatch.setenv("NEXTCLOUD_APP_PASSWORD", "app-token")
    monkeypatch.setenv("NEXTCLOUD_ROOT_PATH", "Apps")
    monkeypatch.setenv("NEXTCLOUD_ARTIFACT_FOLDER", "media")
    monkeypatch.setenv("NEXTCLOUD_SOURCE_FOLDER", "media/sources")

    with pytest.raises(StorageConfigurationError, match="separate, non-nested folders"):
        load_storage_selection()


def test_nextcloud_selection_rejects_webdav_path_traversal(monkeypatch):
    monkeypatch.setenv("STORAGE_PROVIDER", "nextcloud")
    monkeypatch.setenv(
        "NEXTCLOUD_WEBDAV_URL",
        "https://drive.example/remote.php/%2e%2e/files/user",
    )
    monkeypatch.setenv("NEXTCLOUD_USERNAME", "user")
    monkeypatch.setenv("NEXTCLOUD_APP_PASSWORD", "app-token")

    with pytest.raises(StorageConfigurationError, match="contains an invalid path"):
        load_storage_selection()


def test_nextcloud_selection_requires_https(monkeypatch):
    monkeypatch.setenv("STORAGE_PROVIDER", "nextcloud")
    monkeypatch.setenv("NEXTCLOUD_WEBDAV_URL", "http://drive.example/remote.php/dav/files/user")
    monkeypatch.setenv("NEXTCLOUD_USERNAME", "user")
    monkeypatch.setenv("NEXTCLOUD_APP_PASSWORD", "app-token")

    with pytest.raises(StorageConfigurationError, match="absolute HTTPS WebDAV URL"):
        load_storage_selection()


def test_nextcloud_ca_certificate_is_used_with_tls_verification(monkeypatch):
    monkeypatch.setenv("STORAGE_PROVIDER", "nextcloud")
    monkeypatch.setenv("NEXTCLOUD_WEBDAV_URL", "https://drive.example/remote.php/dav/files/user")
    monkeypatch.setenv("NEXTCLOUD_USERNAME", "user")
    monkeypatch.setenv("NEXTCLOUD_APP_PASSWORD", "app-token")
    monkeypatch.setenv("NEXTCLOUD_CA_CERT", r"test-ca-pem")
    selection = load_storage_selection()
    expected_context = object()
    client_options = {}

    monkeypatch.setattr("openshorts.storage.provider.ssl.create_default_context", lambda **kwargs: expected_context if kwargs == {"cadata": "test-ca-pem"} else None)
    monkeypatch.setattr("openshorts.storage.provider.httpx.Client", lambda **kwargs: client_options.update(kwargs) or object())

    NextcloudStorageProvider(selection)

    assert selection.nextcloud_ca_cert == "test-ca-pem"
    assert client_options["verify"] is expected_context


def test_nextcloud_ca_certificate_decodes_escaped_newlines(monkeypatch):
    monkeypatch.setenv("STORAGE_PROVIDER", "nextcloud")
    monkeypatch.setenv("NEXTCLOUD_WEBDAV_URL", "https://drive.example/remote.php/dav/files/user")
    monkeypatch.setenv("NEXTCLOUD_USERNAME", "user")
    monkeypatch.setenv("NEXTCLOUD_APP_PASSWORD", "app-token")
    monkeypatch.setenv("NEXTCLOUD_CA_CERT", r"-----BEGIN CERTIFICATE-----\nencoded\n-----END CERTIFICATE-----")

    selection = load_storage_selection()

    assert selection.nextcloud_ca_cert == "-----BEGIN CERTIFICATE-----\nencoded\n-----END CERTIFICATE-----"


def test_nextcloud_rejects_invalid_ca_certificate(monkeypatch):
    monkeypatch.setenv("STORAGE_PROVIDER", "nextcloud")
    monkeypatch.setenv("NEXTCLOUD_WEBDAV_URL", "https://drive.example/remote.php/dav/files/user")
    monkeypatch.setenv("NEXTCLOUD_USERNAME", "user")
    monkeypatch.setenv("NEXTCLOUD_APP_PASSWORD", "app-token")
    monkeypatch.setenv("NEXTCLOUD_CA_CERT", "invalid")
    selection = load_storage_selection()

    def reject_certificate(**kwargs):
        raise ValueError("bad certificate")

    monkeypatch.setattr("openshorts.storage.provider.ssl.create_default_context", reject_certificate)
    with pytest.raises(StorageConfigurationError, match="NEXTCLOUD_CA_CERT must contain a valid PEM certificate"):
        NextcloudStorageProvider(selection)


def test_nextcloud_provider_uploads_and_lists_through_webdav(tmp_path: Path):
    requests = []

    def handle(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        if request.method == "MKCOL":
            return httpx.Response(201)
        if request.method == "PUT":
            return httpx.Response(201)
        if request.method == "PROPFIND":
            return httpx.Response(
                207,
                text='''<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">
<d:response><d:href>/remote.php/dav/files/alice/Apps/youtube-downloads/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>
<d:response><d:href>/remote.php/dav/files/alice/Apps/youtube-downloads/source.mp4</d:href><d:propstat><d:prop><d:resourcetype/><d:getcontentlength>5</d:getcontentlength><d:getlastmodified>Mon, 02 Jan 2006 15:04:05 GMT</d:getlastmodified></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>
</d:multistatus>''',
            )
        raise AssertionError(f"unexpected WebDAV request: {request.method}")

    client = httpx.Client(
        auth=("alice", "app-token"),
        transport=httpx.MockTransport(handle),
    )
    selection = StorageSelection(
        provider="nextcloud",
        artifact_bucket="openshorts-media",
        source_bucket="youtube-downloads",
        nextcloud_webdav_url="https://drive.example/remote.php/dav/files/alice",
        nextcloud_username="alice",
        nextcloud_app_password="app-token",
        nextcloud_root_path="Apps",
        nextcloud_artifact_folder="openshorts-media",
        nextcloud_source_folder="youtube-downloads",
    )
    provider = NextcloudStorageProvider(selection, client=client)
    source_path = tmp_path / "clip.mp4"
    source_path.write_bytes(b"video")

    provider.upload_file("openshorts-media", "job-1/master/clip.mp4", str(source_path), "video/mp4")
    page = provider.list_objects("youtube-downloads", max_keys=10)

    assert page["Contents"][0]["Key"] == "source.mp4"
    assert page["Contents"][0]["Size"] == 5
    assert any(request.method == "PUT" for request in requests)
    assert all(request.headers.get("authorization") for request in requests)


def test_nextcloud_provider_rejects_oversized_webdav_listing():
    oversized_payload = b"x" * (4 * 1024 * 1024 + 1)
    client = httpx.Client(
        transport=httpx.MockTransport(lambda _request: httpx.Response(207, content=oversized_payload)),
    )
    selection = StorageSelection(
        provider="nextcloud",
        artifact_bucket="openshorts-media",
        source_bucket="youtube-downloads",
        nextcloud_webdav_url="https://drive.example/remote.php/dav/files/alice",
        nextcloud_username="alice",
        nextcloud_app_password="app-token",
    )
    provider = NextcloudStorageProvider(selection, client=client)

    with pytest.raises(RuntimeError, match="exceeds the configured response size limit"):
        provider.list_objects("youtube-downloads")


def test_nextcloud_provider_bounds_chunked_webdav_listing_without_content_length():
    class OversizedStream(httpx.SyncByteStream):
        def __iter__(self):
            for _ in range(65):
                yield b"x" * (64 * 1024)

        def close(self):
            pass

    client = httpx.Client(
        transport=httpx.MockTransport(lambda _request: httpx.Response(207, stream=OversizedStream())),
    )
    selection = StorageSelection(
        provider="nextcloud",
        artifact_bucket="openshorts-media",
        source_bucket="youtube-downloads",
        nextcloud_webdav_url="https://drive.example/remote.php/dav/files/alice",
        nextcloud_username="alice",
        nextcloud_app_password="app-token",
    )
    provider = NextcloudStorageProvider(selection, client=client)

    with pytest.raises(RuntimeError, match="exceeds the configured response size limit"):
        provider.list_objects("youtube-downloads")


def test_nextcloud_direct_url_stays_on_backend_proxy():
    selection = StorageSelection(
        provider="nextcloud",
        artifact_bucket="openshorts-media",
        source_bucket="youtube-downloads",
        nextcloud_webdav_url="https://drive.example/remote.php/dav/files/alice",
        nextcloud_username="alice",
        nextcloud_app_password="app-token",
        nextcloud_root_path="Apps",
        nextcloud_artifact_folder="openshorts-media",
        nextcloud_source_folder="youtube-downloads",
    )
    provider = NextcloudStorageProvider(selection, client=httpx.Client(transport=httpx.MockTransport(lambda _request: httpx.Response(200))))

    result = provider.direct_url("openshorts-media", "job-1/master/clip.mp4")
    parsed = urlsplit(result)

    assert parsed.path == "/api/storage/content"
    assert parse_qs(parsed.query) == {
        "bucket": ["openshorts-media"],
        "key": ["job-1/master/clip.mp4"],
    }
