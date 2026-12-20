import json
import shutil
from unittest.mock import patch
from pathlib import Path

import pytest

from python_worker import (
    _legacy_api,
    build_clip_generation_command,
    build_clip_render_command,
    build_clip_generation_environment,
    handle_request,
    load_generation_result,
    cleanup_generation_scratch,
    cleanup_uploaded_clip_files,
    _run_clip_generation,
    _persist_clip_url,
    upload_generation_artifacts,
    parse_request,
)


def test_handle_request_generates_clip_info_with_source_context(monkeypatch, capsys):
    from types import SimpleNamespace

    seen = {}
    config = SimpleNamespace(
        is_gemini=lambda: False,
        api_key="",
        analyze_model="analyze-model",
        text_model="text-model",
    )

    monkeypatch.setattr("openshorts.ai.ai_client.load_ai_config", lambda headers: config)

    def fake_chat_json(_config, prompt, **_kwargs):
        seen["prompt"] = prompt
        return {
            "video_title_for_youtube_short": "Rubius compra el upgrade final del arma en Meltopia",
            "video_description_for_tiktok": "Rubius compra el último upgrade del arma 🔥",
            "video_description_for_instagram": "Rubius desbloquea la mejora final 😭🔥",
            "viral_hook_text": "ESTO LO CAMBIA TODO",
        }

    monkeypatch.setattr("openshorts.ai.ai_client.chat_json", fake_chat_json)

    handle_request(
        {
            "id": "clip-info-1",
            "operation": "clip_info",
            "payload": {
                "title": "Selected clip title",
                "output_language": "it",
                "caption": "Selected clip caption",
                "instagram_caption": "Selected Instagram caption",
                "subtitle_text": "Texto editado del rango actual",
                "trim_start_seconds": 120,
                "trim_end_seconds": 158,
                "source_metadata": {
                    "title": "Rubius juega Meltopia",
                    "channel": "Rubius",
                    "categories": ["Gaming"],
                    "description": "Promotional source description",
                    "source_url": "https://example.com/source",
                    "tags": ["rubius", "meltopia"],
                },
                "source_context": {"what": "Meltopia upgrade"},
            },
            "headers": {},
        }
    )

    event = json.loads(capsys.readouterr().out.strip())
    assert event["result"]["video_title_for_youtube_short"].startswith("Rubius compra")
    assert "Texto editado del rango actual" in seen["prompt"]
    assert "Selected clip title" in seen["prompt"]
    assert "language it (ISO 639-1)" in seen["prompt"]
    assert "Selected clip caption" in seen["prompt"]
    assert "Selected Instagram caption" in seen["prompt"]
    assert "Meltopia upgrade" in seen["prompt"]
    assert "120" in seen["prompt"] and "158" in seen["prompt"]
    assert "Rubius juega Meltopia" in seen["prompt"]
    assert '"channel": "Rubius"' in seen["prompt"]
    assert '"categories": ["Gaming"]' in seen["prompt"]
    assert "Promotional source description" not in seen["prompt"]
    assert "https://example.com/source" not in seen["prompt"]
    assert "rubius" not in seen["prompt"]
    assert "meltopia" not in seen["prompt"]


