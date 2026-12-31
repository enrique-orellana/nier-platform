# OpenShorts Desktop for Windows x64

The native Rust/GPUI window controls a local session. The existing editor runs in a Brave app window at http://localhost:18575. Closing the editor leaves jobs running. **Open editor** brings up the editor again. **Stop all** or closing the control window stops the services owned by this session. Finish work and save edits first. Shutdown allows ten seconds each for the API and renderer to exit before ending their processes.

## Install or rebuild

Keep the checkout, its root `.env` and `.local-data` together. This is a checkout installation. The setup script installs the desktop shortcut and compiles the necessary binaries. It needs Git, the MSVC Rust toolchain, Visual Studio C++ Build Tools and Windows SDK, Go, Node.js with npm, Python, uv, FFmpeg and ffprobe, Brave, and Ollama. On a new machine configure Nextcloud or S3 in the root `.env` before starting. The desktop app uses the configured remote storage and external providers directly.

Close the control window before running the build in PowerShell from the repository root.

```powershell
.\desktop\setup.ps1
.\.local-data\desktop\runtime\Scripts\python.exe desktop/check.py -v
```

The check starts and stops a real session, verifies the editor and project history, and checks for a port conflict. It requires the desktop services to be stopped. Then open the **OpenShorts** shortcut. The launcher starts without rebuilding. Run setup again after changes to compiled code. Python services use the checkout directly.

## Storage and services

- PostgreSQL 16 runs on loopback port 15432. The database, connection key and logs live under `%LOCALAPPDATA%\OpenShorts`. Keep this folder private. Initial setup creates an empty Windows cluster unless a desktop cluster already exists. Never point it at a Linux PostgreSQL data directory.
- `media-root.txt` in that folder can specify a separate absolute working directory. By default the working directory is the same folder. Projects use its `output` folder, model caches use `models`, and the saved Codex session is under `output\.openshorts`. Back up both locations with the app stopped. Keep the original data until the migration is verified.
- The Go API serves the bundled dashboard on 18575 and proxies render and media requests to Remotion on 13101. Rendering uses the system FFmpeg with hardware acceleration when available.
- Port 18100 serves local faster-whisper transcription and YAMNet audio events on CPU. Models load on demand, download on first use if uncached, and unload after the configured idle timeout. Set `AI_TRANSCRIPTION_MODEL` and `DISCOVERY_WHISPER_MODEL` in the root environment file. Desktop mode maps the Compose audio URLs to this local server.
- Ollama uses port 11434. A running Ollama server appears as **External** and is left running. Otherwise the launcher starts its own server using the configured Windows model path. LM Studio and remote providers remain independently managed.
- If startup fails, check **Logs** and make sure no other application owns the listed ports. Avoid running two OpenShorts instances together. The desktop launcher does not start or stop Docker.
