"""Run on Windows after setup with the launcher closed. Does not submit jobs."""

import json
from pathlib import Path
import queue
import socket
import subprocess
import sys
import threading
import time
import unittest
from unittest.mock import Mock, patch
from urllib.error import HTTPError
from urllib.request import Request
from urllib.request import urlopen

import win32api
import win32con
import win32gui
from win32com.client import Dispatch

from supervisor import AUDIO, EDITOR, OLLAMA, RENDER, ROOT, healthy, ollama_env
from database import INSTALL_ROOT, PORT, TOOLS, check_port
from models import Busy, EDITOR_ORIGIN, Worker, audio_limit, audio_worker, serve


class LauncherIconTests(unittest.TestCase):
    def test_gpui_icon_loads_at_small_and_large_sizes(self):
        module = win32api.LoadLibraryEx(
            str(TOOLS / "OpenShorts.exe"), 0, win32con.LOAD_LIBRARY_AS_DATAFILE
        )
        self.addCleanup(win32api.FreeLibrary, module)
        # GPUI looks up resource 1. Do not allow the system icon as a fallback.
        for size in (16, 32, 48, 256):
            with self.subTest(size=size):
                icon = win32gui.LoadImage(module, 1, win32con.IMAGE_ICON, size, size, 0)
                self.assertTrue(icon)
                win32gui.DestroyIcon(icon)

    def test_shortcut_uses_installed_executable_icon(self):
        shell = Dispatch("WScript.Shell")
        shortcut = Path(shell.SpecialFolders("Desktop")) / "OpenShorts.lnk"
        self.assertTrue(shortcut.is_file())
        link = shell.CreateShortcut(str(shortcut))
        path, index = link.IconLocation.rsplit(",", 1)
        self.assertEqual(Path(link.TargetPath), INSTALL_ROOT / "OpenShorts.exe")
        self.assertEqual(Path(path.strip('"')), Path(link.TargetPath))
        self.assertEqual(int(index), 0)


class OllamaSettingsTests(unittest.TestCase):
    @patch("supervisor.ollama_models")
    def test_custom_model_folder_keeps_loopback_binding(self, fallback):
        config = {"OLLAMA_MODELS": "D:/My Models", "OLLAMA_HOST": "0.0.0.0:11434",
                  "NEXTCLOUD_APP_PASSWORD": "fake"}
        env = ollama_env(config)
        self.assertEqual(env["OLLAMA_MODELS"], "D:/My Models")
        self.assertEqual(env["OLLAMA_HOST"], "127.0.0.1:11434")
        self.assertNotIn("NEXTCLOUD_APP_PASSWORD", env)
        fallback.assert_not_called()

    @patch("supervisor.ollama_models", return_value="C:/Default")
    def test_missing_or_empty_folder_uses_windows_default(self, fallback):
        for config in ({}, {"OLLAMA_MODELS": ""}):
            self.assertEqual(ollama_env(config)["OLLAMA_MODELS"], "C:/Default")


