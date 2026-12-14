import os
import json
from urllib.parse import parse_qs, urlparse
from dotenv import load_dotenv
load_dotenv()
from boto3.s3.transfer import TransferConfig
import logging
from openshorts.rendering.video_output_validation import validate_clip_output
from openshorts.observability.audit_capture import get_audit_emitter
from openshorts.storage.provider import get_storage_provider, load_storage_selection
from openshorts.storage.s3_config import get_s3_settings

# Configure silent logging for boto3 and botocore
logging.getLogger('boto3').setLevel(logging.CRITICAL)
logging.getLogger('botocore').setLevel(logging.CRITICAL)
logging.getLogger('s3transfer').setLevel(logging.CRITICAL)

logger = logging.getLogger(__name__)
logger.setLevel(logging.INFO)

def upload_file_to_storage(file_path, bucket_name, object_key):
    """
    Upload a file through the selected storage provider.
    """
    settings = get_s3_settings() if load_storage_selection().provider == "s3" else None
    audit_url = (
        settings.endpoint_url or f"https://s3.{settings.region}.amazonaws.com/{bucket_name}/{object_key}"
        if settings
        else os.environ.get("NEXTCLOUD_WEBDAV_URL", "")
    )
    audit = get_audit_emitter()
    audit_event_id = audit.start_request(
        name="artifact.upload",
        url=audit_url,
        method="PUT",
        binary=True,
        metadata={"bucket": bucket_name, "key": object_key},
    )

    try:
        import mimetypes
        content_type, _ = mimetypes.guess_type(file_path)
        if not content_type and file_path.lower().endswith('.mp4'):
            content_type = 'video/mp4'
        elif not content_type:
            content_type = 'application/octet-stream'
            
        cache_control = settings.video_cache_control if settings and content_type.startswith("video/") else ""
        get_storage_provider().upload_file(
            bucket_name,
            object_key,
            file_path,
            content_type,
            cache_control=cache_control,
        )
        audit.finish_request(
            audit_event_id,
            status_code=200,
            response_bytes=os.path.getsize(file_path) if os.path.exists(file_path) else 0,
            binary=True,
        )
        return True
    except Exception as error:
        audit.finish_request(audit_event_id, status="failed", error=str(error), binary=True)
        return False


import time as time_module
from datetime import datetime

# Simple in-memory cache for gallery clips
_clips_cache = {
    "data": None,
    "timestamp": 0
}
CACHE_TTL_SECONDS = 300  # 5 minutes

def get_s3_download_config():
    """Return bounded multipart settings for S3-compatible downloads."""
    megabyte = 1024 * 1024
    settings = get_s3_settings()
    return TransferConfig(
        multipart_threshold=settings.download_multipart_threshold_mb * megabyte,
        multipart_chunksize=settings.download_multipart_chunksize_mb * megabyte,
        max_concurrency=settings.download_max_concurrency,
        use_threads=True,
    )


def generate_storage_url(bucket_name, object_key, expiration=3600):
    """Return a browser URL for an object from the selected provider."""
    try:
        return get_storage_provider().direct_url(bucket_name, object_key, expiration)
    except Exception as error:
        logger.error("Could not create storage URL: %s", error)
        return None


def resolve_clip_video_url(bucket_name, job_id, base_name, clip, clip_index):
    """Generate a fresh URL instead of reusing an expired metadata signature."""
    stored_url = str(clip.get("video_url") or clip.get("url") or "").strip()
    if stored_url.startswith(("http://", "https://")):
        clip_filename = os.path.basename(urlparse(stored_url).path)
    else:
        parsed_stored_url = urlparse(stored_url)
        stored_key = parse_qs(parsed_stored_url.query).get("key", [""])[0]
        clip_filename = os.path.basename(stored_key or parsed_stored_url.path)
    if not clip_filename:
        clip_filename = f"{base_name}_clip_{clip_index + 1}.mp4"

    clip_id = str(clip.get("render_job_id") or job_id)
    clip_key = artifact_object_key(job_id, clip_filename, clip_id=clip_id)
    return generate_storage_url(bucket_name, clip_key, expiration=7200) or stored_url