def test_handle_request_generates_hashtags_with_source_metadata(monkeypatch, capsys):
    from types import SimpleNamespace

    seen = {}
    config = SimpleNamespace(
        is_gemini=lambda: False,
        api_key="",
        analyze_model="analyze-model",
        text_model="text-model",
    )
    monkeypatch.setattr("openshorts.ai.ai_client.load_ai_config", lambda headers: config)

    def fake_chat_json(_config, prompt, **_kwargs):
        seen["prompt"] = prompt
        return {"hashtags": ["#Meltopia", "#Rubius"]}

    monkeypatch.setattr("openshorts.ai.ai_client.chat_json", fake_chat_json)
    handle_request(
        {
            "id": "hashtags-1",
            "operation": "hashtags",
            "payload": {
                "title": "Rubius compra el upgrade final",
                "caption": "Compra el último upgrade 🔥",
                "subtitle_text": "Texto actual",
                "source_metadata": {
                    "title": "Hice un MEGA-AGUJERO de Hielo",
                    "channel": "Rubius Z",
                    "categories": ["Gaming"],
                    "description": "Promotional source description",
                    "source_url": "https://example.com/source",
                    "tags": ["Meltopia"],
                },
                "source_context": {"what": "upgrade final"},
            },
            "headers": {},
        }
    )

    event = json.loads(capsys.readouterr().out.strip())
    assert event["result"]["hashtags"] == ["#Meltopia", "#Rubius"]
    assert "SOURCE METADATA" in seen["prompt"]
    assert "Hice un MEGA-AGUJERO de Hielo" in seen["prompt"]
    assert '"channel": "Rubius Z"' in seen["prompt"]
    assert '"categories": ["Gaming"]' in seen["prompt"]
    assert "Promotional source description" not in seen["prompt"]
    assert "https://example.com/source" not in seen["prompt"]
    assert '"tags": ["Meltopia"]' in seen["prompt"]
    assert "SOURCE CONTEXT" in seen["prompt"]


def test_handle_request_generates_valid_subtitle_reactions(monkeypatch, capsys):
    from types import SimpleNamespace

    seen = {}
    config = SimpleNamespace(
        is_gemini=lambda: False,
        api_key="",
        analyze_model="analyze-model",
        text_model="text-model",
    )
    monkeypatch.setattr("openshorts.ai.ai_client.load_ai_config", lambda headers: config)

    def fake_chat_json(_config, prompt, **_kwargs):
        seen["prompt"] = prompt
        return {"reactions": [{"cueIndex": 0, "emojis": ["😱", "💥", "😱"]}]}

    monkeypatch.setattr("openshorts.ai.ai_client.chat_json", fake_chat_json)
    handle_request(
        {
            "id": "reactions-1",
            "operation": "subtitle_reactions",
            "payload": {
                "cues": [
                    {"index": 0, "text": "That was close", "startMs": 0, "endMs": 900}
                ]
            },
            "headers": {"X-AI-Provider": "lmstudio"},
        }
    )

    event = json.loads(capsys.readouterr().out.strip().splitlines()[-1])
    assert "That was close" in seen["prompt"]
    assert "Return JSON only" in seen["prompt"]
    assert event["result"] == {"reactions": [{"cueIndex": 0, "emojis": ["😱", "💥"]}]}


def test_handle_request_reports_empty_subtitle_reactions(monkeypatch, capsys):
    monkeypatch.setattr(
        "openshorts.ai.ai_client.chat_json",
        lambda *_args, **_kwargs: {"reactions": []},
    )
    handle_request(
        {
            "id": "reactions-2",
            "operation": "subtitle_reactions",
            "payload": {
                "cues": [{"index": 0, "text": "Hello", "startMs": 0, "endMs": 500}]
            },
            "headers": {"X-AI-Provider": "lmstudio"},
        }
    )

    event = json.loads(capsys.readouterr().out.strip().splitlines()[-1])
    assert event["type"] == "error"
    assert event["error"] == "AI returned no usable subtitle reactions"


def _call_subtitle_censor_worker(monkeypatch, capsys, response):
    from types import SimpleNamespace

    config = SimpleNamespace(
        is_gemini=lambda: False,
        api_key="",
        analyze_model="analyze-model",
        text_model="text-model",
    )
    monkeypatch.setattr("openshorts.ai.ai_client.load_ai_config", lambda _headers: config)
    monkeypatch.setattr("openshorts.ai.ai_client.chat_json", lambda *_args, **_kwargs: response)
    cues = [
        {
            "index": cue_index,
            "text": "safe text 🍆",
            "startMs": 1000,
            "endMs": 2000,
            "words": [
                {"index": word_index, "text": word}
                for word_index, word in enumerate(("safe", "text", "🍆"))
            ],
        }
        for cue_index in (0, 1)
    ]

    handle_request(
        {
            "id": "censor-adversarial",
            "operation": "subtitle_censor_detections",
            "payload": {"language": "it", "cues": cues},
            "headers": {"X-AI-Provider": "lmstudio"},
        }
    )
    return json.loads(capsys.readouterr().out.strip().splitlines()[-1])


