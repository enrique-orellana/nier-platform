"""Session-owned optional workers. Only the lightweight gateway stays resident."""
from contextlib import contextmanager
import http.client
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import math
import os
import subprocess
import threading
import time
import uuid

import psutil
import win32api
import win32job

from database import HOME, ROOT, TOOLS, check_port
from studio_host import StudioHost, plan_edits

AUDIO_ROUTES = {"/v1/audio/transcriptions": "whisper", "/v1/audio/events": "yamnet"}
EDITOR_ORIGIN = "http://localhost:18575"


class Busy(Exception):
    pass


class Worker:
    def __init__(self, name, port, args, env, cwd, healthy, ttl=None):
        self.name, self.port, self.args = name, port, args
        self.env, self.cwd, self.healthy = env, cwd, healthy
        self.ttl = ttl
        self.lock = threading.RLock()
        self.process = self.job = None
        self.users = 0
        self.idle_since = 0
        self.state = "off"

    def running(self):
        if self.process and self.process.poll() is not None:
            if self.job:
                self.job.Close()
                self.job = None
            self.process = None
            self.state = "off" if self.state == "stopping" else "failed"
        return self.process is not None

    def start(self):
        with self.lock:
            if self.running():
                if self.state == "stopping":
                    raise Busy()
                return
            if self.name == "ollama" and self.healthy(self.port, "/api/tags"):
                self.state = "external"
                return
            self.state = "starting"
            try:
                check_port(self.port)
                self.job = win32job.CreateJobObject(None, "OpenShorts-" + uuid.uuid4().hex)
                kind = win32job.JobObjectExtendedLimitInformation
                limits = win32job.QueryInformationJobObject(self.job, kind)
                limits["BasicLimitInformation"]["LimitFlags"] |= win32job.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
                win32job.SetInformationJobObject(self.job, kind, limits)
                with (HOME / (self.name + ".log")).open("wb") as log:
                    self.process = subprocess.Popen(
                        self.args, cwd=self.cwd, stdin=subprocess.DEVNULL, stdout=log, stderr=log,
                        env={**os.environ, "PYTHONUTF8": "1", **self.env},
                        creationflags=subprocess.CREATE_NO_WINDOW,
                    )
                handle = win32api.OpenProcess(0x101, False, self.process.pid)  # SET_QUOTA | TERMINATE
                try:
                    win32job.AssignProcessToJobObject(self.job, handle)
                finally:
                    handle.Close()
                deadline = time.monotonic() + 60
                path = "/api/tags" if self.name == "ollama" else "/health"
                while not self.healthy(self.port, path):
                    if not self.running() or time.monotonic() >= deadline:
                        raise RuntimeError("Model worker failed to start")
                    time.sleep(.15)
                if not self.running():
                    raise RuntimeError("Model worker exited")
                self.idle_since = time.monotonic()
                self.state = "ready"
            except Exception:
                self.terminate()
                self.state = "failed"
                raise

    def terminate(self):
        self.state = "stopping"
        if self.job:
            self.job.Close()
            self.job = None
        if self.process:
            if self.process.poll() is None:
                self.process.kill()
            self.process.wait(timeout=5)
            self.process = None
        self.state = "off"

    def ollama_busy(self):
        # Do not stop a server with open inference connections.
        if self.name != "ollama":
            return False
        return any(c.laddr.port == self.port and c.status == psutil.CONN_ESTABLISHED
                   for c in psutil.Process(self.process.pid).net_connections("tcp"))

    def stop(self):
        with self.lock:
            if not self.running():
                if self.state == "external":
                    raise Busy()
                return
            if self.users or self.ollama_busy():
                raise Busy()
            self.terminate()

    @contextmanager
    def use(self):
        with self.lock:
            self.start()
            self.users += 1
        try:
            yield
        finally:
            with self.lock:
                self.users -= 1
                self.idle_since = time.monotonic()

    def tick(self):
        if not self.lock.acquire(blocking=False):
            return
        try:
            if self.state == "stopping":
                self.terminate()
            elif self.running() and self.ttl is not None and not self.users:
                if time.monotonic() - self.idle_since >= self.ttl:
                    self.stop()
        except (OSError, subprocess.SubprocessError, win32api.error):
            # Keep ownership and retry next tick without closing the editor.
            return
        finally:
            self.lock.release()

    def info(self):
        if not self.lock.acquire(blocking=False):
            return dict(state=self.state)
        try:
            if not self.running():
                if self.state == "external" and not self.healthy(self.port, "/api/tags"):
                    self.state = "off"
                return dict(state=self.state)
            process = psutil.Process(self.process.pid)
            busy = bool(self.users) or self.ollama_busy()
            rss = sum(p.memory_info().rss for p in [process, *process.children(recursive=True)])
            remaining = None if busy or self.ttl is None else max(
                0, math.ceil(self.ttl - (time.monotonic() - self.idle_since)))
            return dict(state="busy" if busy else "ready", memory=round(rss / 2**20), remaining=remaining)
        except psutil.Error:
            return dict(state=self.state)
        finally:
            self.lock.release()


def audio_limit(value):
    try:
        limit = int(value)
    except (TypeError, ValueError):
        limit = 0
    return limit if limit > 0 else 26214400