def list_all_clips(bucket_name=None, limit=50, force_refresh=False):
    """
    List recent clips from the artifact folder by finding metadata files.
    Returns a list of dicts containing clip info and signed URLs.
    
    Args:
        bucket_name: provider bucket/folder name (defaults to configured artifact storage)
        limit: Maximum number of clips to return (default 50 for speed)
        force_refresh: If True, bypass cache
    """
    global _clips_cache
    
    # Check cache first
    now = time_module.time()
    if not force_refresh and _clips_cache["data"] is not None:
        if now - _clips_cache["timestamp"] < CACHE_TTL_SECONDS:
            cached = _clips_cache["data"]
            return cached[:limit] if limit else cached
    
    if not bucket_name:
        bucket_name = load_storage_selection().artifact_bucket

    if not bucket_name:
        return []

    storage_client = get_storage_provider()
    if not storage_client:
        return []

    all_clips = []
    
    try:
        # List all objects in bucket
        # Note: For very large buckets, pagination is needed. 
        # Assuming reasonable size for now, but adding continuation token support is best practice.
        metadata_files = []
        continuation_token = None
        while True:
            page = storage_client.list_objects(bucket_name, continuation_token=continuation_token)
            metadata_files.extend(
                obj for obj in page["Contents"] if str(obj.get("Key", "")).endswith("_metadata.json")
            )
            if not page["IsTruncated"]:
                break
            continuation_token = page["NextContinuationToken"]
            if not continuation_token:
                break
        
        # Sort metadata by LastModified (newest first)
        metadata_files.sort(
            key=lambda item: item["LastModified"].timestamp() if item.get("LastModified") else 0,
            reverse=True,
        )

        for meta_obj in metadata_files:
            key = meta_obj['Key']
            # key format: {job_id}/..._metadata.json
            
            # Read metadata content
            try:
                obj_resp = storage_client.get_object(bucket_name, key)
                content = obj_resp['Body'].read().decode('utf-8')
                data = json.loads(content)
                
                parts = key.split('/')
                job_id = parts[0] if len(parts) > 1 else "unknown"
                # Filename base for clips in same folder
                # Meta key: "job_id/filename_metadata.json"
                # Base name in metadata usually matches filename without ext
                meta_filename = os.path.basename(key) 
                base_name = meta_filename.replace('_metadata.json', '')
                
                clips_data = data.get('shorts', [])
                
                for i, clip in enumerate(clips_data):
                    resolved_url = resolve_clip_video_url(
                        bucket_name,
                        job_id,
                        base_name,
                        clip,
                        i,
                    )
                    
                    if resolved_url:
                        clip_entry = {
                            "job_id": job_id,
                            "index": i,
                            "url": resolved_url,
                            "video_url": resolved_url,
                            "title": clip.get('video_title_for_youtube_short', 'Untitled Clip'),
                            "tiktok_desc": clip.get('video_description_for_tiktok', ''),
                            "insta_desc": clip.get('video_description_for_instagram', ''),
                            "created_at": meta_obj['LastModified'].isoformat() if meta_obj.get("LastModified") else None,
                            "duration": clip.get('end', 0) - clip.get('start', 0)
                        }

                        for key in (
                            "thumbnail_url",
                            "poster_url",
                            "preview_image_url",
                            "image_url",
                            "actor_url",
                        ):
                            value = clip.get(key)
                            if value:
                                clip_entry[key] = value

                        all_clips.append({
                            **clip_entry,
                        })
                        
                        # Early exit if we have enough clips
                        if limit and len(all_clips) >= limit:
                            break
                
                # Early exit if we have enough clips
                if limit and len(all_clips) >= limit:
                    break

            except Exception as e:
                logger.error(f"Error processing metadata {key}: {e}")
                continue

    except Exception as e:
        logger.error(f"Error listing storage objects: {e}")
        return []
    
    # Update cache with full results (keep for pagination later)
    _clips_cache["data"] = all_clips
    _clips_cache["timestamp"] = now

    return all_clips[:limit] if limit else all_clips

def _load_clip_output_policies(directory):
    policies = {}
    for filename in os.listdir(directory):
        if not filename.endswith("_metadata.json"):
            continue
        try:
            with open(os.path.join(directory, filename), "r", encoding="utf-8") as handle:
                metadata = json.load(handle)
        except (OSError, TypeError, ValueError):
            continue

        base_name = filename[:-len("_metadata.json")]
        for index, clip in enumerate(metadata.get("shorts", [])):
            if not isinstance(clip, dict):
                continue
            video_filename = clip.get("video_filename") or f"{base_name}_clip_{index + 1}.mp4"
            expected = (
                clip.get("output_width"),
                clip.get("output_height"),
                clip.get("output_fps"),
            )
            if all(value is not None for value in expected):
                policies[video_filename] = {
                    "width": int(expected[0]),
                    "height": int(expected[1]),
                    "fps": float(expected[2]),
                    "source_has_audio": bool(clip.get("source_has_audio", False)),
                }
    return policies


