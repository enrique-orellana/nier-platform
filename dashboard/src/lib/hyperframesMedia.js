const VIDEO_EXTENSIONS = new Set([".mp4", ".webm", ".mov", ".m4v"]);

function safeDecode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function lastPathPart(value) {
  return String(value || "")
    .split("/")
    .filter(Boolean)
    .at(-1);
}

function supportedFilename(value) {
  const cleaned = String(value || "")
    .replace(/[<>:"/\\|?*]/g, " ")
    .split("")
    .filter((character) => {
      const code = character.charCodeAt(0);
      return code >= 32 && code !== 127;
    })
    .join("")
    .trim();
  if (!cleaned) return "";
  const extension = cleaned.match(/\.[^.]+$/)?.[0]?.toLowerCase();
  return extension && VIDEO_EXTENSIONS.has(extension)
    ? cleaned
    : `${cleaned}.mp4`;
}

function existingVideoFilename(value) {
  if (!value) return "";
  const extension = String(value)
    .match(/\.[^.]+$/)?.[0]
    ?.toLowerCase();
  if (!extension || !VIDEO_EXTENSIONS.has(extension)) return "";
  const filename = supportedFilename(value);
  return filename;
}

function filenameFromSource(source, origin) {
  let url;
  try {
    url = new URL(source, origin);
  } catch {
    return "";
  }

  const downloadName = url.searchParams.get("download");
  if (downloadName) return safeDecode(lastPathPart(downloadName));

  const objectKey = url.searchParams.get("key");
  if (objectKey) return safeDecode(lastPathPart(objectKey));

  const pathname = lastPathPart(url.pathname);
  return safeDecode(pathname === "content" ? "" : pathname);
}

export function getHyperFramesImport(media, origin) {
  const source =
    media?.video_url ||
    media?.original_video_url ||
    media?.url ||
    media?.source_video_url;
  if (!source) return null;

  let importSource = source;
  if (media?.source_preview) {
    const start = Number(media.start);
    const end = Number(media.end);
    const index = Number(media.index);
    if (
      !media.job_id ||
      !Number.isInteger(index) ||
      index < 0 ||
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      end <= start
    )
      return null;
    importSource = `/api/projects/${encodeURIComponent(media.job_id)}/clips/${index}/clean.mp4`;
  }

  const fromSource = existingVideoFilename(
    filenameFromSource(importSource, origin),
  );
  const title = supportedFilename(media.title || "OpenShorts clip");
  return {
    source: importSource,
    filename: fromSource || title,
  };
}
