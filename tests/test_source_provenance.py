import pytest

from main import parse_source_object_argument


@pytest.fixture(autouse=True)
def configured_source_provider(monkeypatch):
    monkeypatch.setenv("STORAGE_PROVIDER", "s3")
    monkeypatch.setenv("AWS_ACCESS_KEY_ID", "test-access")
    monkeypatch.setenv("AWS_SECRET_ACCESS_KEY", "test-secret")
    monkeypatch.setenv("AWS_S3_BUCKET", "openshorts-media")
    monkeypatch.setenv("AWS_S3_SOURCE_BUCKET", "youtube-downloads")


def test_parse_source_object_argument_normalizes_allowlisted_reference():
    assert parse_source_object_argument(
        '{"bucket":"youtube-downloads","key":"/videos/source.bin"}'
    ) == {
        "bucket": "youtube-downloads",
        "key": "videos/source.bin",
    }


def test_parse_source_object_argument_rejects_invalid_json_or_bucket():
    with pytest.raises(ValueError, match="JSON"):
        parse_source_object_argument("not-json")
    with pytest.raises(ValueError, match="source bucket"):
        parse_source_object_argument(
            '{"bucket":"other","key":"videos/source.bin"}'
        )
