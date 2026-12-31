"""Private Windows PostgreSQL cluster. Never open a Linux data directory."""

import os
from pathlib import Path
import secrets
import socket
import subprocess

import psycopg

INSTALL_ROOT = Path(
    os.environ.get("OPENSHORTS_INSTALL_DIR", r"D:\AppData\OpenShorts")
)
ROOT = Path(
    os.environ.get("OPENSHORTS_CHECKOUT", Path(__file__).resolve().parents[1])
).resolve()
_default_tools = INSTALL_ROOT / "tools"
TOOLS = Path(
    os.environ.get(
        "OPENSHORTS_TOOLS_DIR",
        _default_tools if _default_tools.is_dir() else ROOT / ".local-data" / "desktop",
    )
)
HOME = Path(os.environ.get("OPENSHORTS_HOME", INSTALL_ROOT / "data"))
PG = TOOLS / "node_modules/@embedded-postgres/windows-x64/native/bin"
PORT = 15432


def media_root():
    path = HOME / "media-root.txt"
    root = Path(path.read_text(encoding="utf-8-sig").strip()) if path.exists() else HOME
    if not root.is_absolute():
        raise ValueError("An absolute media root is required")
    return root


def check_port(port):
    with socket.socket() as sock:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        sock.bind(("127.0.0.1", port))


class Database:
    def __init__(self):
        self.dir = HOME / "postgres16"
        self.password = HOME / "database.key"
        self.started = False

    def command(self, tool, *args):
        with (HOME / "database.log").open("ab") as log:
            subprocess.run([PG / (tool + ".exe"), "-D", self.dir, *args],
                           check=True, stdout=log, stderr=log, stdin=subprocess.DEVNULL,
                           creationflags=subprocess.CREATE_NO_WINDOW, timeout=90)

    def start(self):
        check_port(PORT)
        HOME.mkdir(exist_ok=True, parents=True)
        if not self.dir.exists():
            if not self.password.exists():
                with self.password.open("x", encoding="ascii") as f:
                    f.write(secrets.token_hex(32))
            self.command("initdb", "--username=openshorts", "--locale=C", "-E", "UTF8",
                         "--auth=scram-sha-256", "--pwfile=" + str(self.password))
        password = self.password.read_text(encoding="ascii").strip()
        self.command("pg_ctl", "start", "-w", "-t", "60", "-l", HOME / "postgres.log",
                     "-o", f"-h 127.0.0.1 -p {PORT}")
        self.started = True
        url = f"postgresql://openshorts:{password}@127.0.0.1:{PORT}/"
        with psycopg.connect(url + "postgres", autocommit=True) as db:
            if not db.execute("SELECT 1 FROM pg_database WHERE datname='openshorts'").fetchone():
                db.execute("CREATE DATABASE openshorts")
        return url + "openshorts"

    def stop(self):
        if self.started:
            self.command("pg_ctl", "stop", "-m", "fast", "-w", "-t", "45")
            self.started = False
