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
from unittest.mock import patch
from urllib.request import urlopen

import win32api
import win32con
import win32gui
from win32com.client import Dispatch

from supervisor import AUDIO, EDITOR, OLLAMA, RENDER, ROOT, healthy, ollama_env
from database import PORT, TOOLS, check_port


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
        self.assertEqual(Path(link.TargetPath), TOOLS / "OpenShorts.exe")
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
