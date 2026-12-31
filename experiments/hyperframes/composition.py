"""Translate the pilot subset of OpenShorts render props to a Studio project."""
from html import escape
from pathlib import Path
import re
import shutil
import subprocess
from string import Template

HERE = Path(__file__).resolve().parent
PUBLIC = HERE.parents[1] / "remotion/public"


def fixture():
    blocks = []
    for line, times in [
        ("Watch the light", [0, 430, 725, 1300]),
        ("slip into shadow", [1300, 1720, 2000, 2600]),
        ("and back again.", [2700, 3035, 3435, 4000]),
    ]:
        words = [dict(text=text, startMs=a, endMs=b)
                 for text, a, b in zip(line.split(), times, times[1:])]
        blocks.append(dict(text=line, startMs=times[0], endMs=times[-1], words=words))
    return dict(
        videoUrl="/videos/probe/source.mp4", fps=30, durationInFrames=120,
        width=1080, height=1920,
        subtitles=dict(
            blocks=blocks, position="custom",
            style=dict(fontFamily="Arial", fontSize=68, fontColor="#FFFFFF",
                       highlightColor="#E2FF72", animation="clean-karaoke",
                       displayMode="phrase", borderWidth=0, bgOpacity=0,
                       positionX=540, positionY=1180),
            censors=[dict(id="gap", startMs=2000, endMs=2600, soundId="bleep")],
        ),
    )


def require(ok, message):
    if not ok:
        raise ValueError(message)


def interval(item, previous, limit):
    a, b = item["startMs"], item["endMs"]
    require(type(a) is int and type(b) is int and previous <= a < b <= limit,
            "Expected ordered, non-overlapping millisecond intervals")
    return a, b


def composition(props):
    """The caller supplies the corresponding local source. Never fetch videoUrl."""
    require(set(props) <= {"videoUrl", "fps", "durationInFrames", "width", "height", "subtitles"},
            "Unsupported render props")
    require((props["width"], props["height"], props["fps"]) == (1080, 1920, 30),
            "Only full-frame portrait at 30 fps is supported")
    frames = props["durationInFrames"]
    require(type(frames) is int and frames > 0, "Invalid frame count")
    duration = frames / 30
    sub = props["subtitles"]
    require(set(sub) <= {"blocks", "position", "style", "censors"} and sub["blocks"]
            and sub["position"] == "custom", "Expected positioned caption blocks")
    style = sub["style"]
    fixed = dict(fontFamily="Arial", displayMode="phrase", animation="clean-karaoke",
                 bgOpacity=0, borderWidth=0)
    require({k: v for k, v in style.items() if k not in
             ("positionX", "positionY", "fontSize", "fontColor", "highlightColor")} == fixed,
            "Unsupported caption styling")
    for key, lower, upper in [("positionX", 0, 1080), ("positionY", 0, 1920), ("fontSize", 1, 200)]:
        require(type(style[key]) is int and lower <= style[key] <= upper, "Invalid " + key)
    for key in ["fontColor", "highlightColor"]:
        require(re.fullmatch(r"#[0-9a-fA-F]{6}", style[key]), "Invalid color")
    clips, changes = [], []
    previous = 0
    for i, block in enumerate(sub["blocks"]):
        start, previous = interval(block, previous, duration * 1000)
        # Remotion sequences round block boundaries. Words use [start, end).
        first = (start * 30 + 500) // 1000
        last = (previous * 30 + 500) // 1000
        require(last > first and block["words"], "Empty caption block")
        spans = []
        end = start
        for j, word in enumerate(block["words"]):
            begin, end = interval(word, end, previous)
            name = f"w-{i}-{j}"
            spans.append(f'<span id="{name}">{escape(word["text"])}</span>')
            for ms, color in [(begin, style["highlightColor"]), (end, style["fontColor"])]:
                changes.append(f'tl.set("#{name}", {{color:"{color}"}}, {ms / 1000});')
        clips.append(f'<div class="clip caption" data-track-kind="captions" id="phrase-{i}" data-start="{first/30}" '
                     f'data-duration="{(last-first)/30}" data-track-index="1">'
                     f'{"".join(spans)}</div>')

    def source_audio(start, stop):
        if stop > start:
            clips.append(f'<audio class="clip" id="source-{start}" src="assets/source.wav" '
                         f'data-start="{start/1000}" data-media-start="{start/1000}" '
                         f'data-duration="{(stop-start)/1000}" data-track-index="2"></audio>')

    previous = 0
    for i, censor in enumerate(sub.get("censors", [])):
        begin, end = interval(censor, previous, duration * 1000)
        require(censor["soundId"] == "bleep" and end - begin >= 220 and
                begin * 30 % 1000 == end * 30 % 1000 == 0, "Expected frame-aligned bleep")
        source_audio(previous, begin)
        clips.append(f'<audio class="clip" id="bleep-{i}" src="assets/bleep.wav" '
                     f'data-start="{begin/1000}" data-duration="0.22" data-track-index="3"></audio>')
        previous = end
    source_audio(previous, duration * 1000)
    return Template((HERE / "index.template.html").read_text(encoding="utf-8")).substitute(
        duration=duration, clips="\n".join(clips), changes="\n".join(changes), **style)


def export_project(props, source, project):
    html = composition(props)
    assets = project / "assets"
    assets.mkdir(parents=True)
    shutil.copyfile(source, assets / "source.mp4")
    shutil.copyfile(PUBLIC / "fonts/OpenShortsSans-Bold.ttf", assets / "bold.ttf")
    shutil.copyfile(PUBLIC / "sounds/censor-bleep.wav", assets / "bleep.wav")
    shutil.copyfile(HERE / "node_modules/gsap/dist/gsap.min.js", assets / "gsap.min.js")
    subprocess.run(["ffmpeg", "-v", "error", "-i", source, "-vn", "-ar", "48000",
                    "-c:a", "pcm_s16le", assets / "source.wav"], check=True)
    (project / "index.html").write_text(html, encoding="utf-8")
