import base64
import ipaddress
import json
import os
import re
import shutil
import socket
import subprocess
import tempfile
import time
import uuid
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit
from typing import Any, Mapping, Optional, Sequence

import httpx
from openshorts.ai.codex_auth import (
    CodexReauthRequired,
    default_codex_store,
    get_access_token,
    get_codex_account_id,
    refresh_credentials,
)

GEMINI_TEXT_MODEL = "gemini-2.5-flash"
GEMINI_VISION_MODEL = "gemini-3.1-flash-image-preview"
OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1"
OPENAI_API_BASE_URL = "https://api.openai.com/v1"
OPENROUTER_DEFAULT_MODEL = "openai/gpt-4o-mini"
OPENROUTER_DEFAULT_TRANSCRIPTION_MODEL = "openai/whisper-large-v3"
OPENROUTER_TRANSCRIPTION_MAX_ATTEMPTS = 3
OPENROUTER_TRANSCRIPTION_RETRY_BACKOFF_SECONDS = 1.0
CODEX_STREAM_MAX_ATTEMPTS = 3
CODEX_STREAM_RETRY_BACKOFF_SECONDS = 0.5
CODEX_DEFAULT_MODEL = os.environ.get("CODEX_MODEL", "gpt-6-luna")
CODEX_DEFAULT_REASONING_EFFORT = "high"
CODEX_MODELS_URL = "https://chatgpt.com/backend-api/codex/models"
CODEX_FILE_ANALYSIS_OUTPUT_SCHEMA = {
    "type": "object",
    "additionalProperties": False,
    "required": ["coverage", "shorts"],
    "properties": {
        "coverage": {
            "type": "object",
            "additionalProperties": False,
            "required": ["complete", "start", "end", "units_reviewed"],
            "properties": {
                "complete": {"enum": [True]},
                "start": {"type": "number"},
                "end": {"type": "number"},
                "units_reviewed": {"type": "integer", "minimum": 0},
            },
        },
        "shorts": {
            "type": "array",
            "items": {
                "type": "object",
                "additionalProperties": False,
                "required": [
                    "start",
                    "end",
                    "start_word_id",
                    "end_word_id",
                    "start_segment_id",
                    "end_segment_id",
                    "score",
                    "video_description_for_tiktok",
                    "video_description_for_instagram",
                    "video_title_for_youtube_short",
                    "viral_hook_text",
                    "description",
                    "hook",
                ],
                "properties": {
                    "start": {"type": ["number", "null"]},
                    "end": {"type": ["number", "null"]},
                    "start_word_id": {"type": ["integer", "null"]},
                    "end_word_id": {"type": ["integer", "null"]},
                    "start_segment_id": {"type": ["integer", "null"]},
                    "end_segment_id": {"type": ["integer", "null"]},
                    "score": {"type": ["number", "null"]},
                    "video_description_for_tiktok": {"type": ["string", "null"]},
                    "video_description_for_instagram": {"type": ["string", "null"]},
                    "video_title_for_youtube_short": {"type": ["string", "null"]},
                    "viral_hook_text": {"type": ["string", "null"]},
                    "description": {"type": ["string", "null"]},
                    "hook": {"type": ["string", "null"]},
                },
            },
        },
    },
}
AUTO_MODEL_VALUES = {"", "auto", "default"}
CODEX_DEFAULT_CLIENT_VERSION = "0.166.0"
AUTO_TRANSCRIPTION_LANGUAGE_VALUES = {"", "auto", "detect", "default"}
AUTO_REASONING_VALUES = {"", "auto", "default"}
LMSTUDIO_PLACEHOLDER_MODELS = {"qwen3:latest", "qwen2.5vl:latest"}


def _codex_default_model() -> str:
    return os.environ.get("CODEX_MODEL", CODEX_DEFAULT_MODEL)


@dataclass
class AIConfig:
    provider: str = "gemini"
    api_key: str = ""
    base_url: str = ""
    text_model: str = ""
    analyze_model: str = ""
    vision_model: str = ""
    image_model: str = ""
    reasoning_effort: str = ""
    analyze_reasoning_effort: str = ""
    vision_reasoning_effort: str = ""
    transcription_model: str = OPENROUTER_DEFAULT_TRANSCRIPTION_MODEL
    transcription_openrouter_provider: str = ""
    transcription_language: str = "auto"

    def normalized_provider(self) -> str:
        provider = (self.provider or "gemini").strip().lower()
        if provider in {"local", "lmstudio-local"}:
            return "lmstudio"
        if provider in {"openai_compatible", "openai compatible"}:
            return "openai-compatible"
        return provider

    def is_gemini(self) -> bool:
        return self.normalized_provider() == "gemini"

    def is_lmstudio(self) -> bool:
        return self.normalized_provider() == "lmstudio"

    def is_openai_codex(self) -> bool:
        return self.normalized_provider() == "openai-codex"

    def is_openrouter(self) -> bool:
        return self.normalized_provider() == "openrouter"

    def is_openai_compatible(self) -> bool:
        return self.normalized_provider() == "openai-compatible"

    def resolved_base_url(self) -> str:
        if not self.base_url:
            return OPENROUTER_BASE_URL if self.is_openrouter() else ""

        cleaned = self.base_url.strip().rstrip("/")
        if self.is_openrouter():
            if cleaned.lower() == "https://openrouter.ai":
                return OPENROUTER_BASE_URL
            return cleaned
        parsed = urlsplit(cleaned)
        if not parsed.scheme or not parsed.netloc:
            return cleaned

        if self.is_openai_compatible():
            return urlunsplit((parsed.scheme, parsed.netloc, parsed.path.rstrip("/"), "", ""))

        # LM Studio requests are rooted at the service origin. Users sometimes
        # paste a nested path into the field, which would otherwise duplicate
        # segments when the app appends endpoint paths.
        return urlunsplit((parsed.scheme, parsed.netloc, "", "", ""))

    def resolved_transcription_base_url(self) -> str:
        return OPENROUTER_BASE_URL


def _is_placeholder_model(model: str, provider: str) -> bool:
    cleaned = (model or "").strip().lower()
    if cleaned in AUTO_MODEL_VALUES:
        return True
    if provider == "lmstudio" and cleaned in LMSTUDIO_PLACEHOLDER_MODELS:
        return True
    return False


def _normalize_model_for_provider(model: str, provider: str, kind: str) -> str:
    cleaned = (model or "").strip()
    if provider == "gemini":
        if kind in {"text", "analysis"} and _is_placeholder_model(cleaned, provider):
            return GEMINI_TEXT_MODEL
        if kind in {"vision", "image"} and _is_placeholder_model(cleaned, provider):
            return GEMINI_VISION_MODEL
    if provider == "lmstudio" and _is_placeholder_model(cleaned, provider):
        return ""
    if provider == "openrouter" and _is_placeholder_model(cleaned, provider):
        return OPENROUTER_DEFAULT_MODEL
    return cleaned


def _pick(source: Optional[Mapping[str, Any]], *keys: str, default: str = "") -> str:
    if source:
        for key in keys:
            if key in source:
                value = source[key]
                if value is not None and str(value).strip():
                    return str(value).strip()
    for key in keys:
        value = os.environ.get(key)
        if value and value.strip():
            return value.strip()
    return default


def _normalize_reasoning_effort(value: str) -> str:
    cleaned = (value or "").strip().lower()
    return "" if cleaned in AUTO_REASONING_VALUES else cleaned