@pytest.mark.parametrize(
    "detection",
    [
        {
            "cueIndex": 0.5,
            "wordStartIndex": 0,
            "wordEndIndex": 0,
            "category": "sexual_content",
            "confidence": 0.99,
        },
        {
            "cueIndex": 0,
            "wordStartIndex": 0.5,
            "wordEndIndex": 0.5,
            "category": "sexual_content",
            "confidence": 0.99,
        },
        {
            "cueIndex": True,
            "wordStartIndex": 0,
            "wordEndIndex": 0,
            "category": "sexual_content",
            "confidence": 0.99,
        },
        {
            "cueIndex": 0,
            "wordStartIndex": True,
            "wordEndIndex": True,
            "category": "sexual_content",
            "confidence": 0.99,
        },
        {
            "cueIndex": 0,
            "wordStartIndex": 2,
            "wordEndIndex": 2,
            "category": "sexual_content",
            "confidence": True,
        },
        {
            "cueIndex": 0,
            "wordStartIndex": 2,
            "wordEndIndex": 2,
            "category": "sexual_content",
            "confidence": "0.99",
        },
    ],
)
def test_censor_worker_rejects_coerced_indexes_and_non_numeric_confidence(
    monkeypatch, capsys, detection
):
    event = _call_subtitle_censor_worker(
        monkeypatch, capsys, {"detections": [detection]}
    )

    assert event["result"] == {"detections": []}


def test_censor_worker_keeps_a_valid_integral_span_once(monkeypatch, capsys):
    detection = {
        "cueIndex": 0.0,
        "wordStartIndex": 1.0,
        "wordEndIndex": 2.0,
        "category": "sexual_content",
        "confidence": 0.99,
    }
    event = _call_subtitle_censor_worker(
        monkeypatch, capsys, {"detections": [detection, detection]}
    )

    assert event["result"] == {
        "detections": [
            {
                "cueIndex": 0,
                "wordStartIndex": 1,
                "wordEndIndex": 2,
                "category": "sexual_content",
                "confidence": 0.99,
            }
        ]
    }


def test_parse_request_requires_id_and_operation():
    with pytest.raises(ValueError, match="request id is required"):
        parse_request(json.dumps({"operation": "clip_generation"}))


def test_build_clip_generation_command_preserves_job_inputs():
    request = parse_request(
        json.dumps(
            {
                "id": "job-1",
                "operation": "clip_generation",
                "source_url": "https://example.com/video.mp4",
                "output_dir": "output/job-1",
                "clip_count": 4,
                "source_context_url": "https://example.com/source",
            }
        )
    )

    assert build_clip_generation_command(request) == [
        "-u",
        "main.py",
        "--direct-url",
        "https://example.com/video.mp4",
        "--source-url",
        "https://example.com/source",
        "--target-clips",
        "4",
        "--keep-original",
        "-o",
        "output/job-1",
    ]


def test_build_clip_generation_command_forwards_streamer_layout_options():
    request = parse_request(
        json.dumps(
            {
                "id": "job-1",
                "operation": "clip_generation",
                "source_path": "source.mp4",
                "output_dir": "output/job-1",
                "layout_format": "streamer_stack",
                "facecam_size": "large",
            }
        )
    )

    command = build_clip_generation_command(request)

    assert command[command.index("--layout-format") + 1] == "streamer_stack"
    assert command[command.index("--facecam-size") + 1] == "large"


def test_build_clip_generation_command_supports_deferred_discovery():
    request = parse_request(
        json.dumps(
            {
                "id": "job-1",
                "operation": "clip_generation",
                "source_path": "source.mp4",
                "output_dir": "output/job-1",
                "defer_render": True,
            }
        )
    )

    command = build_clip_generation_command(request)

    assert "--defer-render" in command


