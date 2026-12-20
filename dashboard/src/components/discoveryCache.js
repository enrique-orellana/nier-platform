// Keep private media in this page only. Never persist URLs, frames or listings.
export function memoryCache(limit, lifetime) {
  const entries = new Map();
  return {
    get(key) {
      const entry = entries.get(key);
      if (!entry) return;
      entries.delete(key);
      if (entry.expires <= Date.now()) return;
      entries.set(key, entry);
      return entry.value;
    },
    put(key, value) {
      entries.delete(key);
      entries.set(key, { value, expires: Date.now() + lifetime });
      if (entries.size > limit) entries.delete(entries.keys().next().value);
    },
    clear() {
      entries.clear();
    },
  };
}

const frames = memoryCache(120, 20 * 60_000);
const unavailable = memoryCache(120, 30_000);
const jobs = new Map();
let active = 0;

export function frameKey(src, item) {
  return JSON.stringify([src, item.etag, item.modified, item.size]);
}

function decodeFrame(src, finish) {
  const video = document.createElement("video");
  const timeout = setTimeout(() => stop(null), 20000);
  function stop(result) {
    clearTimeout(timeout);
    video.onloadeddata = video.onerror = null;
    video.removeAttribute("src");
    video.load();
    finish(result);
  }
  video.muted = true;
  video.playsInline = true;
  video.preload = "metadata";
  video.crossOrigin = "anonymous";
  video.onerror = () => stop(null);
  video.onloadeddata = () => {
    const seconds = video.duration;
    let image;
    try {
      const canvas = document.createElement("canvas");
      const scale = Math.min(
        1,
        480 / video.videoWidth,
        320 / video.videoHeight,
      );
      canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
      canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
      canvas
        .getContext("2d")
        .drawImage(video, 0, 0, canvas.width, canvas.height);
      image = canvas.toDataURL("image/jpeg", 0.79);
    } catch {
      // Some cross-origin videos allow playback but not canvas extraction.
    }
    stop({ image, seconds });
  };
  video.src = src + "#t=0.15";
}

function pump() {
  for (const [key, job] of jobs) {
    if (active >= 3) break;
    if (job.started) continue;
    job.started = true;
    active++;
    decodeFrame(job.src, (result) => {
      active--;
      jobs.delete(key);
      if (result?.image) frames.put(key, result);
      else unavailable.put(key, true);
      for (const notify of job.listeners) notify(result);
      pump();
    });
  }
}

export function requestFrame(key, src, notify) {
  const cached = frames.get(key);
  if (cached || unavailable.get(key)) {
    notify(cached || null);
    return () => {};
  }
  const job = jobs.get(key) || { src, listeners: new Set() };
  jobs.set(key, job);
  job.listeners.add(notify);
  pump();
  return () => {
    job.listeners.delete(notify);
    if (!job.started && !job.listeners.size) jobs.delete(key);
  };
}
