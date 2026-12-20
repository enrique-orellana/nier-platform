import subprocess
from unittest.mock import patch

import pytest

from openshorts.analysis.discovery import approved_plan, candidates, discover, rank


def test_replaced_source_stops_generation(tmp_path):
    from openshorts.analysis.discovery import source_digest
    from python_worker import build_clip_generation_environment

    source = tmp_path / "source.mp4"
    source.write_bytes(b"first")
    request = {"source_path": str(source), "approved_cut": {"source_digest": source_digest(source)}}
    assert "OPENSHORTS_APPROVED_CUT" in build_clip_generation_environment(request)
    source.write_bytes(b"other")
    with pytest.raises(ValueError, match="Source changed"):
        build_clip_generation_environment(request)


def test_filter_and_deduplicate():
    spec = {"min": 3, "max": 8}
    items = list(candidates({"clips": [
        {"start": -1, "end": 10, "score": 55},
        {"start": 2, "end": 8, "score": 90},
        {"start": 14, "end": 16, "score": 77},
        {"start": 42, "end": 45, "score": 99},
        {"start": 1, "end": "nan", "score": 100},
    ]}, 0, 16, spec))
    assert [(c["start"], c["end"]) for c in rank(items, 3)] == [(2, 8), (13, 16)]


def test_visual_silent_and_cached_transcript(tmp_path):
    path = tmp_path / "silent.mp4"
    subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=160x96:r=10:d=6",
                    "-an", "-c:v", "mpeg4", str(path)], check=True)
    spec = dict(mode="vision", profile="BTS", prompt="", min=2, max=6, limit=3)
    payload = dict(source_path=str(path), cache=str(tmp_path), spec=spec)
    answer = {"clips": [{"start": .5, "end": 4.5, "score": 80, "title": "Test"}]}
    with patch("openshorts.ai.ai_client.ollama_chat_json", return_value=answer) as ai:
        result = discover(payload, {"X-Clip-Ollama-Base-Url": "http://localhost:11434",
                                    "X-Clip-Ollama-Model": "vision"})
        assert ai.call_count >= 2
        assert len(ai.call_args.kwargs["images"]) == 8
        assert result["duration"] == 6 and len(result["clips"]) == 1
        assert len(result["clips"][0]["signature"]) == 48
        cut = {"clip": result["clips"][0]}
        transcript, plan = approved_plan(cut, 6)
        assert not transcript["segments"] and plan["shorts"][0]["start"] == .5
    spec["mode"] = "transcript"
    transcript = {"segments": [{"start": 0, "end": 5, "text": "Test"}]}
    with patch("openshorts.subtitles.subtitles.transcribe_audio", return_value=transcript) as asr, \
         patch("openshorts.ai.ai_client.chat_json", return_value=answer):
        assert discover(payload, {})["clips"]
        assert discover(payload, {})["clips"]
        asr.assert_called_once()
        cut["transcript"] = str(tmp_path / "transcript.json")
        assert approved_plan(cut, 6)[0] == transcript


@pytest.mark.parametrize("provider", ["openai-codex", "openrouter", "lmstudio", "gemini"])
def test_visual_provider_receives_ordered_jpegs_and_selected_model(tmp_path, provider):
    from openshorts.analysis.discovery import visual
    from openshorts.ai.ai_client import _build_codex_input, _build_openai_message

    frames = [(1, b"\xff\xd8\xffone"), (2, b"\xff\xd8\xfftwo")]
    headers = {"X-AI-Provider": provider, "X-AI-Vision-Model": "chosen",
               "X-Gemini-Key": "gemini-key", "X-AI-Api-Key": "private", "X-AI-Base-Url": "http://localhost:1234"}
    spec = dict(profile="BTS", prompt="", min=2, max=6, limit=3)
    with patch("openshorts.analysis.discovery.motion", return_value=[]), \
         patch("openshorts.analysis.video_frames.sample_video_frames", return_value=frames), \
         patch("openshorts.ai.ai_client.chat_json", return_value={"clips": []}) as ai:
        assert visual("file", tmp_path, spec, headers, 6) == []
    config, prompt = ai.call_args.args
    assert config.provider == provider
    if provider == "gemini":
        assert config.api_key == "gemini-key"
        assert [img.inline_data.data for img in ai.call_args.kwargs["images"]] == [data for _, data in frames]
        return
    assert config.api_key == ("private" if provider == "openrouter" else "")
    assert ai.call_args.kwargs == {"model": "chosen", "images": [data for _, data in frames]}
    images = ai.call_args.kwargs["images"]
    assert _build_codex_input(prompt, images)[0]["content"][1]["image_url"].startswith("data:image/jpeg;")
    assert _build_openai_message(prompt, images)["content"][1]["image_url"]["url"].startswith("data:image/jpeg;")


def test_local_transcript_only_sends_text_to_codex(tmp_path, monkeypatch):
    from openshorts.analysis.discovery import spoken
    monkeypatch.setenv("AI_TRANSCRIPTION_PROVIDER", "openai-compatible")
    monkeypatch.setenv("AI_TRANSCRIPTION_BASE_URL", "http://speaches:8000/v1")
    monkeypatch.setenv("AI_TRANSCRIPTION_MODEL", "whisper-test")
    headers = {"X-AI-Transcription-Provider": "local", "X-AI-Transcription-Model": "whisper-test",
               "X-AI-Provider": "openai-codex", "X-AI-Analyze-Model": "test-text",
               "X-AI-Analyze-Reasoning-Effort": "xhigh",
               "X-AI-Api-Key": "unrelated"}
    spec = dict(profile="BTS", prompt="", min=2, max=6, limit=3)
    with patch("openshorts.subtitles.transcription.ChunkedTranscriptionService.transcribe",
               return_value={"text": "hello", "other": "private-data"}) as asr, \
         patch("openshorts.ai.ai_client.chat_json", return_value={"clips": []}) as ai:
        spoken("secret-path.mp4", tmp_path, spec, headers, 6)
        asr.assert_called_once()
        config, prompt = ai.call_args.args
        assert config.provider == "openai-codex" and not config.api_key
        assert config.reasoning_effort == "xhigh"
        assert ai.call_args.kwargs == {"model": "test-text"}
        assert "hello" in prompt and "secret-path" not in prompt and "private-data" not in prompt


def test_transcription_isolation(monkeypatch):
    from openshorts.analysis.discovery import transcribe_selected
    monkeypatch.setenv("AI_TRANSCRIPTION_PROVIDER", "openai-compatible")
    monkeypatch.setenv("AI_TRANSCRIPTION_BASE_URL", "https://example.org/v1")
    monkeypatch.setenv("AI_TRANSCRIPTION_API_KEY", "wrong")
    headers = {"X-AI-Transcription-Provider": "local", "X-AI-Transcription-Model": "test",
               "X-AI-Api-Key": "speech", "X-Gemini-Key": "text"}
    with patch("openshorts.analysis.analysis_providers.create_transcription_provider") as create, \
         patch("openshorts.subtitles.transcription.ChunkedTranscriptionService.transcribe"):
        with pytest.raises(ValueError, match="Local transcription"):
            transcribe_selected("file", 5, headers)
        create.assert_not_called()
        headers["X-AI-Transcription-Provider"] = "openrouter"
        transcribe_selected("file", 5, headers)
        config = create.call_args.args[0]
        assert config.api_key == "speech" and config.provider == "openrouter-json"
        assert "openrouter.ai" in config.base_url