def test_build_clip_render_command_targets_one_clip():
    request = parse_request(
        json.dumps(
            {
                "id": "render-1",
                "operation": "clip_render",
                "source_path": "output/job-1/source.mp4",
                "output_dir": "output/job-1",
                "clip_index": 2,
                "layout_format": "streamer_stack",
                "facecam_size": "large",
            }
        )
    )

    command = build_clip_render_command(request)

    assert command == [
        "-u",
        "main.py",
        "--input",
        "output/job-1/source.mp4",
        "--render-clip",
        "2",
        "--layout-format",
        "streamer_stack",
        "--facecam-size",
        "large",
        "-o",
        "output/job-1",
    ]


def test_build_clip_generation_command_rejects_missing_source():
    request = parse_request(
        json.dumps(
            {
                "id": "job-1",
                "operation": "clip_generation",
                "output_dir": "output/job-1",
            }
        )
    )

    with pytest.raises(ValueError, match="exactly one source"):
        build_clip_generation_command(request)


def test_clip_generation_environment_uses_request_ai_headers(monkeypatch):
    monkeypatch.setenv("AI_PROVIDER", "lmstudio")

    environment = build_clip_generation_environment(
        {
            "headers": {
                "X-AI-Provider": "openrouter",
                "X-AI-Api-Key": "secret",
                "X-AI-Base-Url": "https://openrouter.ai/api/v1",
                "X-AI-Analyze-Model": "openai/gpt-4o-mini",
            }
        }
    )

    assert environment["AI_PROVIDER"] == "openrouter"
    assert environment["AI_API_KEY"] == "secret"
    assert environment["AI_BASE_URL"] == "https://openrouter.ai/api/v1"
    assert environment["AI_ANALYZE_MODEL"] == "openai/gpt-4o-mini"
    assert environment["CLIP_ANALYSIS_BACKEND"] == "configured"


def test_clip_generation_environment_keeps_ollama_clip_choice_job_scoped(monkeypatch):
    monkeypatch.setenv("AI_PROVIDER", "openrouter")
    monkeypatch.setenv("CLIP_OLLAMA_MODEL", "previous-job-model")

    environment = build_clip_generation_environment(
        {
            "headers": {
                "X-AI-Provider": "openai-codex",
                "X-AI-Model": "gpt-6-luna",
                "X-AI-Api-Key": "transcription-key",
                "X-Clip-Analysis-Provider": "ollama",
                "X-Clip-Ollama-Base-Url": "http://host.docker.internal:11434",
                "X-Clip-Ollama-Model": "qwen3-vl:8b-instruct-q4_K_M",
            }
        }
    )

    assert environment["AI_PROVIDER"] == "openai-codex"
    assert environment["AI_API_KEY"] == "transcription-key"
    assert environment["CLIP_ANALYSIS_BACKEND"] == "ollama"
    assert environment["CLIP_OLLAMA_BASE_URL"] == "http://host.docker.internal:11434"
    assert environment["CLIP_OLLAMA_MODEL"] == "qwen3-vl:8b-instruct-q4_K_M"


@pytest.mark.parametrize(
    "headers",
    [
        {"X-Clip-Analysis-Provider": "unsupported"},
        {"X-Clip-Analysis-Provider": "ollama", "X-Clip-Ollama-Base-Url": "http://localhost:11434"},
    ],
)
def test_clip_generation_environment_rejects_invalid_local_clip_configuration(headers):
    with pytest.raises(ValueError, match="Ollama clip analysis|Unsupported clip-analysis"):
        build_clip_generation_environment({"headers": headers})