def artifact_object_key(job_id, relative_name, clip_id=None):
    """Return the canonical object key for a job artifact."""
    relative_name = str(relative_name).replace("\\", "/").lstrip("/")
    job_id = str(job_id).strip()
    normalized_name = relative_name.lower()
    if (
        normalized_name == "source.mp4"
        or normalized_name.startswith("source.")
        or normalized_name.startswith("master_")
        or normalized_name.endswith("_metadata.json")
    ):
        return f"{job_id}/master/{relative_name}"
    clip_id = str(clip_id or job_id).strip()
    return f"{job_id}/clips/{clip_id}/{relative_name}"


def upload_job_artifacts(directory, job_id, excluded_paths=None, include_paths=None, clip_id=None):
    """
    Upload all generated clips and metadata for a job to S3.
    """
    bucket_name = load_storage_selection().artifact_bucket
    if not bucket_name:
        return False
    
    if not os.path.exists(directory):
        return False

    excluded_paths = {
        str(path).replace("\\", "/").lstrip("/")
        for path in (excluded_paths or ())
    }
    include_paths = {
        str(path).replace("\\", "/").lstrip("/")
        for path in (include_paths or ())
    }
    output_policies = _load_clip_output_policies(directory)
    eligible_count = 0
    all_uploaded = True
    for current_root, _, filenames in os.walk(directory):
        for filename in filenames:
            relative_name = os.path.relpath(os.path.join(current_root, filename), directory).replace(os.sep, "/")
            if relative_name in excluded_paths:
                continue
            if include_paths and relative_name not in include_paths:
                continue
            # Upload media, metadata, manifests, and sidecars while skipping scratch files.
            normalized_filename = filename.lower()
            if (
                not normalized_filename.endswith((".mp4", ".json", ".srt"))
                or normalized_filename.startswith("temp_")
                or "_temp_video" in normalized_filename
                or normalized_filename == "_source_analysis.json"
                or normalized_filename == "clip_statuses.json"
            ):
                continue
            file_path = os.path.join(current_root, filename)
            policy = output_policies.get(filename)
            if normalized_filename.endswith(".mp4") and policy:
                try:
                    validate_clip_output(
                        file_path,
                        expected_width=policy["width"],
                        expected_height=policy["height"],
                        expected_fps=policy["fps"],
                        source_has_audio=policy["source_has_audio"],
                    )
                except (OSError, TypeError, ValueError) as error:
                    logger.warning("Skipping invalid clip artifact %s: %s", relative_name, error)
                    all_uploaded = False
                    continue
            s3_key = artifact_object_key(job_id, relative_name, clip_id=clip_id)
            eligible_count += 1
            if not upload_file_to_storage(file_path, bucket_name, s3_key):
                all_uploaded = False

    return eligible_count > 0 and all_uploaded


def hydrate_job_artifacts(directory, job_id):
    """Restore a job's media/metadata into its temporary worker directory."""
    bucket_name = load_storage_selection().artifact_bucket
    job_id = str(job_id or "").strip()
    client = get_storage_provider()
    if not bucket_name or not job_id or not client:
        return 0

    output_path = os.path.abspath(directory)
    os.makedirs(output_path, exist_ok=True)
    hydrated = 0
    seen_keys = set()
    for prefix in (f"{job_id}/master/",):
        token = None
        while True:
            page = client.list_objects(bucket_name, prefix=prefix, continuation_token=token)
            for item in page.get("Contents", []):
                key = str(item.get("Key") or "")
                if key in seen_keys:
                    continue
                seen_keys.add(key)
                filename = key[len(prefix):] if key.startswith(prefix) else ""
                if not filename or not filename.endswith((".mp4", ".json", ".srt")):
                    continue
                destination = os.path.join(output_path, filename)
                if not os.path.abspath(destination).startswith(output_path + os.sep):
                    continue
                if os.path.isfile(destination) and os.path.getsize(destination) > 0:
                    continue
                os.makedirs(os.path.dirname(destination), exist_ok=True)
                client.download_file(bucket_name, key, destination, config=get_s3_download_config() if load_storage_selection().provider == "s3" else None)
                hydrated += 1
            if not page["IsTruncated"]:
                break
            token = page["NextContinuationToken"]
            if not token:
                break
    return hydrated


def delete_job_artifacts(job_id):
    """
    Delete all generated clips and metadata for a job from S3.
    """
    bucket_name = load_storage_selection().artifact_bucket
    storage_client = get_storage_provider()
    if not storage_client:
        return 0

    prefix = f"{job_id}/"
    try:
        deleted = storage_client.delete_prefix(bucket_name, prefix)
        # Invalidate clips cache
        global _clips_cache
        _clips_cache["data"] = None
        return deleted
    except Exception as e:
        logger.error(f"Failed to delete job artifacts for {job_id}: {e}")
        return 0