def load_ai_config(source: Optional[Mapping[str, Any]] = None) -> AIConfig:
    provider = _pick(source, "X-AI-Provider", "AI_PROVIDER", default="gemini")
    provider_normalized = provider.strip().lower()
    if provider_normalized in {"local", "lmstudio-local"}:
        provider_normalized = "lmstudio"

    api_key = _pick(
        source,
        "X-AI-Api-Key",
        "X-Gemini-Key",
        "AI_API_KEY",
        "GEMINI_API_KEY",
        default="",
    )
    base_url = _pick(
        source,
        "X-AI-Base-Url",
        "OPENROUTER_BASE_URL" if provider_normalized == "openrouter" else "AI_BASE_URL",
        default=OPENROUTER_BASE_URL if provider_normalized == "openrouter" else "",
    )

    text_model = _pick(
        source,
        "X-AI-Model",
        "OPENROUTER_MODEL" if provider_normalized == "openrouter" else "AI_MODEL",
        default=GEMINI_TEXT_MODEL if provider_normalized == "gemini" else OPENROUTER_DEFAULT_MODEL if provider_normalized == "openrouter" else "",
    )
    analyze_model = _pick(
        source,
        "X-AI-Analyze-Model",
        "OPENROUTER_ANALYZE_MODEL" if provider_normalized == "openrouter" else "AI_ANALYZE_MODEL",
        default=GEMINI_TEXT_MODEL if provider_normalized == "gemini" else OPENROUTER_DEFAULT_MODEL if provider_normalized == "openrouter" else "",
    )
    vision_model = _pick(
        source,
        "X-AI-Vision-Model",
        "OPENROUTER_VISION_MODEL" if provider_normalized == "openrouter" else "AI_VISION_MODEL",
        default=GEMINI_VISION_MODEL if provider_normalized == "gemini" else OPENROUTER_DEFAULT_MODEL if provider_normalized == "openrouter" else "",
    )
    image_model = _pick(
        source,
        "X-AI-Image-Model",
        "OPENROUTER_IMAGE_MODEL" if provider_normalized == "openrouter" else "AI_IMAGE_MODEL",
        default=GEMINI_VISION_MODEL if provider_normalized == "gemini" else OPENROUTER_DEFAULT_MODEL if provider_normalized == "openrouter" else "",
    )
    default_reasoning_effort = (
        CODEX_DEFAULT_REASONING_EFFORT if provider_normalized == "openai-codex" else ""
    )
    reasoning_effort = _normalize_reasoning_effort(
        _pick(
            source,
            "X-AI-Reasoning-Effort",
            "AI_REASONING_EFFORT",
            default=default_reasoning_effort,
        )
    )
    analyze_reasoning_effort = _normalize_reasoning_effort(
        _pick(
            source,
            "X-AI-Analyze-Reasoning-Effort",
            "AI_ANALYZE_REASONING_EFFORT",
            default=default_reasoning_effort,
        )
    )
    vision_reasoning_effort = _normalize_reasoning_effort(
        _pick(
            source,
            "X-AI-Vision-Reasoning-Effort",
            "AI_VISION_REASONING_EFFORT",
            default=default_reasoning_effort,
        )
    )

    transcription_model = _pick(
        source,
        "X-AI-Transcription-Model",
        "AI_TRANSCRIPTION_MODEL",
        default=OPENROUTER_DEFAULT_TRANSCRIPTION_MODEL,
    )
    transcription_openrouter_provider = _pick(
        source,
        "X-AI-Transcription-OpenRouter-Provider",
        "AI_TRANSCRIPTION_OPENROUTER_PROVIDER",
        default="",
    )
    transcription_language = _pick(
        source,
        "X-AI-Transcription-Language",
        "AI_TRANSCRIPTION_LANGUAGE",
        default="auto",
    ).strip().lower()
    if transcription_language in AUTO_TRANSCRIPTION_LANGUAGE_VALUES:
        transcription_language = "auto"

    text_model = _normalize_model_for_provider(text_model, provider_normalized, "text")
    analyze_model = _normalize_model_for_provider(analyze_model, provider_normalized, "analysis")
    vision_model = _normalize_model_for_provider(vision_model, provider_normalized, "vision")
    image_model = _normalize_model_for_provider(image_model, provider_normalized, "image")

    return AIConfig(
        provider=provider_normalized,
        api_key=api_key,
        base_url=base_url,
        text_model=text_model,
        analyze_model=analyze_model,
        vision_model=vision_model,
        image_model=image_model,
        reasoning_effort=reasoning_effort,
        analyze_reasoning_effort=analyze_reasoning_effort,
        vision_reasoning_effort=vision_reasoning_effort,
        transcription_model=transcription_model,
        transcription_openrouter_provider=transcription_openrouter_provider,
        transcription_language=transcription_language,
    )


def ai_config_to_env(config: AIConfig) -> dict[str, str]:
    env = {
        "AI_PROVIDER": config.normalized_provider(),
        "AI_BASE_URL": config.resolved_base_url(),
        "AI_MODEL": config.text_model,
        "AI_ANALYZE_MODEL": config.analyze_model,
        "AI_VISION_MODEL": config.vision_model,
        "AI_IMAGE_MODEL": config.image_model,
        "AI_REASONING_EFFORT": config.reasoning_effort,
        "AI_ANALYZE_REASONING_EFFORT": config.analyze_reasoning_effort,
        "AI_VISION_REASONING_EFFORT": config.vision_reasoning_effort,
        "AI_TRANSCRIPTION_MODEL": config.transcription_model,
        "AI_TRANSCRIPTION_OPENROUTER_PROVIDER": config.transcription_openrouter_provider,
        "AI_TRANSCRIPTION_LANGUAGE": config.transcription_language,
    }
    if config.api_key:
        env["AI_API_KEY"] = config.api_key
        if config.is_gemini():
            env["GEMINI_API_KEY"] = config.api_key
    return env


def _strip_code_fences(text: str) -> str:
    cleaned = text.strip()
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```(?:json)?\n?", "", cleaned)
        cleaned = re.sub(r"\n?```$", "", cleaned)
    return cleaned.strip()


def extract_json_text(text: str) -> str:
    cleaned = _strip_code_fences(text)
    start_obj = cleaned.find("{")
    start_arr = cleaned.find("[")
    if start_obj == -1 and start_arr == -1:
        return cleaned

    if start_arr != -1 and (start_obj == -1 or start_arr < start_obj):
        start = start_arr
        end = cleaned.rfind("]")
    else:
        start = start_obj
        end = cleaned.rfind("}")

    if start != -1 and end != -1 and end > start:
        return cleaned[start : end + 1].strip()
    return cleaned


def _encode_image_source(image: Any) -> str:
    if isinstance(image, (str, os.PathLike)):
        with open(image, "rb") as handle:
            return base64.b64encode(handle.read()).decode("utf-8")
    if isinstance(image, bytes):
        return base64.b64encode(image).decode("utf-8")
    if hasattr(image, "read"):
        raw = image.read()
        return base64.b64encode(raw).decode("utf-8")
    raise TypeError(f"Unsupported image source type: {type(image)!r}")


def _build_bearer_headers(api_key: str) -> dict[str, str]:
    if not api_key:
        return {}
    return {"Authorization": f"Bearer {api_key}"}


def _openai_operation_error(
    operation: str,
    exc: BaseException,
    response: Any = None,
) -> str:
    status_code = int(getattr(response, "status_code", 0) or 0)
    if status_code >= 400:
        return f"OpenAI {operation} failed with HTTP {status_code}."
    if isinstance(exc, (json.JSONDecodeError, UnicodeDecodeError)):
        return f"OpenAI {operation} returned invalid JSON."
    if isinstance(exc, RuntimeError):
        detail = str(exc)
        if "invalid JSON" in detail:
            return f"OpenAI {operation} returned invalid JSON."
        if "no text output" in detail:
            return f"OpenAI {operation} returned no text output."
        if "not a JSON object" in detail:
            return f"OpenAI {operation} returned an invalid JSON object."
        if "not an object" in detail:
            return f"OpenAI {operation} returned a non-object JSON value."
    return f"OpenAI {operation} failed: {exc.__class__.__name__}."


def _openai_output_text(payload: Mapping[str, Any]) -> str:
    output_text = payload.get("output_text")
    if isinstance(output_text, str) and output_text.strip():
        return output_text.strip()
    output = payload.get("output")
    if not isinstance(output, Sequence) or isinstance(output, (str, bytes)):
        return ""
    for item in output:
        if not isinstance(item, Mapping):
            continue
        content = item.get("content")
        if not isinstance(content, Sequence) or isinstance(content, (str, bytes)):
            continue
        for part in content:
            if not isinstance(part, Mapping):
                continue
            text = part.get("text")
            if isinstance(text, str) and text.strip():
                return text.strip()
    return ""