def audio_worker(name, port, env, healthy):
    key = "SPEACHES_STT_MODEL_TTL" if name == "whisper" else "AUDIO_EVENT_MODEL_IDLE_TTL_SECONDS"
    try:
        ttl = float(env.get(key, "60"))
    except (TypeError, ValueError):
        ttl = 60
    if not math.isfinite(ttl) or ttl < 0:
        ttl = 60
    env = {**env, key: str(ttl)}
    module = "desktop.audio" if name == "whisper" else "services.local_audio_events.app.main"
    args = [TOOLS / "audio/Scripts/python.exe", "-m", "uvicorn", module + ":app",
            "--host", "127.0.0.1", "--port", str(port)]
    return Worker(name, port, args, env, ROOT, healthy, ttl)


class Gateway(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def handle(self):
        # A tab switch or reload cancels the last status poll.
        try:
            super().handle()
        except (ConnectionError, TimeoutError):
            pass

    def send(self, code, data):
        body = json.dumps(data).encode()
        self.send_response(code)
        if self.headers.get("Origin") == EDITOR_ORIGIN:
            self.send_header("Access-Control-Allow-Origin", EDITOR_ORIGIN)
            self.send_header("Access-Control-Allow-Headers", "X-OpenShorts")
            self.send_header("Access-Control-Allow-Methods", "GET, POST")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def allowed(self):
        port = self.server.server_port
        if self.headers.get("Host") not in (f"127.0.0.1:{port}", f"localhost:{port}"):
            return False
        if self.path in AUDIO_ROUTES or self.path == "/health":
            return not self.headers.get("Origin")
        return (self.headers.get("Origin") == EDITOR_ORIGIN and
                (self.command == "OPTIONS" or self.headers.get("X-OpenShorts") == "desktop"))

    def do_OPTIONS(self):
        self.send(200 if self.allowed() else 403, {})

    def do_GET(self):
        if not self.allowed():
            return self.send(403, {})
        if self.path == "/health":
            return self.send(200, dict(ok=True, model="yamnet", provider="yamnet"))
        if self.path == "/services":
            data = {name: worker.info() for name, worker in self.server.workers.items()}
            data["required"] = self.server.required_status()
            return self.send(200, data)
        if self.path == "/window":
            return self.send(200, dict(attached=self.server.attached.is_set()))
        if self.path == "/studio":
            try:
                session = self.server.studio.connect()
            except (OSError, RuntimeError):
                return self.send(503, dict(error="Studio could not start. Run desktop setup and check Studio.log."))
            return self.send(200, session)
        self.send(404, {})

    def do_POST(self):
        if not self.allowed():
            return self.send(403, {})
        if self.path == "/studio/ai":
            length = self.headers.get("Content-Length", "")
            if not length.isascii() or not length.isdigit() or len(length) > 7 or int(length) > 2500000:
                return self.send(413, dict(error="This edit is too large. Try without frame samples."))
            self.connection.settimeout(180)
            try:
                plan = plan_edits(json.loads(self.rfile.read(int(length))))
                if not isinstance(plan, dict) or not isinstance(plan.get("operations"), list):
                    raise ValueError()
            except Exception:
                return self.send(422, dict(error="AI could not create an edit. Check your model in Settings or try a simpler request."))
            return self.send(200, plan)
        try:
            if self.path in AUDIO_ROUTES:
                return self.audio(self.server.workers[AUDIO_ROUTES[self.path]])
            parts = self.path.split("/")
            if len(parts) != 4 or parts[1] != "services" or parts[2] not in self.server.workers:
                return self.send(404, {})
            worker = self.server.workers[parts[2]]
            if parts[3] == "start":
                worker.start()
            elif parts[3] == "stop":
                worker.stop()
            else:
                return self.send(404, {})
            self.send(200, worker.info())
        except Busy:
            self.send(409, dict(error="Service is in use or managed outside OpenShorts."))
        except (OSError, RuntimeError, subprocess.SubprocessError, psutil.Error, win32api.error, http.client.HTTPException):
            self.send(503, dict(error="Service unavailable. Check the desktop logs."))

    def audio(self, worker):
        length = self.headers.get("Content-Length", "")
        if not length.isascii() or not length.isdigit() or len(length) > 10:
            return self.send(411, {})
        if int(length) > self.server.upload_limit + 65536:
            return self.send(413, {})
        self.connection.settimeout(120)
        body = self.rfile.read(int(length))
        if len(body) != int(length):
            return self.send(400, {})
        with worker.use():
            conn = http.client.HTTPConnection("127.0.0.1", worker.port, timeout=3600)
            try:
                conn.request("POST", self.path, body, {"Content-Type": self.headers.get("Content-Type", "")})
                response = conn.getresponse()
                data = response.read()
                try:
                    payload = json.loads(data)
                except ValueError:
                    payload = {"detail": "Audio processing failed"}
                self.send(response.status, payload)
            finally:
                conn.close()


def serve(port, workers, upload_limit, attached, required_status):
    server = ThreadingHTTPServer(("127.0.0.1", port), Gateway)
    server.workers = workers
    server.upload_limit = upload_limit
    server.attached = attached
    server.required_status = required_status
    server.studio = StudioHost()
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server
