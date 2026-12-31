# OpenShorts Desktop for Windows x64

The native Rust/GPUI launcher checks the local services, opens the editor in a Brave app window at http://localhost:18575 and exits. Use **Services** in the sidebar to manage optional models. PostgreSQL, the editor and API, and Remotion run for the whole session. Refreshing or minimizing the editor keeps them running. Closing that app window shuts down the services OpenShorts owns, even if other Brave windows are still open. Finish jobs and save edits first. Shutdown allows ten seconds each for the API and renderer to exit before ending their processes.

## Install or rebuild

Keep the checkout, its root `.env` and `.local-data` together. This is a checkout installation. The setup script installs the desktop shortcut and compiles the necessary binaries. It needs Git, the MSVC Rust toolchain, Visual Studio C++ Build Tools and Windows SDK, Go, Node.js with npm, Python, uv, FFmpeg and ffprobe, Brave, and Ollama. On a new machine configure Nextcloud or S3 in the root `.env` before starting. The desktop app uses the configured remote storage and external providers directly.

Close the app before running the build in PowerShell from the repository root.

```powershell
.\desktop\setup.ps1
.\.local-data\desktop\runtime\Scripts\python.exe desktop/check.py -v
```

The check starts and stops a real session, verifies the editor and project history, and checks for a port conflict. It requires the desktop services to be stopped. Then open the **OpenShorts** shortcut. The launcher starts without rebuilding. Run setup again after changes to compiled code. Python services use the checkout directly.

## Storage and services

- PostgreSQL 16 runs on loopback port 15432. The database, connection key and logs live under `%LOCALAPPDATA%\OpenShorts`. Keep this folder private. Initial setup creates an empty Windows cluster unless a desktop cluster already exists. Never point it at a Linux PostgreSQL data directory.
- `media-root.txt` in that folder can specify a separate absolute working directory. By default the working directory is the same folder. Projects use its `output` folder, model caches use `models`, and the saved Codex session is under `output\.openshorts`. Back up both locations with the app stopped. Keep the original data until the migration is verified.
- The Go API serves the bundled dashboard on 18575 and proxies render and media requests to Remotion on 13101. Rendering uses the system FFmpeg with hardware acceleration when available.
- Port 18100 routes local audio requests to separate CPU workers on 18101 (Whisper) and 18102 (YAMNet). Each starts on demand, downloads its model on first use if uncached and exits after its idle timeout. Set `SPEACHES_STT_MODEL_TTL` and `AUDIO_EVENT_MODEL_IDLE_TTL_SECONDS` in the root environment file to change these timers in seconds. Both default to 60. **Stop** frees an idle worker immediately. The next request starts it again. **Start** prepares the worker without loading model weights until a request arrives.
- Ollama uses port 11434. An existing server appears as **External** and is left running. Otherwise the launcher starts a local server with the configured model path and a default model keep-alive of 60 seconds. Individual inference requests can override it. The server stays available until you stop it or close the app. If you stop it, use **Start** before the next local AI request. Open connections can temporarily disable **Stop**. LM Studio and remote providers remain independently managed.
- Memory figures are the summed Windows working sets for each managed process and its children. Shared pages may count more than once. GPU memory is excluded. Worker logs are in `%LOCALAPPDATA%\OpenShorts`.
- If startup fails, check **Logs** and make sure no other application owns the listed ports. Avoid running two OpenShorts instances together. The desktop launcher does not start or stop Docker.
