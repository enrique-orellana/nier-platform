# OpenShorts Desktop for Windows x64

The native Rust/GPUI launcher checks the local services, opens OpenShorts in a Brave app window at http://localhost:18575 and exits. Use **Services** in the sidebar to manage optional models. PostgreSQL, the editor and API, and Remotion run for the whole session. Refreshing or minimizing the editor keeps them running. Closing that app window shuts down the services OpenShorts owns, even if other Brave windows are still open. Finish jobs and save edits first. Shutdown allows ten seconds each for the API and renderer to exit before ending their processes.

## Install or rebuild

Keep the checkout and its root `.env` together. The setup script builds from the checkout, installs the launcher and runtime under `D:\AppData\OpenShorts`, and updates the desktop shortcut to that installed launcher. The first setup copies existing `%LOCALAPPDATA%\OpenShorts` data into `D:\AppData\OpenShorts\data` and leaves the source intact. Runtime code still comes from the checkout, so keep the checkout available. To choose another install directory, pass `-InstallDirectory`. Setup needs Git, the MSVC Rust toolchain, Visual Studio C++ Build Tools and Windows SDK, Go, Bun 1.5.x on PATH (tested with 1.5.0), Python, uv, FFmpeg and ffprobe, Brave, and Ollama. On a new machine configure Nextcloud or S3 in the root `.env` before starting. The desktop app uses the configured remote storage and external providers directly.

Close the app before running the build in PowerShell from the repository root.

```powershell
.\desktop\setup.ps1
.\.local-data\desktop\runtime\Scripts\python.exe desktop/check.py -v
```

The check starts and stops a real session, verifies the editor and project history, and checks for a port conflict. It requires the desktop services to be stopped. Then open the **OpenShorts** shortcut. The launcher starts without rebuilding. Run setup again after changes to compiled code. Python services use the checkout directly.

## HyperFrames Studio

Open **HyperFrames** in the sidebar to import a video, start a composition, or reopen a saved HyperFrames project. **Edit in HyperFrames** on a generated clip copies that clip into a new native project; unrendered clips import their selected range. **Open source in HyperFrames** imports the project’s full source video. The old Local Editor and its version UI are not used in the desktop app. HyperFrames owns the editing timeline, project history, subtitle layers, registry catalog, and export controls. Its built-in agent action prepares a prompt for an external AI agent and does not call the provider configured in OpenShorts.

Use HyperFrames' **Export** and **Renders** for these projects. Studio projects, imported video copies and renders live in `D:\AppData\OpenShorts\data\HyperFrames`. This install's `media-root.txt` points to `D:\OpenShorts-Desktop`, which remains separate from the installed app and its database data and stores OpenShorts source media and model caches. Back up both locations with the app closed. Studio starts on demand on a private loopback port and exits after roughly 90 seconds away from the tab, once active exports finish. Keep the desktop app open until export completes. OpenShorts clip generation still uses Remotion for its own render jobs.

## Storage and services

- PostgreSQL 16 runs on loopback port 15432. The database, connection key and logs live under `D:\AppData\OpenShorts\data`. Keep this folder private. Initial setup creates an empty Windows cluster unless a desktop cluster already exists. Never point it at a Linux PostgreSQL data directory.
- `media-root.txt` in the data folder can specify a separate absolute working directory. The current media root is `D:\OpenShorts-Desktop`. OpenShorts projects use its `output` folder, model caches use `models`, and the saved Codex session is under `output\.openshorts`. HyperFrames Studio projects are in `D:\AppData\OpenShorts\data\HyperFrames`. Back up both locations with the app stopped. Keep the original data until the migration is verified.
- The Go API serves the bundled dashboard on 18575 and proxies render and media requests to Remotion on 13101. Rendering uses the system FFmpeg with hardware acceleration when available.
- Port 18100 routes local audio requests to separate CPU workers on 18101 (Whisper) and 18102 (YAMNet). Each starts on demand, downloads its model on first use if uncached and exits after its idle timeout. Set `SPEACHES_STT_MODEL_TTL` and `AUDIO_EVENT_MODEL_IDLE_TTL_SECONDS` in the root environment file to change these timers in seconds. Both default to 60. **Stop** frees an idle worker immediately. The next request starts it again. **Start** prepares the worker without loading model weights until a request arrives.
- Ollama uses port 11434. An existing server appears as **External** and is left running. Otherwise the launcher starts a local server with the configured model path and a default model keep-alive of 60 seconds. Individual inference requests can override it. The server stays available until you stop it or close the app. If you stop it, use **Start** before the next local AI request. Open connections can temporarily disable **Stop**. LM Studio and remote providers remain independently managed.
- Memory figures are the summed Windows working sets for each managed process and its children. Shared pages may count more than once. GPU memory is excluded. Worker logs are in `D:\AppData\OpenShorts\data`.
- If startup fails, check **Logs** and make sure no other application owns the listed ports. Avoid running two OpenShorts instances together. The desktop launcher does not start or stop Docker.