def openai_file_analysis_json(
    file_path: str | Path,
    prompt: str,
    *,
    model: str,
    api_key: str,
    base_url: str = OPENAI_API_BASE_URL,
) -> dict[str, Any]:
    """Analyze a complete transcript artifact through public OpenAI file input."""

    if not api_key or not api_key.strip():
        raise ValueError("OpenAI API key is required for file analysis.")
    path = Path(file_path)
    if not path.is_file():
        raise FileNotFoundError(f"Transcript artifact does not exist: {path}")

    root_url = (base_url or OPENAI_API_BASE_URL).strip().rstrip("/")
    files_url = f"{root_url}/files"
    responses_url = f"{root_url}/responses"
    headers = _build_bearer_headers(api_key.strip())
    upload_payload = {
        "purpose": "user_data",
        "expires_after[anchor]": "created_at",
        "expires_after[seconds]": "86400",
    }
    response_payload = {
        "model": model,
        "store": False,
        "input": [{
            "role": "user",
            "content": [
                {"type": "input_text", "text": prompt},
                {"type": "input_file", "file_id": ""},
            ],
        }],
    }
    remote_file_id: str | None = None

    with httpx.Client(timeout=None) as client:
        try:
            upload_event = None
            upload_response = None
            try:
                upload_event_emitter, upload_event = _audit_request_start(
                    name="ai.file.upload",
                    url=files_url,
                    method="POST",
                    body=upload_payload,
                    provider="openai",
                    binary=True,
                )
                with path.open("rb") as handle:
                    upload_response = client.post(
                        files_url,
                        headers=headers,
                        data=upload_payload,
                        files={"file": (path.name, handle, "application/jsonl")},
                    )
                try:
                    uploaded = upload_response.json()
                except Exception:
                    uploaded = {}
                if isinstance(uploaded, Mapping):
                    candidate_file_id = uploaded.get("id")
                    if isinstance(candidate_file_id, str) and candidate_file_id.strip():
                        remote_file_id = candidate_file_id.strip()
                upload_response.raise_for_status()
                if not remote_file_id:
                    raise RuntimeError("upload response did not include a file ID")
            except Exception as exc:
                error = _openai_operation_error("file upload", exc, upload_response)
                if upload_event:
                    _audit_request_finish(
                        upload_event_emitter,
                        upload_event,
                        status_code=int(getattr(upload_response, "status_code", 0) or 0),
                        error=error,
                        binary=True,
                    )
                raise RuntimeError(error) from exc
            else:
                _audit_request_finish(
                    upload_event_emitter,
                    upload_event,
                    status_code=int(getattr(upload_response, "status_code", 0) or 0),
                    binary=True,
                )

            response_payload["input"][0]["content"][1]["file_id"] = remote_file_id
            analysis_event = None
            analysis_response = None
            try:
                analysis_event_emitter, analysis_event = _audit_request_start(
                    name="ai.file.analysis",
                    url=responses_url,
                    method="POST",
                    body=response_payload,
                    provider="openai",
                    binary=True,
                )
                analysis_response = client.post(
                    responses_url,
                    headers=headers,
                    json=response_payload,
                )
                analysis_response.raise_for_status()
                try:
                    response_data = analysis_response.json()
                except Exception as exc:
                    raise RuntimeError("response body was not valid JSON") from exc
                if not isinstance(response_data, Mapping):
                    raise RuntimeError("response body was not a JSON object")
                output_text = _openai_output_text(response_data)
                if not output_text:
                    raise RuntimeError("response contained no text output")
                try:
                    parsed = json.loads(extract_json_text(output_text))
                except (TypeError, json.JSONDecodeError, UnicodeDecodeError) as exc:
                    raise RuntimeError("response contained invalid JSON output") from exc
                if not isinstance(parsed, dict):
                    raise RuntimeError("response JSON output was not an object")
            except Exception as exc:
                error = _openai_operation_error("analysis", exc, analysis_response)
                if analysis_event:
                    _audit_request_finish(
                        analysis_event_emitter,
                        analysis_event,
                        status_code=int(getattr(analysis_response, "status_code", 0) or 0),
                        error=error,
                        binary=True,
                    )
                raise RuntimeError(error) from exc
            else:
                _audit_request_finish(
                    analysis_event_emitter,
                    analysis_event,
                    status_code=int(getattr(analysis_response, "status_code", 0) or 0),
                    binary=True,
                )
                return parsed
        finally:
            if remote_file_id:
                delete_event = None
                delete_response = None
                try:
                    delete_event_emitter, delete_event = _audit_request_start(
                        name="ai.file.delete",
                        url=f"{files_url}/{remote_file_id}",
                        method="DELETE",
                        body=None,
                        provider="openai",
                        binary=True,
                    )
                    delete_response = client.delete(
                        f"{files_url}/{remote_file_id}",
                        headers=headers,
                    )
                    delete_response.raise_for_status()
                except Exception as exc:
                    error = _openai_operation_error("file cleanup", exc, delete_response)
                    if delete_event:
                        _audit_request_finish(
                            delete_event_emitter,
                            delete_event,
                            status_code=int(getattr(delete_response, "status_code", 0) or 0),
                            error=error,
                            binary=True,
                        )
                    print(f"OpenAI file cleanup warning: {error}")
                else:
                    _audit_request_finish(
                        delete_event_emitter,
                        delete_event,
                        status_code=int(getattr(delete_response, "status_code", 0) or 0),
                        binary=True,
                    )


def _codex_cli_auth_payload(credentials: Any) -> dict[str, Any]:
    return {
        "auth_mode": "chatgpt",
        "OPENAI_API_KEY": None,
        "tokens": {
            "access_token": credentials.access_token,
            "refresh_token": credentials.refresh_token,
            "id_token": credentials.id_token,
            "account_id": credentials.account_id,
        },
        "last_refresh": datetime.now(timezone.utc).isoformat(),
    }


def codex_file_analysis_json(
    file_path: str | Path,
    prompt: str,
    *,
    model: str,
    reasoning_effort: Optional[str] = None,
) -> dict[str, Any]:
    """Analyze a complete local artifact through the connected Codex CLI."""
    path = Path(file_path)
    if not path.is_file():
        raise FileNotFoundError(f"Codex file analysis input does not exist: {path}")

    configured_command = os.environ.get("CODEX_CLI_COMMAND", "codex").strip() or "codex"
    executable = (
        configured_command
        if Path(configured_command).is_file()
        else shutil.which(configured_command)
    )
    if not executable:
        raise RuntimeError(
            "Codex CLI is required for file-backed Codex analysis but was not found. "
            "Install @openai/codex in the backend image."
        )

    store = default_codex_store()
    get_access_token(store)
    credentials = store.load()
    if credentials is None:
        raise CodexReauthRequired("Connect ChatGPT before using Codex file analysis.")

    cli_prompt = (
        f"{prompt}\n\n"
        f"The complete source timeline is the local file `{path.name}` in your working directory. "
        "Read every JSONL record in that file before selecting clips. Do not sample it, summarize "
        "only part of it, or ask for the contents inline. Return only the JSON object requested by "
        "the prompt after reviewing the full file."
    )

    with tempfile.TemporaryDirectory(prefix="openshorts-codex-cli-") as temp_dir:
        temp_root = Path(temp_dir)
        cli_home = temp_root / "codex-home"
        cli_home.mkdir()
        auth_path = cli_home / "auth.json"
        auth_path.write_text(
            json.dumps(_codex_cli_auth_payload(credentials)),
            encoding="utf-8",
        )
        auth_path.chmod(0o600)
        schema_path = temp_root / "analysis.schema.json"
        schema_path.write_text(
            json.dumps(CODEX_FILE_ANALYSIS_OUTPUT_SCHEMA),
            encoding="utf-8",
        )
        output_path = temp_root / "analysis.json"

        command = [
            executable,
            "exec",
            "--ephemeral",
            "--skip-git-repo-check",
            "--sandbox",
            "read-only",
            "--model",
            model,
            "--output-schema",
            str(schema_path),
            "--output-last-message",
            str(output_path),
            "--cd",
            str(path.parent),
        ]
        effective_reasoning_effort = (
            reasoning_effort or CODEX_DEFAULT_REASONING_EFFORT
        ).strip().lower()
        if effective_reasoning_effort not in AUTO_REASONING_VALUES:
            command.extend([
                "--config",
                f"model_reasoning_effort={json.dumps(effective_reasoning_effort)}",
            ])
        command.append(cli_prompt)

        environment = os.environ.copy()
        environment["CODEX_HOME"] = str(cli_home)
        environment.pop("OPENAI_API_KEY", None)
        environment["NO_COLOR"] = "1"
        completed = subprocess.run(
            command,
            cwd=str(path.parent),
            env=environment,
            check=False,
            capture_output=True,
            text=True,
        )
        if completed.returncode != 0:
            stderr = (completed.stderr or "").strip()
            for secret in (
                credentials.access_token,
                credentials.refresh_token,
                credentials.id_token,
            ):
                if secret:
                    stderr = stderr.replace(secret, "[redacted]")
            detail = f": {stderr[-1000:]}" if stderr else ""
            raise RuntimeError(
                f"Codex CLI file analysis failed with exit code {completed.returncode}{detail}"
            )
        if not output_path.is_file():
            raise RuntimeError("Codex CLI file analysis produced no output file")
        try:
            result = json.loads(extract_json_text(output_path.read_text(encoding="utf-8")))
        except (OSError, TypeError, ValueError, json.JSONDecodeError) as exc:
            raise RuntimeError("Codex CLI file analysis returned invalid JSON") from exc
        if not isinstance(result, dict):
            raise RuntimeError("Codex CLI file analysis returned a non-object JSON value")
        return result


