# OpenShorts HyperFrames pilot

This Windows experiment uses a synthetic four-second eclipse clip. The existing export service and the generated HyperFrames Studio project receive the same portrait source, caption blocks and bleep interval. It runs separately from the editor, without Docker, saved projects or the production render queue.

## Why we kept Remotion

On the original Windows machine, the four-second clip took 22.7 seconds in Remotion and 68.2 seconds in HyperFrames 0.10.84. HyperFrames spent 62.1 seconds capturing frames. Peak sampled memory was lower in HyperFrames (1,443 MiB versus 2,093 MiB). Both used AMD hardware encoding. These figures describe one run of this fixture.

The highlight check found no mismatches across 120 frames. Mean full-frame SSIM was 0.9936. HyperFrames started the bleep at 2.00 seconds and resumed the source at 2.60 seconds. Remotion did both about 40 ms later. Studio flagged the last word of each phrase near TikTok's right-side controls. Recheck capture time, audio sync and caption placement before reconsidering a switch.

## Run locally

Use an existing OpenShorts Windows desktop setup with the built render service, its Python environment (including NumPy, psutil and pywin32), Node 24, Brave and FFmpeg with drawtext, libx264 and AMF. Leave loopback port 19311 free. From the repository root in PowerShell, run

```powershell
npm ci --prefix experiments/hyperframes --ignore-scripts --no-audit --no-fund
$python = ".local-data/desktop/runtime/Scripts/python.exe"
& $python -m unittest discover -s experiments/hyperframes
& $python experiments/hyperframes/pilot.py
& $python experiments/hyperframes/pilot.py preview
```

The last command opens the most recent completed project in Brave. Stop Studio with Ctrl+C. Each run writes to a fresh ignored folder under `.local-data/hyperframes`. The two individual MP4s retain their own audio. The labeled side-by-side file `comparison.mp4` uses HyperFrames audio. Turn the volume down before playing the test tone.

## What this measures

- `props.json` is the input. `studio/index.html` and its local assets are editable independently. `check.json` contains the CLI validation results. The test deliberately preserves the same caption coordinates in both engines. Check platform safe-area warnings before using these positions for publication.
- `report.json` includes wall time from process launch through export, including Remotion service startup and HyperFrames CLI startup. It excludes generating the source, preparing the Studio assets, validation and comparison. Both paths request two workers and 40 Mbps hardware encoding. Existing caches and different startup costs affect these short runs.
- The monitor samples process-tree working sets and Windows GPU counters roughly every 200 ms. Summed working sets can double-count shared pages. GPU percentages are the largest individual process/engine samples. Neither measure is a whole-machine average. FFmpeg encoder names are sampled from running commands, including intermediate steps.
- FFmpeg computes SSIM on every frame and in a caption strip. The color check compares the horizontal center of lime pixels within 10 pixels. It can miss text errors. The test measures bleep and audio return using 10 ms RMS bins and checks the quiet part of the gap from 2.30 to 2.58 seconds. These probes are specific to this fixture.

## Scope

The adapter accepts a local full-frame 1080 × 1920 source at 30 fps, pre-grouped Clean Karaoke phrases in the bundled sans font and frame-aligned bleep gaps. It rejects unsupported top-level render props. It never fetches a supplied video URL. Use it with trusted local fixtures only. There is no conversion of version manifests, layouts, effects, hooks, mixed audio or multiple subtitle tracks. Studio edits stay in the generated project. The installed editor and export service still use Remotion.