def test_clip_generation_environment_preserves_local_transcription_model(monkeypatch):
    monkeypatch.setenv("AI_TRANSCRIPTION_PROVIDER", "openai-compatible")
    monkeypatch.setenv("AI_TRANSCRIPTION_BASE_URL", "http://speaches:8000/v1")
    monkeypatch.setenv("AI_TRANSCRIPTION_MODEL", "Systran/faster-whisper-small")

    environment = build_clip_generation_environment(
        {
            "headers": {
                "X-AI-Provider": "openai-codex",
                "X-AI-Model": "gpt-6-luna",
                "X-AI-Transcription-Model": "openai/whisper-large-v3-turbo",
                "X-AI-Transcription-Language": "it",
            }
        }
    )

    assert environment["AI_PROVIDER"] == "openai-codex"
    assert environment["AI_MODEL"] == "gpt-6-luna"
    assert environment["AI_TRANSCRIPTION_PROVIDER"] == "openai-compatible"
    assert environment["AI_TRANSCRIPTION_BASE_URL"] == "http://speaches:8000/v1"
    assert environment["AI_TRANSCRIPTION_MODEL"] == "Systran/faster-whisper-small"
    assert environment["AI_TRANSCRIPTION_LANGUAGE"] == "it"


def test_load_generation_result_reads_metadata_for_go_status_api():
    output_dir = Path(".cache") / "python-worker-test"
    output_dir.mkdir(parents=True, exist_ok=True)
    try:
        (output_dir / "source_metadata.json").write_text(
            json.dumps(
                {
                    "source_metadata": {
                        "platform": "youtube",
                        "title": "Source video",
                    },
                    "shorts": [{"title": "First clip"}],
                    "cost_analysis": {"total": 1.2},
                }
            ),
            encoding="utf-8",
        )

        assert load_generation_result(str(output_dir)) == {
            "source_metadata": {
                "platform": "youtube",
                "title": "Source video",
            },
            "clips": [{"title": "First clip"}],
            "cost_analysis": {"total": 1.2},
        }
    finally:
        shutil.rmtree(output_dir, ignore_errors=True)


def test_upload_generation_artifacts_publishes_job_output_to_s3(monkeypatch, tmp_path):
    uploaded = []

    def fake_upload(directory, job_id):
        uploaded.append((directory, job_id))
        return True

    monkeypatch.setenv("AWS_S3_BUCKET", "openshorts-media")
    monkeypatch.setenv("STORAGE_PROVIDER", "s3")
    monkeypatch.setenv("AWS_ACCESS_KEY_ID", "test-access")
    monkeypatch.setenv("AWS_SECRET_ACCESS_KEY", "test-secret")
    monkeypatch.setenv("AWS_S3_SOURCE_BUCKET", "youtube-downloads")
    monkeypatch.setattr("openshorts.storage.artifacts.upload_job_artifacts", fake_upload)

    assert upload_generation_artifacts(str(tmp_path), "job-1") is True

    assert uploaded == [(str(tmp_path), "job-1")]


def test_upload_generation_artifacts_is_disabled_without_s3_bucket(monkeypatch, tmp_path):
    uploaded = []
    monkeypatch.delenv("STORAGE_PROVIDER", raising=False)
    monkeypatch.delenv("AWS_S3_BUCKET", raising=False)
    monkeypatch.setattr("openshorts.storage.artifacts.upload_job_artifacts", lambda *_args: uploaded.append(True))

    assert upload_generation_artifacts(str(tmp_path), "job-1") is False

    assert uploaded == []


def test_cleanup_generation_scratch_removes_only_job_scoped_directory(tmp_path):
    job_root = tmp_path / "job-1"
    job_root.mkdir()
    (job_root / "source.mp4").write_bytes(b"video")

    cleanup_generation_scratch(str(job_root), "job-1")

    assert not job_root.exists()