def _audit_request_start(*, name: str, url: str, method: str, body: Any, provider: str, binary: bool = False):
    from openshorts.observability.audit_capture import get_audit_emitter

    emitter = get_audit_emitter()
    event_id = emitter.start_request(
        name=name,
        url=url,
        method=method,
        request_body=body,
        provider=provider,
        binary=binary,
    )
    return emitter, event_id


def _audit_request_finish(emitter, event_id: str, *, response_body: Any = None, status_code: int = 0, error: str = "", binary: bool = False):
    emitter.finish_request(
        event_id,
        response_body=response_body,
        status_code=status_code,
        status="failed" if error or status_code >= 400 else "completed",
        error=error,
        binary=binary,
    )


def _transcription_audit_payload(payload: Mapping[str, Any]) -> str:
    """Keep the JSON request envelope while excluding the encoded audio bytes."""
    input_audio = payload.get("input_audio")
    if not isinstance(input_audio, Mapping):
        return json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    safe_payload = {
        **payload,
        "input_audio": {
            **input_audio,
            "data": "[BINARY_AUDIO_REDACTED]",
        },
    }
    return json.dumps(safe_payload, ensure_ascii=False, separators=(",", ":"))


def transcribe_audio_openrouter(
    audio_path: str,
    config: AIConfig,
    *,
    timeout: float = 300.0,
    base_url: str | None = None,
) -> dict[str, Any]:
    """Transcribe an extracted audio chunk through OpenRouter's audio endpoint."""
    if not config.api_key:
        raise RuntimeError(
            "OpenRouter transcription requires an API key. Set the OpenRouter API key in Settings and retry."
        )
    with open(audio_path, "rb") as handle:
        encoded_audio = base64.b64encode(handle.read()).decode("ascii")
    suffix = os.path.splitext(audio_path)[1].lower().lstrip(".") or "wav"
    payload = {
        "model": config.transcription_model or OPENROUTER_DEFAULT_TRANSCRIPTION_MODEL,
        "input_audio": {"data": encoded_audio, "format": suffix},
        "prompt": (
            "Transcribe the spoken audio exactly in its original spoken language. "
            "Do not translate, summarize, or invent words. Return only speech that "
            "is audible in the recording."
        ),
        "temperature": 0,
        "response_format": "verbose_json",
        "timestamp_granularities": ["segment", "word"],
    }
    transcription_language = (config.transcription_language or "auto").strip().lower()
    if transcription_language not in AUTO_TRANSCRIPTION_LANGUAGE_VALUES:
        payload["language"] = transcription_language
    provider = (config.transcription_openrouter_provider or "").strip()
    if provider:
        payload["provider"] = {"only": [provider]}
    transcription_base_url = (base_url or config.resolved_transcription_base_url()).rstrip("/")
    endpoint = f"{transcription_base_url}/audio/transcriptions"
    response_format = "verbose_json"
    for attempt in range(OPENROUTER_TRANSCRIPTION_MAX_ATTEMPTS):
        audit_emitter, audit_event_id = _audit_request_start(
            name="transcription.request",
            url=endpoint,
            method="POST",
            body=_transcription_audit_payload(payload),
            provider="openrouter",
        )
        try:
            with httpx.Client(timeout=timeout) as client:
                response = client.post(
                    endpoint,
                    headers={**_build_bearer_headers(config.api_key), "Content-Type": "application/json"},
                    json=payload,
                )
            _audit_request_finish(
                audit_emitter,
                audit_event_id,
                response_body=getattr(response, "text", ""),
                status_code=int(getattr(response, "status_code", 0) or 0),
            )
            detail = str(getattr(response, "text", "") or "").strip()
            if (
                getattr(response, "status_code", 200) == 400
                and response_format == "verbose_json"
                and "verbose_json" in detail
                and "json" in detail
            ):
                payload = {key: value for key, value in payload.items() if key != "timestamp_granularities"}
                payload["response_format"] = "json"
                response_format = "json"
                continue
            break
        except httpx.RequestError as exc:
            _audit_request_finish(audit_emitter, audit_event_id, error=str(exc))
            if attempt == OPENROUTER_TRANSCRIPTION_MAX_ATTEMPTS - 1:
                raise RuntimeError(
                    f"could not connect to OpenRouter transcription endpoint at {transcription_base_url} "
                    f"after {OPENROUTER_TRANSCRIPTION_MAX_ATTEMPTS} attempts: {exc}"
                ) from exc
            time.sleep(OPENROUTER_TRANSCRIPTION_RETRY_BACKOFF_SECONDS * (2**attempt))
    try:
        response.raise_for_status()
    except httpx.HTTPStatusError as exc:
        detail = str(getattr(response, "text", "") or "").strip().replace("\n", " ")
        if len(detail) > 500:
            detail = detail[:500] + "…"
        suffix = f": {detail}" if detail else ""
        raise RuntimeError(
            f"OpenRouter transcription request failed with HTTP {response.status_code}{suffix}"
        ) from exc
    try:
        result = response.json()
    except ValueError as exc:
        detail = str(getattr(response, "text", "") or "").strip().replace("\n", " ")
        if len(detail) > 500:
            detail = detail[:500] + "…"
        suffix = f": {detail}" if detail else ""
        raise RuntimeError(
            f"OpenRouter returned an invalid transcription response (HTTP {response.status_code}){suffix}"
        ) from exc
    if not isinstance(result, Mapping):
        raise RuntimeError("OpenRouter returned an invalid transcription response")
    text = str(result.get("text") or "").strip()
    if not text:
        raise RuntimeError("OpenRouter returned an empty transcription")
    segments = []
    provider_words = result.get("words", []) or []
    for raw_segment in result.get("segments", []) or []:
        if not isinstance(raw_segment, Mapping):
            continue
        try:
            start = float(raw_segment.get("start"))
            end = float(raw_segment.get("end"))
        except (TypeError, ValueError):
            continue
        segment_text = str(raw_segment.get("text") or "").strip()
        if segment_text and end > start:
            raw_words = raw_segment.get("words") or []
            if not raw_words and isinstance(provider_words, list):
                raw_words = [
                    word for word in provider_words
                    if isinstance(word, Mapping)
                    and _timestamp_overlaps_segment(word, start, end)
                ]
            words = []
            for raw_word in raw_words:
                if not isinstance(raw_word, Mapping):
                    continue
                try:
                    word_start = float(raw_word.get("start"))
                    word_end = float(raw_word.get("end"))
                except (TypeError, ValueError):
                    continue
                word_text = str(raw_word.get("word") or raw_word.get("text") or "").strip()
                if word_text and word_end > word_start:
                    words.append({"word": word_text, "start": word_start, "end": word_end})
            segments.append({"start": start, "end": end, "text": segment_text, "words": words})
    if not segments:
        segments = [{"start": 0.0, "end": 0.0, "text": text, "words": []}]
    return {"text": text, "segments": segments, "language": str(result.get("language") or "und")}


def _timestamp_overlaps_segment(word: Mapping[str, Any], start: float, end: float) -> bool:
    try:
        word_start = float(word.get("start"))
        word_end = float(word.get("end"))
    except (TypeError, ValueError):
        return False
    return word_end > start and word_start < end


def _normalize_lmstudio_model(model: Mapping[str, Any]) -> Optional[dict[str, Any]]:
    if model.get("type") != "llm":
        return None

    capabilities = model.get("capabilities") or {}
    loaded_instances = model.get("loaded_instances") or []
    return {
        "id": str(model.get("key") or "").strip(),
        "label": str(model.get("display_name") or model.get("key") or "").strip(),
        "supportsText": True,
        "supportsVision": bool(capabilities.get("vision")),
        "isLoaded": bool(loaded_instances),
        "contextLength": model.get("max_context_length") or 0,
    }


