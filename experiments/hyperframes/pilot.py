"""Windows-only export comparison. Run with the OpenShorts desktop Python."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time
from urllib.request import Request

from composition import HERE, PUBLIC, export_project, fixture

ROOT = HERE.parents[1]
sys.path.insert(0, str(ROOT / "desktop"))
from supervisor import HTTP, check_port, healthy, own_process_tree, renderer_env

BASE = ROOT / ".local-data/hyperframes"
CLI = HERE / "node_modules/hyperframes/bin/hyperframes.mjs"
BRAVE = Path(os.environ["ProgramFiles"]) / "BraveSoftware/Brave-Browser/Application/brave.exe"
PORT = 19311


def hyperframes_env():
    if not BRAVE.is_file():
        raise FileNotFoundError(BRAVE)
    return dict(os.environ, HYPERFRAMES_NO_TELEMETRY="1", DO_NOT_TRACK="1",
                HYPERFRAMES_SKIP_SKILLS="1", HYPERFRAMES_NO_UPDATE_CHECK="1",
                HYPERFRAMES_BROWSER_PATH=str(BRAVE), CHROME_PATH=str(BRAVE))


def prepare():
    BASE.mkdir(parents=True, exist_ok=True)
    work = Path(tempfile.mkdtemp(prefix="eclipse-", dir=BASE))
    print(work, flush=True)
    source = work / "output/probe/source.mp4"
    source.parent.mkdir(parents=True)
    # A moving occluder, visible frame counter and steady nonmusical test signal.
    shutil.copyfile(PUBLIC / "fonts/OpenShortsMono-Bold.ttf", work / "mono.ttf")
    light = ("st(0,hypot(X-270,Y-335));st(1,hypot(X-270-212*(T-2),Y-329));"
             "if(lt(ld(1),174),21,if(lt(ld(0),172),225-0.18*ld(0),"
             "23+110*exp((172-ld(0))/35)+if(lt(abs(ld(0)-218),0.6),64,0)))")
    filters = (f"nullsrc=s=540x960:r=30:d=4,format=yuv444p,geq=lum='{light}':"
               "cb='142-83*exp(-pow(hypot(X-270,Y-335)/205,4))':"
               "cr='129+50*exp(-pow(hypot(X-270,Y-335)/215,4))',"
               "scale=1080:1920:flags=bicubic,format=yuv420p,"
               "drawtext=fontfile=mono.ttf:fontsize=30:fontcolor=white:x=90:y=108:text='OPENSHORTS   /   ECLIPSE',"
               "drawtext=fontfile=mono.ttf:fontsize=30:fontcolor=white:x=w-tw-90:y=108:text='F  %{n}',"
               "drawbox=x=90:y=1710:w=900:h=3:color=white@0.25:t=fill,"
               "drawtext=fontfile=mono.ttf:fontsize=40:fontcolor=0xE2FF72:x=78+900*n/119:y=1693:text='+'")
    subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", filters,
                    "-f", "lavfi", "-i", "sine=frequency=330:sample_rate=48000:duration=4",
                    "-c:v", "libx264", "-crf", "13", "-preset", "veryfast", "-g", "30",
                    "-c:a", "aac", "-b:a", "192k", "-ac", "2", source], cwd=work, check=True)
    props = fixture()
    (work / "props.json").write_text(json.dumps(props, indent=2), encoding="utf-8")
    export_project(props, source, work / "studio")
    return work


def remotion(work, result):
    from measure import measure
    check_port(PORT)
    env = dict(os.environ, **renderer_env({}, work))
    env.update(PORT=str(PORT), OPENSHORTS_DESKTOP="1", RENDER_METRICS_URL="")
    url = f"http://127.0.0.1:{PORT}/render"
    body = dict(jobId="probe", clipIndex=0, props=json.loads((work / "props.json").read_text()))
    with (work / "remotion.log").open("wb") as log:
        start = time.perf_counter()
        proc = subprocess.Popen(["node", "dist/server.js"], cwd=ROOT / "render-service",
                                env=env, stdin=subprocess.PIPE, stdout=log, stderr=log)
        try:
            with measure(proc, start, result):
                while not healthy(PORT, "/health"):
                    if proc.poll() is not None or time.perf_counter() - start > 90:
                        raise RuntimeError("Renderer failed to start, see remotion.log")
                    time.sleep(.1)
                result["startup_seconds"] = round(time.perf_counter() - start, 3)
                request = Request(url, data=json.dumps(body).encode(),
                                  headers={"Content-Type": "application/json"})
                with HTTP.open(request, timeout=30) as reply:
                    rid = json.load(reply)["renderId"]
                while time.perf_counter() - start < 300:
                    with HTTP.open(f"{url}/{rid}", timeout=10) as reply:
                        job = json.load(reply)
                    if job["status"] in ("done", "completed"):
                        break
                    if job["status"] == "error":
                        raise RuntimeError(job)
                    time.sleep(.1)
                else:
                    raise TimeoutError("Remotion did not complete")
            shutil.copyfile(work / job["outputUrl"].lstrip("/"), work / "remotion.mp4")
        finally:
            proc.stdin.close()
            proc.wait(timeout=15)


def hyperframes(work, result):
    from measure import measure
    args = ["node", CLI, "render", "--fps", "30", "--workers", "2", "--gpu",
            "--video-bitrate", "40M", "--output", work / "hyperframes.mp4"]
    with (work / "hyperframes.log").open("wb") as log:
        start = time.perf_counter()
        proc = subprocess.Popen(args, cwd=work / "studio", env=hyperframes_env(),
                                stdout=log, stderr=log)
        with measure(proc, start, result):
            if proc.wait(timeout=300):
                raise RuntimeError("HyperFrames render failed, see hyperframes.log")


def main():
    from compare import compare
    job = own_process_tree()
    work = prepare()
    with (work / "check.json").open("wb") as out, (work / "check.log").open("wb") as err:
        subprocess.run(["node", CLI, "check", "--json"], cwd=work / "studio",
                       env=hyperframes_env(), stdout=out, stderr=err, timeout=180, check=True)
    check = json.loads((work / "check.json").read_bytes())
    if not check["ok"] or check["browserSkipped"]:
        raise RuntimeError("Studio validation failed, see check.json")
    timings = {}
    for render in (remotion, hyperframes):
        result = {}
        render(work, result)
        timings[render.__name__] = result
        (work / "timings.json").write_text(json.dumps(timings, indent=2), encoding="utf-8")
        print(render.__name__, result, flush=True)
    report = dict(timings=timings, comparison=compare(work))
    (work / "report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(work / "comparison.mp4", flush=True)
    job.Detach()


def preview():
    reports = BASE.glob("eclipse-*/report.json")
    latest = max(reports, key=lambda report: report.stat().st_mtime, default=None)
    if latest is None:
        raise SystemExit("Run the pilot first to generate a Studio project.")
    project = latest.parent / "studio"
    print(project, flush=True)
    subprocess.run(["node", CLI, "preview", "--foreground", "--open", "--browser-path", BRAVE],
                   env=hyperframes_env(), cwd=project, check=True)


if __name__ == "__main__":
    if sys.argv[1:] == ["preview"]:
        preview()
    elif len(sys.argv) == 1:
        main()
    else:
        raise SystemExit("Usage: pilot.py [preview]")
