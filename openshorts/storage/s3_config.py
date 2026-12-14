"""Configuration and client construction for the single S3-compatible store."""

from __future__ import annotations

import os
from dataclasses import dataclass

import boto3
from botocore.config import Config


@dataclass(frozen=True)
class S3CompatibleSettings:
    endpoint_url: str
    public_endpoint_url: str
    region: str
    access_key: str
    secret_key: str
    force_path_style: bool
    artifact_bucket: str
    source_bucket: str
    public_url_base: str
    video_cache_control: str
    download_max_concurrency: int
    download_multipart_threshold_mb: int
    download_multipart_chunksize_mb: int


def _positive_int(name: str, default: int) -> int:
    try:
        value = int(os.environ.get(name, str(default)))
    except (TypeError, ValueError):
        return default
    return max(1, value)


def get_s3_settings() -> S3CompatibleSettings:
    endpoint_url = os.environ.get("AWS_S3_ENDPOINT_URL", "").strip()
    public_endpoint_url = os.environ.get("AWS_S3_PUBLIC_ENDPOINT_URL", "").strip()
    force_path_style = os.environ.get("AWS_S3_FORCE_PATH_STYLE", "true").strip().lower()
    return S3CompatibleSettings(
        endpoint_url=endpoint_url,
        public_endpoint_url=public_endpoint_url or endpoint_url,
        region=os.environ.get("AWS_REGION", "eu-west-3").strip() or "eu-west-3",
        access_key=os.environ.get("AWS_ACCESS_KEY_ID", "").strip(),
        secret_key=os.environ.get("AWS_SECRET_ACCESS_KEY", "").strip(),
        force_path_style=force_path_style in {"1", "true", "yes", "on"},
        artifact_bucket=os.environ.get("AWS_S3_BUCKET", "").strip(),
        source_bucket=os.environ.get("AWS_S3_SOURCE_BUCKET", "youtube-downloads").strip()
        or "youtube-downloads",
        public_url_base=os.environ.get("AWS_S3_PUBLIC_URL_BASE", "").strip(),
        video_cache_control=os.environ.get(
            "OBJECT_STORAGE_VIDEO_CACHE_CONTROL",
            "public, max-age=31536000, immutable",
        ).strip(),
        download_max_concurrency=_positive_int("OBJECT_STORAGE_DOWNLOAD_MAX_CONCURRENCY", 16),
        download_multipart_threshold_mb=_positive_int(
            "OBJECT_STORAGE_DOWNLOAD_MULTIPART_THRESHOLD_MB", 32
        ),
        download_multipart_chunksize_mb=_positive_int(
            "OBJECT_STORAGE_DOWNLOAD_MULTIPART_CHUNKSIZE_MB", 64
        ),
    )


def create_s3_client(*, public_endpoint: bool = False):
    settings = get_s3_settings()
    if not settings.access_key or not settings.secret_key:
        return None

    endpoint_url = (
        settings.public_endpoint_url if public_endpoint else settings.endpoint_url
    )
    client_kwargs = {
        "aws_access_key_id": settings.access_key,
        "aws_secret_access_key": settings.secret_key,
        "region_name": settings.region,
        "config": Config(
            signature_version="s3v4",
            s3={
                "addressing_style": "path"
                if endpoint_url or settings.force_path_style
                else "auto"
            },
        ),
    }
    if endpoint_url:
        client_kwargs["endpoint_url"] = endpoint_url
    return boto3.client("s3", **client_kwargs)