def discover_lmstudio_models(base_url: str, api_key: str = "", timeout: float = 10.0) -> dict[str, Any]:
    origin = AIConfig(provider="lmstudio", base_url=base_url).resolved_base_url()
    url = f"{origin}/api/v1/models"
    audit_emitter, audit_event_id = _audit_request_start(
        name="ai.model_discovery",
        url=url,
        method="GET",
        body=None,
        provider="lmstudio",
    )
    try:
        with httpx.Client(timeout=timeout) as client:
            response = client.get(url, headers=_build_bearer_headers(api_key))
        response.raise_for_status()
        payload = response.json()
    except Exception as exc:
        _audit_request_finish(
            audit_emitter,
            audit_event_id,
            response_body=getattr(locals().get("response"), "text", ""),
            status_code=int(getattr(locals().get("response"), "status_code", 0) or 0),
            error=str(exc),
        )
        raise
    _audit_request_finish(
        audit_emitter,
        audit_event_id,
        response_body=getattr(response, "text", ""),
        status_code=int(getattr(response, "status_code", 0) or 0),
    )

    models = []
    for raw_model in payload.get("models", []):
        normalized = _normalize_lmstudio_model(raw_model)
        if normalized and normalized["id"]:
            models.append(normalized)

    return {
        "textModels": models,
        "visionModels": [model for model in models if model["supportsVision"]],
    }


def _codex_model_value(model: Mapping[str, Any], *keys: str) -> str:
    for key in keys:
        value = model.get(key)
        if value is not None and str(value).strip():
            return str(value).strip()
    return ""


def _codex_model_is_available(model: Mapping[str, Any]) -> bool:
    visibility = _codex_model_value(model, "visibility", "status").lower()
    if visibility in {"hidden", "private", "unavailable", "disabled"}:
        return False
    if model.get("hidden") is True or model.get("is_hidden") is True:
        return False
    if model.get("available") is False or model.get("enabled") is False:
        return False
    return True


def _format_codex_effort_label(effort: str) -> str:
    return {
        "xhigh": "Extra High",
        "max": "Max",
        "ultra": "Ultra",
    }.get(effort, effort.capitalize())


def _normalize_codex_efforts(model: Mapping[str, Any]) -> list[dict[str, str]]:
    raw_efforts = (
        model.get("supported_reasoning_levels")
        or model.get("supported_reasoning_efforts")
        or model.get("supportedReasoningEfforts")
        or model.get("reasoning_efforts")
        or []
    )
    if isinstance(raw_efforts, Mapping):
        raw_efforts = raw_efforts.get("data") or raw_efforts.get("efforts") or []
    if not isinstance(raw_efforts, list):
        return []

    efforts = []
    seen_ids = set()
    for raw_effort in raw_efforts:
        if isinstance(raw_effort, Mapping):
            effort_id = _codex_model_value(
                raw_effort,
                "effort",
                "reasoning_effort",
                "reasoningEffort",
                "id",
                "value",
                "name",
            ).lower()
            description = _codex_model_value(raw_effort, "description", "details")
            label = _codex_model_value(raw_effort, "label", "title", "displayName")
        else:
            effort_id = str(raw_effort or "").strip().lower()
            description = ""
            label = ""
        if not effort_id or effort_id in seen_ids:
            continue
        efforts.append({
            "id": effort_id,
            "label": label or _format_codex_effort_label(effort_id),
            "description": description,
        })
        seen_ids.add(effort_id)
    return efforts


def _normalize_codex_model(model: Mapping[str, Any]) -> Optional[dict[str, Any]]:
    model_id = _codex_model_value(model, "slug", "id", "model", "name")
    if not model_id or not _codex_model_is_available(model):
        return None

    modalities = model.get("input_modalities") or model.get("inputModalities") or model.get("modalities") or []
    if isinstance(modalities, str):
        modalities = [modalities]
    supports_vision = bool(model.get("supportsVision") or model.get("supports_vision"))
    supports_vision = supports_vision or any(
        str(modality).strip().lower() in {"image", "vision"}
        for modality in modalities
    )
    efforts = _normalize_codex_efforts(model)
    default_effort = _codex_model_value(
        model,
        "default_reasoning_level",
        "default_reasoning_effort",
        "defaultReasoningEffort",
    ).lower()
    return {
        "id": model_id,
        "label": _codex_model_value(model, "title", "display_name", "displayName") or model_id,
        "supportsVision": supports_vision,
        "efforts": efforts,
        "defaultEffort": default_effort,
    }


def _codex_client_version() -> str:
    return os.environ.get("CODEX_CLIENT_VERSION", CODEX_DEFAULT_CLIENT_VERSION)


def _codex_request_headers(access_token: str, account_id: str) -> dict[str, str]:
    return {
        "Authorization": f"Bearer {access_token}",
        "ChatGPT-Account-ID": account_id,
        "originator": "codex_cli_rs",
        "Version": _codex_client_version(),
        "Accept": "application/json",
    }


def discover_codex_models(timeout: float = 10.0) -> dict[str, Any]:
    """Return the models available to the stored ChatGPT Codex account."""
    for attempt in range(2):
        access_token = get_access_token()
        account_id = get_codex_account_id()
        audit_emitter, audit_event_id = _audit_request_start(
            name="ai.model_discovery",
            url=CODEX_MODELS_URL,
            method="GET",
            body={"client_version": _codex_client_version()},
            provider="openai-codex",
        )
        try:
            with httpx.Client(timeout=timeout) as client:
                response = client.get(
                    CODEX_MODELS_URL,
                    headers=_codex_request_headers(access_token, account_id),
                    params={"client_version": _codex_client_version()},
                )
        except Exception as exc:
            _audit_request_finish(audit_emitter, audit_event_id, error=str(exc))
            raise
        if response.status_code in {401, 403}:
            _audit_request_finish(
                audit_emitter,
                audit_event_id,
                response_body=getattr(response, "text", ""),
                status_code=response.status_code,
                error="ChatGPT authorization was rejected",
            )
            if attempt:
                raise CodexReauthRequired("ChatGPT authorization was rejected. Reconnect ChatGPT.")
            refresh_credentials(default_codex_store())
            continue
        try:
            response.raise_for_status()
            payload = response.json()
        except Exception as exc:
            _audit_request_finish(
                audit_emitter,
                audit_event_id,
                response_body=getattr(response, "text", ""),
                status_code=int(getattr(response, "status_code", 0) or 0),
                error=str(exc),
            )
            raise
        _audit_request_finish(
            audit_emitter,
            audit_event_id,
            response_body=getattr(response, "text", ""),
            status_code=int(getattr(response, "status_code", 0) or 0),
        )
        raw_models = payload.get("models") if isinstance(payload, dict) else payload
        if isinstance(raw_models, dict):
            raw_models = raw_models.get("data") or raw_models.get("models") or []
        if not isinstance(raw_models, list):
            raw_models = []

        models = []
        seen_ids = set()
        for raw_model in raw_models:
            if not isinstance(raw_model, Mapping):
                continue
            normalized = _normalize_codex_model(raw_model)
            if normalized and normalized["id"] not in seen_ids:
                models.append(normalized)
                seen_ids.add(normalized["id"])

        default_model = ""
        if isinstance(payload, dict):
            default_model = str(
                payload.get("default_model")
                or payload.get("defaultModel")
                or payload.get("default")
                or ""
            ).strip()
        if not default_model:
            configured_default = _codex_default_model()
            if configured_default in seen_ids:
                default_model = configured_default
        if default_model and default_model not in seen_ids:
            default_model = ""
        return {"models": models, "defaultModel": default_model}

    raise RuntimeError("Unable to discover Codex models.")


