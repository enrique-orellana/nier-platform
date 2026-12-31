"""One supervisor process per desktop session. Close stdin to stop the session."""

import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import threading
import time
import urllib.request
import uuid
import winreg

import win32api
import win32job
from dotenv import dotenv_values

from database import Database, HOME, ROOT, TOOLS, check_port, media_root

EDITOR, RENDER, AUDIO, OLLAMA = 18575, 13101, 18100, 11434
LOOPBACK = "http://127.0.0.1:"
HTTP = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def status(name, state):
    try:
        print(json.dumps([name, state]), flush=True)
    except OSError:
        # Closing the desktop window closes both pipes before teardown finishes.
        pass


def own_process_tree():
    # Children inherit membership, even when a worker creates its own process group.
    job = win32job.CreateJobObject(None, "OpenShorts-" + uuid.uuid4().hex)
    kind = win32job.JobObjectExtendedLimitInformation
    limits = win32job.QueryInformationJobObject(job, kind)
    limits["BasicLimitInformation"]["LimitFlags"] |= win32job.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
    win32job.SetInformationJobObject(job, kind, limits)
    win32job.AssignProcessToJobObject(job, win32api.GetCurrentProcess())
    return job


def settings():
    values = {k: v for k, v in dotenv_values(ROOT / ".env", interpolate=False).items() if v is not None}
    for key in values:
        if key in os.environ:
            values[key] = os.environ[key]
        if key.endswith("_URL"):
            values[key] = values[key].replace("://host.docker.internal:", "://127.0.0.1:")
    values.setdefault("AI_TRANSCRIPTION_PROVIDER", "openai-compatible")
    values.setdefault("AI_TRANSCRIPTION_MODEL", "Systran/faster-whisper-small")
    values.setdefault("AUDIO_EVENT_PROVIDER", "openshorts-events-v1")
    values.setdefault("AUDIO_EVENT_MODEL", "yamnet")
    values.setdefault("AUDIO_EVENT_DETECTOR", "yamnet")
    values.setdefault("AUDIO_EVENT_MAX_UPLOAD_BYTES", "26214400")
    values.setdefault("YAMNET_MODEL_URL", "https://tfhub.dev/google/yamnet/1")
    values.setdefault("YAMNET_EVENT_MIN_CONFIDENCE", "0.4")
    for key, host in [("AI_TRANSCRIPTION_BASE_URL", "speaches"), ("AUDIO_EVENT_BASE_URL", "local-audio-events")]:
        if not values.get(key) or values[key].startswith(f"http://{host}:"):
            values[key] = f"{LOOPBACK}{AUDIO}/v1"
    return values


def healthy(port, path):
    try:
        with HTTP.open(f"{LOOPBACK}{port}{path}", timeout=1) as response:
            data = json.load(response)
            if port == OLLAMA:
                return isinstance(data.get("models"), list)
            return response.status == 200 and isinstance(data, dict)
    except (OSError, ValueError, AttributeError):
        return False


def ollama_models():
    if os.getenv("OLLAMA_MODELS"):
        return os.environ["OLLAMA_MODELS"]
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, "Environment") as key:
            return winreg.QueryValueEx(key, "OLLAMA_MODELS")[0]
    except OSError:
        return str(Path.home() / ".ollama/models")


def ollama_env(values):
    env = {k: v for k, v in values.items() if k.startswith(("OLLAMA_", "GGML_"))}
    env["OLLAMA_MODELS"] = env.get("OLLAMA_MODELS") or ollama_models()
    env["OLLAMA_HOST"] = f"127.0.0.1:{OLLAMA}"
    return env


def renderer_env(values, media):
    binary = shutil.which("ffmpeg.exe")
    if not binary:
        raise FileNotFoundError("FFmpeg")
    ffmpeg = Path(binary)
    if ffmpeg.parent.name.lower() == "shims":
        ffmpeg = ffmpeg.parent.parent / "apps/ffmpeg/current/bin/ffmpeg.exe"
    if not ffmpeg.is_file():
        raise FileNotFoundError("FFmpeg")
    base = ROOT / "render-service"
    api = LOOPBACK + str(EDITOR)
    return dict(
        PORT=str(RENDER), OUTPUT_DIR=str(media / "output"),
        PATH=str(ffmpeg.parent) + os.pathsep + os.environ["PATH"],
        REMOTION_BUNDLE_PATH=str(ROOT / "remotion"),
        RENDER_HARDWARE_ACCELERATION="if-possible", RENDER_FFMPEG_PATH=str(ffmpeg),
        RENDER_FFMPEG_DIRECTORY=str(base / ".native-renderer/binaries"),
        RENDER_HARDWARE_VIDEO_BITRATE="40M", RENDER_MEDIA_CACHE_SIZE_MB="1024",
        RENDER_CONCURRENCY="2", RENDER_MAX_CONCURRENCY="1",
        OPENSHORTS_HOST_FFMPEG_PATH=str(ffmpeg),
        OPENSHORTS_BUNDLED_FFMPEG_PATH=str(base / "node_modules/@remotion/compositor-win32-x64-msvc/ffmpeg.exe"),
        RENDER_METRICS_URL=api + "/api/render-metrics", RENDER_SOURCE_PROXY_STORAGE_BASE_URL=api,
        **{k: v for k, v in values.items() if k.startswith("AWS_S3_") and k.endswith("_URL")},
    )


