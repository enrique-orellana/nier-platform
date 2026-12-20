import json
import pytest

from openshorts.subtitles import translation_worker
from openshorts.subtitles.translation_worker import perform_translation


def test_perform_translation_is_framework_free(monkeypatch):
    monkeypatch.setattr(
        translation_worker, "chat_json",
        lambda *args, **kwargs: {"translations": ["Hola", "mundo"]},
    )

    track = perform_translation(
        {
            "target_language": "es",
            "source_track_id": "original",
            "tracks": [
                {
                    "id": "original",
                    "language": "en",
                    "cues": [
                        {"text": "Hello", "startMs": 0, "endMs": 500},
                        {"text": "world", "startMs": 500, "endMs": 1000},
                    ],
                }
            ],
        },
        {"X-AI-Provider": "lmstudio"},
    )

    assert track["id"] == "es"
    assert track["label"] == "ES"
    assert [cue["text"] for cue in track["cues"]] == ["Hola", "mundo"]


def test_perform_translation_batches_and_retries_incomplete_responses(monkeypatch):
    calls = []

    def fake_chat_json(_config, prompt, **_kwargs):
        batch = json.loads(prompt.split("Cues: ", 1)[1])
        calls.append(len(batch))
        if len(calls) == 1:
            return {"translations": ["only one result"]}
        return {"translations": [f"translated-{index}" for index in range(len(batch))]}

    monkeypatch.setattr(translation_worker, "chat_json", fake_chat_json)

    source_cues = [
        {
            "text": f"cue-{index}",
            "startMs": index * 1000,
            "endMs": (index + 1) * 1000,
        }
        for index in range(23)
    ]
    track = perform_translation(
        {
            "target_language": "es",
            "source_track_id": "original",
            "tracks": [
                {"id": "original", "language": "en", "cues": source_cues}
            ],
        },
        {"X-AI-Provider": "lmstudio"},
    )

    assert calls == [20, 20, 3]
    assert len(track["cues"]) == len(source_cues)
    assert track["cues"][0]["text"] == "translated-0"
    assert track["cues"][-1]["text"] == "translated-2"


def test_translation_uses_selected_ollama_model_without_cloud_fallback(monkeypatch):
    calls = []

    def local(base_url, model, prompt):
        calls.append((base_url, model))
        return {"translations": ["Hello"]}

    monkeypatch.setattr(translation_worker, "ollama_chat_json", local)
    monkeypatch.setattr(translation_worker, "chat_json", lambda *a, **k: pytest.fail("cloud call"))
    request = {
        "target_language": "en",
        "tracks": [{"id": "original", "language": "it", "cues": [
            {"text": "Ciao", "startMs": 50, "endMs": 980},
        ]}],
    }
    headers = {"X-AI-Provider": "ollama", "X-AI-Base-Url": "http://localhost:11434"}
    monkeypatch.setenv("AI_MODEL", "unrelated-default")
    for model in ["", "auto", "example:CLOUD", "demo:1b-cloud"]:
        with pytest.raises(ValueError, match="Ollama"):
            perform_translation(request, {**headers, "X-AI-Model": model})
    track = perform_translation(request, {**headers, "X-AI-Model": "my-model:7b"})
    assert calls == [("http://localhost:11434", "my-model:7b")]
    assert track["cues"][0]["text"] == "Hello"
    assert track["cues"][0]["startMs"] == 50