def test_cleanup_generation_scratch_preserves_selected_source(tmp_path):
    job_root = tmp_path / "job-1"
    job_root.mkdir()
    source = job_root / "source.mp4"
    source.write_bytes(b"source")
    (job_root / "source_metadata.json").write_text("{}", encoding="utf-8")
    (job_root / "rendered_clip.mp4").write_bytes(b"clip")
    scratch = job_root / "manifests"
    scratch.mkdir()
    (scratch / "clip.json").write_text("{}", encoding="utf-8")

    cleanup_generation_scratch(str(job_root), "job-1", preserve_paths=[str(source)])

    assert source.read_bytes() == b"source"
    assert not (job_root / "source_metadata.json").exists()
    assert not (job_root / "rendered_clip.mp4").exists()
    assert not scratch.exists()


def test_discovery_stream_rejects_truncated_video():
    from io import BytesIO
    from openshorts.analysis.discovery import source_digest

    with patch("urllib.request.urlopen", return_value=BytesIO(b"abcd")):
        with pytest.raises(ValueError, match="Incomplete discovery source"):
            source_digest("http://127.0.0.1:8000/api/discovery/preview", 5)


def test_discovery_approval_only_publishes_metadata(tmp_path):
    root = tmp_path / "project"
    root.mkdir()
    stream = "http://127.0.0.1:8000/api/storage/content?bucket=out&key=project%2Fmaster%2Fsource.mp4"
    request = {
        "id": "project", "operation": "clip_generation", "output_dir": str(root),
        "source_path": stream, "defer_render": True,
        "discovery_stream": {"sha256": "a" * 64, "size_bytes": 17, "source_object": {"bucket": "discovery:media", "key": "video.mp4"}},
        "approved_cut": {"source_digest": "a" * 64},
    }
    (root / "source_metadata.json").write_text('{"shorts":[]}', encoding="utf-8")
    (root / "source.mp4").write_bytes(b"old cache")
    with patch("python_worker.subprocess.Popen") as process, patch("python_worker.upload_generation_artifacts",return_value=True) as upload:
        process.return_value.wait.return_value = 0
        assert _run_clip_generation(request)[0] == 0
        assert upload.call_args.kwargs["include_paths"] == {"source_metadata.json"}
        assert (root / "source.mp4").read_bytes() == b"old cache"
        assert len(list(root.iterdir())) == 2
    request["discovery_stream"]["sha256"] = "b" * 64
    with pytest.raises(ValueError, match="Source changed"):
        build_clip_generation_environment(request)


def test_clip_generation_cleanup_retains_master_source(tmp_path, monkeypatch):
    output_dir = tmp_path / "job-1"
    output_dir.mkdir()
    source = output_dir / "source.mp4"
    source.write_bytes(b"master")
    metadata = output_dir / "source_metadata.json"
    metadata.write_text("{}", encoding="utf-8")

    class FakeProcess:
        stdout = iter(())

        def wait(self):
            return 0

    monkeypatch.setattr("python_worker.subprocess.Popen", lambda *args, **kwargs: FakeProcess())
    monkeypatch.setattr("python_worker.load_generation_result", lambda _directory: {"clips": []})
    monkeypatch.setattr("python_worker.upload_generation_artifacts", lambda *args, **kwargs: True)

    _run_clip_generation(
        {
            "id": "job-1",
            "operation": "clip_generation",
            "output_dir": str(output_dir),
            "source_url": "https://example.com/source.mp4",
        }
    )

    assert source.read_bytes() == b"master"
    assert metadata.exists()


def test_clip_generation_cleanup_removes_clips_but_retains_master_cache(tmp_path, monkeypatch):
    output_dir = tmp_path / "job-1"
    output_dir.mkdir()
    source = output_dir / "source.mp4"
    source.write_bytes(b"master")
    metadata = output_dir / "source_metadata.json"
    metadata.write_text("{}", encoding="utf-8")
    master = output_dir / "master_8_version_123.mp4"
    master.write_bytes(b"rendered master cache")
    clip = output_dir / "source_clip_1.mp4"
    clip.write_bytes(b"published clip")

    class FakeProcess:
        stdout = iter(())

        def wait(self):
            return 0

    monkeypatch.setattr("python_worker.subprocess.Popen", lambda *args, **kwargs: FakeProcess())
    monkeypatch.setattr(
        "python_worker.load_generation_result",
        lambda _directory: {"clips": [{"video_filename": "source_clip_1.mp4"}]},
    )
    monkeypatch.setattr("python_worker.upload_generation_artifacts", lambda *args, **kwargs: True)

    _run_clip_generation(
        {
            "id": "job-1",
            "operation": "clip_generation",
            "output_dir": str(output_dir),
            "source_url": "https://example.com/source.mp4",
        }
    )

    assert source.exists()
    assert metadata.exists()
    assert master.exists()
    assert not clip.exists()


