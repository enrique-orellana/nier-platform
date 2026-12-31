"""Sample Windows process-tree working sets and GPU engine counters."""
from contextlib import contextmanager
import re
import threading
import time

import psutil
import win32pdh as pdh


@contextmanager
def measure(process, start, result):
    halt = threading.Event()
    root = psutil.Process(process.pid)
    encoders = set()
    peaks = {}
    memory = 0

    def sample():
        nonlocal memory
        query = pdh.OpenQuery()
        try:
            counter = pdh.AddEnglishCounter(query, r"\GPU Engine(*)\Utilization Percentage")
            pdh.CollectQueryData(query)
            while not halt.wait(0.2):
                children = [root, *root.children(recursive=True)]
                pids = {p.pid for p in children}
                rss = 0
                for p in children:
                    try:
                        rss += p.memory_info().rss
                        if p.name().lower() == "ffmpeg.exe":
                            encoders.update({"h264_amf", "libx264"} & set(p.cmdline()))
                    except psutil.Error:
                        continue
                memory = max(memory, rss)
                try:
                    pdh.CollectQueryData(query)
                    values = pdh.GetFormattedCounterArray(counter, pdh.PDH_FMT_DOUBLE)
                except pdh.error:
                    # The GPU instance list can change as a capture worker exits.
                    result["skipped_gpu_samples"] = result.get("skipped_gpu_samples", 0) + 1
                    continue
                for key, value in values.items():
                    match = re.match(r"pid_(\d+)_.*_engtype_(.+)", key)
                    if match and int(match[1]) in pids and value > 0:
                        peaks[match[2]] = max(peaks.get(match[2], 0), round(value, 2))
        except (psutil.NoSuchProcess, pdh.error) as error:
            result["sampling_note"] = str(error)
        finally:
            pdh.CloseQuery(query)

    sampler = threading.Thread(target=sample)
    sampler.start()
    try:
        yield
    finally:
        halt.set()
        result["seconds"] = round(time.perf_counter() - start, 3)
        sampler.join()
        result.update(peak_tree_mib=round(memory / 2**20), peak_gpu_engine_pct=peaks,
                      observed_ffmpeg_encoders=sorted(encoders))
