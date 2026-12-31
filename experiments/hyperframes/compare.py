"""Compare every rendered frame, subtitle highlight, and the synthetic audio probe."""
import json
import re
import subprocess

import numpy as np

CAPTION_CROP = "crop=1080:140:0:1110"


def probe(path):
    info = subprocess.check_output(["ffprobe", "-v", "error", "-show_entries",
                                    "stream=codec_name,width,height,nb_frames,duration,r_frame_rate,sample_rate",
                                    "-of", "json", path])
    return json.loads(info)["streams"]


def audio(path):
    raw = subprocess.check_output(["ffmpeg", "-v", "error", "-i", path, "-vn",
                                   "-ac", "1", "-ar", "48000", "-f", "f32le", "-"])
    samples = np.frombuffer(raw, dtype="<f4")
    # Use 10 ms RMS bins. The brief bleep is louder than the source.
    bins = samples[:len(samples)//480*480].reshape(-1, 480)
    rms = np.sqrt(np.mean(bins**2, axis=1))
    reference = np.median(rms[50:150])
    # Measure AAC padding/trimming separately so it can't hide the bleep timing.
    if len(rms) < 300 or reference < 0.001:
        raise ValueError(f"Short or silent audio in {path}")
    loud = np.flatnonzero(rms > reference * 1.6)
    resumed = np.flatnonzero(rms[230:] > reference * .5)
    quiet = np.max(rms[230:258])
    return dict(decoded_duration_ms=round(len(samples)/48, 2),
                bleep_ms=[int(loud[0])*10, int(loud[-1]+1)*10] if len(loud) else None,
                resume_ms=int(resumed[0]+230)*10 if len(resumed) else None,
                gap_peak_relative_db=round(float(20*np.log10(max(quiet/reference, 1e-6))), 1))


def highlights(path):
    raw = subprocess.check_output(["ffmpeg", "-v", "error", "-i", path, "-an",
                                   "-vf", CAPTION_CROP, "-pix_fmt", "rgb24",
                                   "-f", "rawvideo", "-"])
    pixels = np.frombuffer(raw, dtype=np.uint8).reshape((-1, 140, 1080, 3))
    mask = (pixels[..., 0] > 170) & (pixels[..., 1] > 200) & (pixels[..., 2] < 170)
    count = mask.sum(axis=(1, 2))
    center = (mask.sum(axis=1) @ np.arange(1080)) / np.maximum(1, count)
    return np.where(count > 100, center, -1000)


def compare(work):
    left, right = [work / f"{name}.mp4" for name in ("remotion", "hyperframes")]
    metrics = {p.stem: dict(streams=probe(p), audio=audio(p)) for p in (left, right)}
    changes = np.flatnonzero(np.abs(highlights(left) - highlights(right)) > 10)
    metrics["highlight_mismatch_frames"] = changes.tolist()
    for region, crop in [("frame", "null"), ("caption", CAPTION_CROP)]:
        stats = region + ".log"
        subprocess.run(["ffmpeg", "-v", "error", "-i", left, "-i", right,
                        "-lavfi", f"[0:v]{crop}[a];[1:v]{crop}[b];[a][b]ssim=stats_file={stats}",
                        "-an", "-f", "null", "-"], cwd=work, check=True)
        values = [float(v) for v in re.findall(r"All:([0-9.]+)", (work / stats).read_text())]
        if len(values) != 120:
            raise ValueError(f"Expected 120 frames, compared {len(values)}")
        metrics[region + "_ssim"] = dict(mean=round(sum(values)/len(values), 6),
                                         minimum=min(values), worst_frame=values.index(min(values)))
    labels = []
    for i, label in enumerate(["REMOTION", "HYPERFRAMES"]):
        labels.append(f"[{i}:v]scale=540:960,drawtext=fontfile=mono.ttf:fontsize=19:"
                      f"fontcolor=white:x=(w-tw)/2:y=906:text='{label}'[v{i}]")
    subprocess.run(["ffmpeg", "-v", "error", "-i", left, "-i", right, "-filter_complex",
                    ";".join(labels) + ";[v0][v1]hstack=inputs=2[v]", "-map", "[v]", "-map", "1:a",
                    "-c:v", "libx264", "-crf", "15", "-c:a", "copy", "-movflags", "+faststart",
                    "-y", work / "comparison.mp4"], cwd=work, check=True)
    return metrics