def test_uploaded_clip_cleanup_preserves_range_render_cache(tmp_path):
    output_dir = tmp_path / "job-1"
    output_dir.mkdir()
    cache = output_dir / "render-cache" / "clip-range.mp4"
    cache.parent.mkdir()
    cache.write_bytes(b"range proxy")
    published_clip = output_dir / "source_clip_1.mp4"
    published_clip.write_bytes(b"published clip")

    cleanup_uploaded_clip_files(str(output_dir), "job-1")

    assert cache.exists()
    assert not published_clip.exists()


def test_upload_generation_artifacts_forwards_exclusions(monkeypatch, tmp_path):
    calls = []

    def fake_upload(directory, job_id, excluded_paths=None):
        calls.append((directory, job_id, excluded_paths))
        return True

    monkeypatch.setenv("AWS_S3_BUCKET", "openshorts-media")
    monkeypatch.setenv("STORAGE_PROVIDER", "s3")
    monkeypatch.setenv("AWS_ACCESS_KEY_ID", "test-access")
    monkeypatch.setenv("AWS_SECRET_ACCESS_KEY", "test-secret")
    monkeypatch.setenv("AWS_S3_SOURCE_BUCKET", "youtube-downloads")
    monkeypatch.setattr("openshorts.storage.artifacts.upload_job_artifacts", fake_upload)

    assert upload_generation_artifacts(str(tmp_path), "job-1", {"source.mp4"}) is True
    assert calls == [(str(tmp_path), "job-1", {"source.mp4"})]


def test_upload_generation_artifacts_forwards_clip_scope(monkeypatch, tmp_path):
    calls = []

    def fake_upload(directory, job_id, excluded_paths=None, include_paths=None, clip_id=None):
        calls.append((directory, job_id, excluded_paths, include_paths, clip_id))
        return True

    monkeypatch.setenv("AWS_S3_BUCKET", "openshorts-media")
    monkeypatch.setenv("STORAGE_PROVIDER", "s3")
    monkeypatch.setenv("AWS_ACCESS_KEY_ID", "test-access")
    monkeypatch.setenv("AWS_SECRET_ACCESS_KEY", "test-secret")
    monkeypatch.setenv("AWS_S3_SOURCE_BUCKET", "youtube-downloads")
    monkeypatch.setattr("openshorts.storage.artifacts.upload_job_artifacts", fake_upload)

    assert upload_generation_artifacts(
        str(tmp_path),
        "job-1",
        excluded_paths={"source.mp4"},
        include_paths={"source_clip_2.mp4"},
        clip_id="clip-2",
    ) is True
    assert calls == [
        (str(tmp_path), "job-1", {"source.mp4"}, {"source_clip_2.mp4"}, "clip-2")
    ]


def test_persist_clip_url_keeps_render_job_id_for_clip_artifact_scope(tmp_path):
    metadata = {"shorts": [{"video_filename": "remotion_8_1787260172918.mp4"}]}
    metadata_path = tmp_path / "source_metadata.json"
    metadata_path.write_text(json.dumps(metadata), encoding="utf-8")

    _persist_clip_url(
        tmp_path,
        metadata,
        0,
        "/videos/job-1/remotion_8_1787260172918.mp4",
        render_job_id="clip-render-1",
    )

    persisted = json.loads(metadata_path.read_text(encoding="utf-8"))
    assert persisted["shorts"][0]["render_job_id"] == "clip-render-1"