def resolve_lmstudio_model(
    config: AIConfig,
    model: Optional[str] = None,
    *,
    require_vision: bool = False,
    timeout: float = 10.0,
) -> str:
    resolved = _normalize_model_for_provider(
        model or config.text_model,
        "lmstudio",
        "vision" if require_vision else "text",
    )
    if resolved:
        return resolved

    discovered = discover_lmstudio_models(
        config.resolved_base_url(),
        api_key=config.api_key,
        timeout=timeout,
    )
    pool = discovered["visionModels"] if require_vision else discovered["textModels"]
    if not pool:
        capability = "vision" if require_vision else "text"
        raise RuntimeError(
            f"No LM Studio {capability} models available. Detect LM Studio in Settings and select a model."
        )

    loaded = next((entry for entry in pool if entry.get("isLoaded")), None)
    chosen = loaded or pool[0]
    model_id = str(chosen.get("id") or "").strip()
    if not model_id:
        raise RuntimeError("LM Studio discovery returned a model without an id.")
    return model_id



def _gemini_chat(
    config: AIConfig,
    prompt: str,
    *,
    system_prompt: Optional[str] = None,
    json_mode: bool = False,
    model: Optional[str] = None,
    contents: Optional[Sequence[Any]] = None,
):
    from google import genai
    from google.genai import types

    client = genai.Client(api_key=config.api_key)
    content_items: list[Any] = list(contents or [])
    if not content_items:
        content_items = [prompt]

    generate_config_kwargs: dict[str, Any] = {}
    if system_prompt:
        generate_config_kwargs["system_instruction"] = system_prompt
    if json_mode:
        generate_config_kwargs["response_mime_type"] = "application/json"

    resolved_model = model or config.text_model
    endpoint = f"https://generativelanguage.googleapis.com/v1beta/models/{resolved_model}:generateContent"
    audit_emitter, audit_event_id = _audit_request_start(
        name="ai.analysis",
        url=endpoint,
        method="POST",
        body={"model": resolved_model, "contents": content_items, "config": generate_config_kwargs},
        provider="gemini",
        binary=False,
    )
    try:
        response = client.models.generate_content(
            model=resolved_model,
            contents=content_items,
            config=types.GenerateContentConfig(**generate_config_kwargs) if generate_config_kwargs else None,
        )
        text = response.text or ""
    except Exception as exc:
        _audit_request_finish(audit_emitter, audit_event_id, error=str(exc), binary=False)
        raise
    _audit_request_finish(
        audit_emitter,
        audit_event_id,
        response_body=text,
        status_code=200,
        binary=False,
    )
    return text


def _image_data_url(image: Any) -> str:
    encoded = _encode_image_source(image)
    mime = "image/jpeg" if encoded.startswith("/9j/") else "image/png"
    return f"data:{mime};base64,{encoded}"


def _build_openai_message(prompt: str, images: Optional[Sequence[Any]] = None) -> dict[str, Any]:
    if not images:
        return {"role": "user", "content": prompt}

    content = [{"type": "text", "text": prompt}]
    for image in images:
        content.append(
            {
                "type": "image_url",
                "image_url": {"url": _image_data_url(image)},
            }
        )
    return {"role": "user", "content": content}


def _build_codex_input(prompt: str, images: Optional[Sequence[Any]] = None) -> list[dict[str, Any]]:
    content: list[dict[str, Any]] = [{"type": "input_text", "text": prompt}]
    for image in images or []:
        content.append({
            "type": "input_image",
            "image_url": _image_data_url(image),
        })
    return [{"role": "user", "content": content}]


def _codex_timeout(timeout: Optional[float]) -> Optional[float]:
    """Use an unlimited stream unless the caller explicitly supplies a timeout."""
    if timeout is None or timeout <= 0:
        return None
    return float(timeout)


def _extract_codex_sse_text(lines: Sequence[Any], *, deadline: float | None = None) -> str:
    chunks: list[str] = []
    for raw_line in lines:
        if deadline is not None and time.monotonic() >= deadline:
            raise TimeoutError("Codex response exceeded the configured timeout")
        line = raw_line.decode("utf-8") if isinstance(raw_line, bytes) else str(raw_line)
        if not line.startswith("data:"):
            continue
        data = line[5:].strip()
        if data == "[DONE]":
            break
        try:
            event = json.loads(data)
        except json.JSONDecodeError:
            continue
        if event.get("type") == "response.output_text.delta":
            delta = event.get("delta")
            if isinstance(delta, str):
                chunks.append(delta)
    return "".join(chunks)


def _codex_chat(
    config: AIConfig,
    prompt: str,
    *,
    system_prompt: Optional[str] = None,
    json_mode: bool = False,
    model: Optional[str] = None,
    reasoning_effort: Optional[str] = None,
    images: Optional[Sequence[Any]] = None,
    timeout: float = 300.0,
) -> str:
    del json_mode
    timeout = _codex_timeout(timeout)
    resolved_model = _normalize_model_for_provider(model or config.text_model, "openai-codex", "text")
    if resolved_model.lower() in AUTO_MODEL_VALUES:
        resolved_model = _codex_default_model()

    selected_effort = _normalize_reasoning_effort(
        reasoning_effort
        if reasoning_effort is not None
        else (config.vision_reasoning_effort if images else config.reasoning_effort)
    )

    payload: dict[str, Any] = {
        "model": resolved_model,
        "input": _build_codex_input(prompt, images),
        "stream": True,
        "store": False,
        "include": ["reasoning.encrypted_content"],
    }
    if system_prompt:
        payload["instructions"] = system_prompt
    if selected_effort:
        payload["reasoning"] = {"effort": selected_effort}
    text = ""
    deadline = time.monotonic() + timeout if timeout is not None else None
    auth_refreshed = False
    for attempt in range(CODEX_STREAM_MAX_ATTEMPTS):
        remaining = deadline - time.monotonic() if deadline is not None else None
        if remaining is not None and remaining <= 0:
            raise RuntimeError(f"Codex streaming request timed out after {timeout:.0f}s")
        access_token = get_access_token()
        account_id = get_codex_account_id()
        request_id = str(uuid.uuid4())
        headers = {
            "Authorization": f"Bearer {access_token}",
            "ChatGPT-Account-ID": account_id,
            "originator": "codex_cli_rs",
            "Version": _codex_client_version(),
            "session_id": request_id,
            "x-client-request-id": request_id,
            "Content-Type": "application/json",
            "Accept": "text/event-stream",
        }
        audit_emitter, audit_event_id = _audit_request_start(
            name="ai.analysis",
            url="https://chatgpt.com/backend-api/codex/responses",
            method="POST",
            body=payload,
            provider="openai-codex",
            binary=bool(images),
        )

        try:
            with httpx.Client(timeout=remaining) as client:
                with client.stream(
                    "POST",
                    "https://chatgpt.com/backend-api/codex/responses",
                    headers=headers,
                    json=payload,
                ) as response:
                    if response.status_code in {401, 403}:
                        response_body = response.read().decode("utf-8", errors="replace")
                        _audit_request_finish(
                            audit_emitter,
                            audit_event_id,
                            response_body=response_body,
                            status_code=response.status_code,
                            error="ChatGPT authorization was rejected",
                            binary=bool(images),
                        )
                        if auth_refreshed:
                            raise CodexReauthRequired("ChatGPT authorization was rejected. Reconnect ChatGPT.")
                        refresh_credentials(default_codex_store())
                        auth_refreshed = True
                        continue
                    try:
                        response.raise_for_status()
                    except httpx.HTTPStatusError as exc:
                        response_body = response.read().decode("utf-8", errors="replace")
                        _audit_request_finish(
                            audit_emitter,
                            audit_event_id,
                            response_body=response_body,
                            status_code=int(getattr(response, "status_code", 0) or 0),
                            error=str(exc),
                            binary=bool(images),
                        )
                        raise
                    captured_lines = []

                    def iter_lines_with_capture():
                        for line in response.iter_lines():
                            captured_lines.append(line)
                            yield line

                    text = _extract_codex_sse_text(iter_lines_with_capture(), deadline=deadline)
                    _audit_request_finish(
                        audit_emitter,
                        audit_event_id,
                        response_body="\n".join(str(line) for line in captured_lines),
                        status_code=response.status_code,
                        binary=bool(images),
                    )
            break
        except TimeoutError as exc:
            _audit_request_finish(audit_emitter, audit_event_id, error=str(exc), binary=bool(images))
            message = (
                "Codex streaming request timed out"
                if timeout is None
                else f"Codex streaming request timed out after {timeout:.0f}s"
            )
            raise RuntimeError(message) from exc
        except httpx.TimeoutException as exc:
            _audit_request_finish(audit_emitter, audit_event_id, error=str(exc), binary=bool(images))
            message = (
                "Codex streaming request timed out"
                if timeout is None
                else f"Codex streaming request timed out after {timeout:.0f}s"
            )
            raise RuntimeError(message) from exc
        except httpx.TransportError as exc:
            _audit_request_finish(audit_emitter, audit_event_id, error=str(exc), binary=bool(images))
            if attempt == CODEX_STREAM_MAX_ATTEMPTS - 1:
                raise RuntimeError(
                    f"Codex streaming request failed after {CODEX_STREAM_MAX_ATTEMPTS} attempts: {exc}"
                ) from exc
            backoff = CODEX_STREAM_RETRY_BACKOFF_SECONDS * (2 ** attempt)
            if deadline is not None:
                backoff = min(backoff, max(0.0, deadline - time.monotonic()))
            time.sleep(backoff)
    if not text:
        raise RuntimeError("Codex returned no text output.")
    return text