class ModelTests(unittest.TestCase):
    def test_idle_shutdown_retries_after_wait_timeout(self):
        worker = Worker("yamnet", 18102, [], {}, ROOT, healthy, ttl=0)
        proc = worker.process = Mock()
        job = worker.job = Mock()
        proc.poll.return_value = None
        proc.wait.side_effect = [subprocess.TimeoutExpired("test", 5), 0]
        worker.tick()
        self.assertEqual(worker.state, "stopping")
        self.assertIs(worker.process, proc)
        with self.assertRaises(Busy):
            worker.start()
        worker.tick()
        self.assertIsNone(worker.process)
        self.assertEqual(worker.state, "off")
        job.Close.assert_called_once()

    def test_bad_optional_settings_have_safe_defaults(self):
        key = "AUDIO_EVENT_MODEL_IDLE_TTL_SECONDS"
        for value in ("", "bad", "nan", "-1", "inf"):
            with self.subTest(value=value):
                worker = audio_worker("yamnet", 18102, {key: value}, healthy)
                self.assertEqual(worker.ttl, 60)
                self.assertEqual(float(worker.env[key]), 60)
                self.assertEqual(audio_limit(value), 26214400)
        self.assertEqual(audio_limit("1024"), 1024)

    def test_idle_deadline_starts_after_last_request_and_busy_stop_is_rejected(self):
        worker = Worker("whisper", 18101, [], {}, ROOT, healthy, ttl=60)
        worker.process = Mock()
        worker.process.poll.return_value = None
        worker.job = Mock()
        with patch("models.time.monotonic", return_value=100) as now:
            with worker.use():
                with worker.use():
                    now.return_value = 200
                    worker.tick()
                    with self.assertRaises(Busy):
                        worker.stop()
                now.return_value = 300
                worker.tick()
                worker.process.kill.assert_not_called()
            now.return_value = 359
            worker.tick()
            worker.process.kill.assert_not_called()
            now.return_value = 360
            worker.tick()
            self.assertIsNone(worker.process)
            self.assertEqual(worker.state, "off")

    def test_external_ollama_is_never_owned(self):
        worker = Worker("ollama", OLLAMA, [], {}, ROOT, lambda *_: True)
        with patch("models.subprocess.Popen") as launch:
            worker.start()
            self.assertEqual(worker.info()["state"], "external")
            with self.assertRaises(Busy):
                worker.stop()
            launch.assert_not_called()

    def test_gateway_rejects_unknown_services_foreign_origins_and_oversized_audio(self):
        worker = Mock()
        server = serve(0, {"whisper": worker}, 128, threading.Event(), dict)
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        headers = {"Origin": EDITOR_ORIGIN, "X-OpenShorts": "desktop"}
        cases = [
            ("/studio/ai", {**headers, "Origin": "null"}, 403),
            ("/studio/ai", {"Origin": EDITOR_ORIGIN}, 403),
            ("/studio/ai", {**headers, "Content-Length": "2500001"}, 413),
            ("/studio/ai", {**headers, "Content-Length": "0"}, 422),
            ("/services/whisper/stop", {"Origin": EDITOR_ORIGIN}, 403),
            ("/services/whisper/stop", {**headers, "Origin": "https://example.invalid"}, 403),
            ("/services/whisper/stop", {**headers, "Host": "example.invalid"}, 403),
            ("/services/editor/stop", headers, 404),
            ("/services/whisper/restart", headers, 404),
            ("/v1/audio/transcriptions", {"Content-Length": "999999"}, 413),
        ]
        url = f"http://127.0.0.1:{server.server_port}"
        for path, request_headers, expected in cases:
            with self.subTest(path=path):
                req = Request(url + path, headers=request_headers, method="POST")
                with self.assertRaises(HTTPError) as error:
                    urlopen(req, timeout=3)
                self.assertEqual(error.exception.code, expected)
                error.exception.close()
        self.assertEqual(worker.mock_calls, [])
        worker.stop.side_effect = Busy()
        with self.assertRaises(HTTPError) as error:
            urlopen(Request(url + "/services/whisper/stop", headers=headers, method="POST"), timeout=3)
        self.assertEqual(error.exception.code, 409)
        error.exception.close()


class DesktopTests(unittest.TestCase):
    def launch(self):
        child = subprocess.Popen(
            [sys.executable, "-u", "desktop/supervisor.py"], cwd=ROOT, text=True,
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        )
        events = queue.Queue()

        def watch():
            for line in child.stdout:
                events.put(json.loads(line))
            events.put(["Session", "Exited"])

        threading.Thread(target=watch, daemon=True).start()

        def close():
            child.stdin.close()
            child.wait(timeout=90)
            child.stdout.close()
            child.stderr.close()

        self.addCleanup(close)
        return child, events

    def test_conflict_leaves_owner_running(self):
        with socket.socket() as other:
            other.bind(("127.0.0.1", EDITOR))
            other.listen()
            child, events = self.launch()
            self.assertEqual(events.get(timeout=15), ["Editor", "Port in use"])
            self.assertNotEqual(child.wait(timeout=15), 0)
            with socket.create_connection(other.getsockname(), timeout=1):
                pass
            check_port(PORT)

    def test_start_stop(self):
        external = healthy(OLLAMA, "/api/tags")
        child, events = self.launch()
        deadline = time.monotonic() + 210
        while True:
            name, state = events.get(timeout=max(1, deadline - time.monotonic()))
            if name == "Session":
                self.assertEqual(state, "Ready")
                break
            self.assertNotIn(state, ("Failed", "Port in use"), name)
        for path in ["/", "/ready", "/api/config", "/api/projects/history"]:
            with urlopen(f"http://localhost:{EDITOR}{path}", timeout=15) as result:
                self.assertEqual(result.status, 200)
                if path.endswith("history"):
                    self.assertIn("projects", json.load(result))
        child.stdin.close()
        self.assertEqual(child.wait(timeout=90), 0)
        for port in [PORT, EDITOR, RENDER, AUDIO, *([] if external else [OLLAMA])]:
            with socket.socket() as sock:
                sock.settimeout(1)
                self.assertNotEqual(sock.connect_ex(("127.0.0.1", port)), 0, port)
        self.assertEqual(healthy(OLLAMA, "/api/tags"), external)


if __name__ == "__main__":
    unittest.main()