class Session:
    def __init__(self):
        self.db = Database()
        self.processes = {}
        self.stop = threading.Event()
        self.stage = "Database"

    def launch(self, name, args, env, cwd):
        self.stage = name
        status(name, "Starting")
        with (HOME / (name + ".log")).open("wb") as log:
            self.processes[name] = subprocess.Popen(
                args, cwd=cwd, stdin=subprocess.PIPE, stdout=log, stderr=log,
                env={**os.environ, "OPENSHORTS_DESKTOP": "1", "PYTHONUTF8": "1", **env},
                creationflags=subprocess.CREATE_NO_WINDOW,
            )

    def run(self):
        media = media_root()
        (media / "output").mkdir(parents=True, exist_ok=True)
        models = media / "models"
        for name, port in [("Editor", EDITOR), ("Renderer", RENDER), ("Audio", AUDIO)]:
            self.stage = name
            check_port(port)
        values = settings()
        self.stage = "Database"
        status("Database", "Starting")
        database = self.db.start()
        status("Database", "Ready")
        if self.stop.is_set():
            return
        self.stage = "Ollama"
        if healthy(OLLAMA, "/api/tags"):
            status("Ollama", "External")
        else:
            check_port(OLLAMA)
            self.launch("Ollama", ["ollama.exe", "serve"], ollama_env(values), media)
        audio = {k: v for k, v in values.items() if k.startswith(("YAMNET_", "SPEACHES_", "AUDIO_EVENT_"))
                 and not k.endswith(("_KEY", "_BASE_URL"))}
        audio.update(AI_TRANSCRIPTION_MODEL=values["AI_TRANSCRIPTION_MODEL"],
                     DISCOVERY_WHISPER_MODEL=values.get("DISCOVERY_WHISPER_MODEL", ""),
                     TFHUB_CACHE_DIR=str(models / "events"), HF_HUB_CACHE=str(models / "speech"),
                     TF_NUM_INTRAOP_THREADS=values.get("YAMNET_CPU_THREADS", "1"), TF_NUM_INTEROP_THREADS="1")
        self.launch("Audio", [TOOLS / "audio/Scripts/python.exe", "-m", "uvicorn",
                    "desktop.audio:app", "--host", "127.0.0.1", "--port", str(AUDIO)], audio, ROOT)
        self.stage = "Renderer"
        self.launch("Renderer", ["node.exe", "dist/server.js"], renderer_env(values, media), ROOT / "render-service")
        self.stage = "Editor"
        values.update(PORT=str(EDITOR), OUTPUT_DIR="output", DATABASE_URL=database,
                      PYTHON_BINARY=sys.executable, PYTHON_WORKER_SCRIPT=str(ROOT / "python_worker.py"),
                      OPENSHORTS_WEB_DIR=str(TOOLS / "web"), RENDER_SERVICE_URL=LOOPBACK + str(RENDER),
                      LOCAL_AUDIO_ANALYSIS_LOCK_DIR=str(media / "output/.openshorts/audio-analysis-locks"),
                      OPENSHORTS_CODEX_AUTH_FILE=str(media / "output/.openshorts/codex-auth.json"),
                      NO_PROXY="localhost,127.0.0.1," + os.getenv("NO_PROXY", ""))
        if not (TOOLS / "web/index.html").is_file():
            raise FileNotFoundError("Editor assets")
        self.launch("Editor", [TOOLS / "api.exe"], values, media)
        checks = {"Editor": (EDITOR, "/ready"), "Renderer": (RENDER, "/health"),
                  "Audio": (AUDIO, "/health"), "Ollama": (OLLAMA, "/api/tags")}
        pending = set(self.processes)
        deadline = time.monotonic() + 180
        while not self.stop.wait(0.35):
            for name, proc in self.processes.items():
                self.stage = name
                if proc.poll() is not None:
                    raise RuntimeError("exited")
                if name in pending and healthy(*checks[name]):
                    pending.remove(name)
                    status(name, "Ready")
            if not pending:
                break
            if time.monotonic() > deadline:
                self.stage = sorted(pending)[0]
                raise TimeoutError()
        if self.stop.is_set():
            return
        status("Session", "Ready")
        while not self.stop.wait(2):
            for name, proc in self.processes.items():
                self.stage = name
                if proc.poll() is not None:
                    raise RuntimeError("exited")
            self.stage = "Database"
            if not (self.db.dir / "postmaster.pid").exists():
                raise RuntimeError("exited")

    def shutdown(self):
        for name in ("Editor", "Renderer"):
            proc = self.processes.get(name)
            if proc and proc.poll() is None:
                proc.stdin.close()
                try:
                    proc.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    proc.kill()
        self.db.stop()
        # The Job Object reaps the remaining model servers, workers and descendants.


def main():
    job = own_process_tree()
    session = Session()
    def monitor():
        try:
            os.read(sys.stdin.fileno(), 1)
        finally:
            session.stop.set()
    threading.Thread(target=monitor, daemon=True).start()
    try:
        session.run()
    except Exception as error:
        status(session.stage, "Port in use" if getattr(error, "winerror", 0) in (10013, 10048) else "Failed")
        raise
    finally:
        session.shutdown()
        status("Session", "Stopped")
        # Keep the handle alive until PostgreSQL has completed its checkpoint.
        job.Detach()


if __name__ == "__main__":
    main()