def _lmstudio_chat(
    config: AIConfig,
    prompt: str,
    *,
    system_prompt: Optional[str] = None,
    json_mode: bool = False,
    model: Optional[str] = None,
    images: Optional[Sequence[Any]] = None,
    timeout: float = 300.0,
) -> str:
    url = f"{config.resolved_base_url()}/v1/chat/completions"
    resolved_model = resolve_lmstudio_model(
        config,
        model=model or config.text_model,
        require_vision=bool(images),
        timeout=min(timeout, 10.0),
    )
    messages: list[dict[str, Any]] = []
    if system_prompt:
        messages.append({"role": "system", "content": system_prompt})
    messages.append(_build_openai_message(prompt, images))

    payload: dict[str, Any] = {
        "model": resolved_model,
        "messages": messages,
        "temperature": 0.2,
    }
    # LM Studio requires 'json_schema' or 'text' for response_format.type.
    # Since we don't have a JSON schema, rely on system prompts and extract_json_text.
    audit_emitter, audit_event_id = _audit_request_start(
        name="ai.analysis",
        url=url,
        method="POST",
        body=payload,
        provider="lmstudio",
        binary=bool(images),
    )
    try:
        with httpx.Client(timeout=timeout) as client:
            response = client.post(
                url,
                headers=_build_bearer_headers(config.api_key),
                json=payload,
            )
        response.raise_for_status()
        data = response.json()
    except Exception as exc:
        _audit_request_finish(
            audit_emitter,
            audit_event_id,
            response_body=getattr(locals().get("response"), "text", ""),
            status_code=int(getattr(locals().get("response"), "status_code", 0) or 0),
            error=str(exc),
            binary=bool(images),
        )
        raise
    _audit_request_finish(
        audit_emitter,
        audit_event_id,
        response_body=getattr(response, "text", ""),
        status_code=int(getattr(response, "status_code", 0) or 0),
        binary=bool(images),
    )
    return ((data.get("choices") or [{}])[0].get("message") or {}).get("content") or ""


def _openrouter_chat(
    config: AIConfig,
    prompt: str,
    *,
    system_prompt: Optional[str] = None,
    json_mode: bool = False,
    model: Optional[str] = None,
    images: Optional[Sequence[Any]] = None,
    timeout: float = 300.0,
) -> str:
    url = f"{config.resolved_base_url()}/chat/completions"
    resolved_model = _normalize_model_for_provider(
        model or config.text_model,
        "openrouter",
        "vision" if images else "text",
    )
    messages: list[dict[str, Any]] = []
    if system_prompt:
        messages.append({"role": "system", "content": system_prompt})
    messages.append(_build_openai_message(prompt, images))

    payload: dict[str, Any] = {
        "model": resolved_model,
        "messages": messages,
        "temperature": 0.2,
    }
    if json_mode:
        payload["response_format"] = {"type": "json_object"}

    audit_emitter, audit_event_id = _audit_request_start(
        name="ai.analysis",
        url=url,
        method="POST",
        body=payload,
        provider="openrouter",
        binary=bool(images),
    )
    try:
        with httpx.Client(timeout=timeout) as client:
            response = client.post(
                url,
                headers=_build_bearer_headers(config.api_key),
                json=payload,
            )
        response.raise_for_status()
        data = response.json()
    except Exception as exc:
        _audit_request_finish(
            audit_emitter,
            audit_event_id,
            response_body=getattr(locals().get("response"), "text", ""),
            status_code=int(getattr(locals().get("response"), "status_code", 0) or 0),
            error=str(exc),
            binary=bool(images),
        )
        raise
    _audit_request_finish(
        audit_emitter,
        audit_event_id,
        response_body=getattr(response, "text", ""),
        status_code=int(getattr(response, "status_code", 0) or 0),
        binary=bool(images),
    )
    return ((data.get("choices") or [{}])[0].get("message") or {}).get("content") or ""


def _openai_compatible_chat(
    config: AIConfig,
    prompt: str,
    *,
    system_prompt: Optional[str] = None,
    json_mode: bool = False,
    model: Optional[str] = None,
    images: Optional[Sequence[Any]] = None,
    timeout: float = 300.0,
) -> str:
    """Call a configured OpenAI-compatible chat-completions endpoint."""
    base_url = config.resolved_base_url()
    if not base_url:
        raise ValueError("AI_BASE_URL is required for openai-compatible chat")
    url = f"{base_url}/chat/completions"
    messages: list[dict[str, Any]] = []
    if system_prompt:
        messages.append({"role": "system", "content": system_prompt})
    messages.append(_build_openai_message(prompt, images))
    payload: dict[str, Any] = {
        "model": model or config.text_model,
        "messages": messages,
        "temperature": 0.2,
    }
    if json_mode:
        payload["response_format"] = {"type": "json_object"}

    audit_emitter, audit_event_id = _audit_request_start(
        name="ai.analysis",
        url=url,
        method="POST",
        body=payload,
        provider="openai-compatible",
        binary=bool(images),
    )
    try:
        with httpx.Client(timeout=timeout) as client:
            response = client.post(
                url,
                headers=_build_bearer_headers(config.api_key),
                json=payload,
            )
        response.raise_for_status()
        data = response.json()
    except Exception as exc:
        _audit_request_finish(
            audit_emitter,
            audit_event_id,
            response_body=getattr(locals().get("response"), "text", ""),
            status_code=int(getattr(locals().get("response"), "status_code", 0) or 0),
            error=str(exc),
            binary=bool(images),
        )
        raise
    _audit_request_finish(
        audit_emitter,
        audit_event_id,
        response_body=getattr(response, "text", ""),
        status_code=int(getattr(response, "status_code", 0) or 0),
        binary=bool(images),
    )
    return ((data.get("choices") or [{}])[0].get("message") or {}).get("content") or ""


def chat_completion(
    config: AIConfig,
    prompt: str,
    *,
    system_prompt: Optional[str] = None,
    json_mode: bool = False,
    model: Optional[str] = None,
    reasoning_effort: Optional[str] = None,
    images: Optional[Sequence[Any]] = None,
    timeout: float = 300.0,
) -> str:
    provider = config.normalized_provider()
    if provider == "gemini":
        return _gemini_chat(
            config,
            prompt,
            system_prompt=system_prompt,
            json_mode=json_mode,
            model=model or config.text_model,
            contents=[prompt] if not images else [prompt, *images],
        )

    if provider == "lmstudio":
        return _lmstudio_chat(
            config,
            prompt,
            system_prompt=system_prompt,
            json_mode=json_mode,
            model=model or config.text_model,
            images=images,
            timeout=timeout,
        )

    if provider == "openrouter":
        return _openrouter_chat(
            config,
            prompt,
            system_prompt=system_prompt,
            json_mode=json_mode,
            model=model or config.text_model,
            images=images,
            timeout=timeout,
        )

    if provider == "openai-compatible":
        return _openai_compatible_chat(
            config,
            prompt,
            system_prompt=system_prompt,
            json_mode=json_mode,
            model=model or config.text_model,
            images=images,
            timeout=timeout,
        )

    if provider == "openai-codex":
        selected_effort = reasoning_effort
        if selected_effort is None:
            if images:
                selected_effort = config.vision_reasoning_effort
            else:
                selected_effort = config.reasoning_effort
        return _codex_chat(
            config,
            prompt,
            system_prompt=system_prompt,
            json_mode=json_mode,
            model=model or config.text_model,
            reasoning_effort=selected_effort,
            images=images,
            timeout=timeout,
        )

    raise ValueError(f"Unsupported AI provider: {config.provider}")


def chat_json(
    config: AIConfig,
    prompt: str,
    *,
    system_prompt: Optional[str] = None,
    model: Optional[str] = None,
    reasoning_effort: Optional[str] = None,
    images: Optional[Sequence[Any]] = None,
    timeout: float = 300.0,
) -> dict[str, Any]:
    raw = chat_completion(
        config,
        prompt,
        system_prompt=system_prompt,
        json_mode=True,
        model=model,
        reasoning_effort=reasoning_effort,
        images=images,
        timeout=timeout,
    )
    text = extract_json_text(raw)
    return json.loads(text)


def _local_ollama_request_target(base_url: str) -> tuple[str, str]:
    """Resolve an approved local Ollama host once and pin the HTTP request to it."""
    raw_url = str(base_url or "").strip()
    if not raw_url:
        raise ValueError("Ollama base URL is required for local clip analysis")
    try:
        parsed = urlsplit(raw_url)
        hostname = parsed.hostname
        configured_port = parsed.port
        port = configured_port if configured_port is not None else 80
    except ValueError as exc:
        raise ValueError("Invalid local Ollama URL") from exc

    if (
        parsed.scheme.lower() != "http"
        or not hostname
        or parsed.username is not None
        or parsed.password is not None
        or parsed.query
        or parsed.fragment
        or parsed.path not in {"", "/"}
        or not 1 <= port <= 65535
    ):
        raise ValueError("Ollama must use a local HTTP origin without credentials or a path")

    hostname = hostname.rstrip(".").lower()
    host_is_docker_gateway = hostname == "host.docker.internal"
    if not host_is_docker_gateway and hostname != "localhost":
        try:
            address = ipaddress.ip_address(hostname)
        except ValueError as exc:
            raise ValueError(
                "Ollama host must be localhost, a loopback IP, or host.docker.internal"
            ) from exc
        if not address.is_loopback:
            raise ValueError(
                "Ollama host must be localhost, a loopback IP, or host.docker.internal"
            )

    try:
        resolved = socket.getaddrinfo(hostname, port, type=socket.SOCK_STREAM)
    except OSError as exc:
        raise ValueError("Unable to resolve the local Ollama host") from exc

    addresses = set()
    for result in resolved:
        try:
            address = ipaddress.ip_address(result[4][0])
        except ValueError as exc:
            raise ValueError("Ollama resolved to an invalid address") from exc
        mapped_address = getattr(address, "ipv4_mapped", None)
        if mapped_address is not None:
            address = mapped_address
        is_allowed = address.is_loopback or (
            host_is_docker_gateway and address.is_private
        )
        if not is_allowed:
            raise ValueError("Ollama must resolve only to a local address")
        addresses.add(address)

    if not addresses:
        raise ValueError("Ollama host did not resolve to a local address")

    pinned_address = sorted(
        addresses, key=lambda address: (address.version != 4, str(address))
    )[0]
    pinned_host = f"[{pinned_address}]" if pinned_address.version == 6 else str(pinned_address)
    request_url = f"http://{pinned_host}:{port}"
    original_host = f"[{hostname}]" if ":" in hostname else hostname
    host_header = (
        f"{original_host}:{configured_port}"
        if configured_port is not None
        else original_host
    )
    return request_url, host_header


OLLAMA_CLIP_ANALYSIS_MIN_NUM_CTX = 16384
OLLAMA_CLIP_ANALYSIS_MAX_NUM_CTX = 32768
OLLAMA_CLIP_ANALYSIS_NUM_PREDICT = 4096
OLLAMA_CLIP_ANALYSIS_CONTEXT_RESERVE = 2048


def _ollama_error_detail(response: httpx.Response) -> str:
    """Return a readable error from Ollama, including nested runner errors."""
    raw_detail = response.text.strip()
    try:
        payload = response.json()
    except ValueError:
        return raw_detail[:1000]

    error = payload.get("error") if isinstance(payload, dict) else None
    if isinstance(error, str):
        try:
            nested_payload = json.loads(error)
        except json.JSONDecodeError:
            return error[:1000]
        error = (
            nested_payload.get("error", nested_payload)
            if isinstance(nested_payload, dict)
            else error
        )

    if isinstance(error, dict):
        code = str(error.get("code") or "").strip()
        message = str(error.get("message") or "").strip()
        if code and message:
            return f"{code}: {message}"[:1000]
        if message:
            return message[:1000]
    return str(error or raw_detail)[:1000]


def _ollama_clip_analysis_context(prompt: str, image_count: int) -> int:
    """Choose a bounded context large enough for the transcript and sampled frames."""
    prompt_tokens = (len(prompt) + 1) // 2
    estimated_request_tokens = (
        prompt_tokens
        + max(0, image_count) * 1024
        + OLLAMA_CLIP_ANALYSIS_NUM_PREDICT
        + OLLAMA_CLIP_ANALYSIS_CONTEXT_RESERVE
    )
    required_context = max(OLLAMA_CLIP_ANALYSIS_MIN_NUM_CTX, estimated_request_tokens)
    rounded_context = ((required_context + 8191) // 8192) * 8192
    return min(OLLAMA_CLIP_ANALYSIS_MAX_NUM_CTX, rounded_context)


class OllamaResponseError(ValueError):
    """Ollama accepted the request but returned no usable structured answer."""


def ollama_chat_json(
    base_url: str,
    model: str,
    prompt: str,
    *,
    system_prompt: Optional[str] = None,
    images: Optional[Sequence[bytes | str]] = None,
    keep_alive: str | int = "30s",
    timeout: float = 300.0,
) -> dict[str, Any]:
    """Request structured text and optional image analysis from native Ollama."""
    model_id = str(model or "").strip()
    if not model_id:
        raise ValueError("Ollama vision model is required for local clip analysis")
    origin, host_header = _local_ollama_request_target(base_url)

    encoded_images = [
        image if isinstance(image, str) else base64.b64encode(image).decode("ascii")
        for image in (images or [])
    ]
    messages: list[dict[str, Any]] = []
    if system_prompt:
        messages.append({"role": "system", "content": system_prompt})
    user_message: dict[str, Any] = {"role": "user", "content": prompt}
    if encoded_images:
        user_message["images"] = encoded_images
    messages.append(user_message)
    payload = {
        "model": model_id,
        "messages": messages,
        "format": "json",
        "stream": False,
        "keep_alive": keep_alive,
        "options": {
            "temperature": 0.2,
            "num_ctx": _ollama_clip_analysis_context(prompt, len(encoded_images)),
            "num_predict": OLLAMA_CLIP_ANALYSIS_NUM_PREDICT,
        },
    }
    # Qwen 3.5 can spend the entire output budget reasoning before emitting JSON.
    if model_id.lower().split(":")[0] == "qwen3.5":
        payload["think"] = False

    with httpx.Client(
        timeout=timeout,
        follow_redirects=False,
        trust_env=False,
    ) as client:
        response = client.post(
            f"{origin}/api/chat",
            json=payload,
            headers={"Host": host_header},
        )
    try:
        response.raise_for_status()
    except httpx.HTTPStatusError as exc:
        detail = _ollama_error_detail(response)
        if detail:
            raise RuntimeError(
                f"Ollama chat request failed with HTTP {exc.response.status_code}: "
                f"{detail[:1000]}"
            ) from exc
        raise
    body = response.json()
    content = (body.get("message") or {}).get("content") or ""
    if not isinstance(content, str) or not content.strip():
        if body.get("done_reason") == "length":
            raise OllamaResponseError("Ollama exhausted the output budget")
        raise OllamaResponseError("Ollama returned an empty clip analysis response")
    try:
        return json.loads(extract_json_text(content))
    except json.JSONDecodeError as exc:
        raise OllamaResponseError("Ollama returned invalid JSON for clip analysis") from exc


def unload_ollama_model(
    base_url: str,
    model: str,
    *,
    timeout: float = 10.0,
) -> None:
    """Ask Ollama to unload a model without running another inference."""
    model_id = str(model or "").strip()
    if not str(base_url or "").strip() or not model_id:
        return
    origin, host_header = _local_ollama_request_target(base_url)
    with httpx.Client(
        timeout=timeout,
        follow_redirects=False,
        trust_env=False,
    ) as client:
        response = client.post(
            f"{origin}/api/generate",
            json={"model": model_id, "keep_alive": 0, "stream": False},
            headers={"Host": host_header},
        )
    response.raise_for_status()
