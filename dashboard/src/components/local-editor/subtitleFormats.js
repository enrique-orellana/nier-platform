const TIMESTAMP_RE = /^(?:(\d+):)?(\d{2}):(\d{2})[,.](\d{3})$/;
const SRT_TIMELINE_ANCHOR = "\u200B";

const parseTimestamp = (value) => {
  const match = String(value).trim().match(TIMESTAMP_RE);
  if (!match) throw new Error(`Invalid subtitle timestamp: ${value}`);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  if (minutes > 59 || seconds > 59)
    throw new Error(`Invalid subtitle timestamp: ${value}`);
  return (
    ((Number(match[1] || 0) * 60 + minutes) * 60 + seconds) * 1000 +
    Number(match[4])
  );
};

const formatTimestamp = (value) => {
  const ms = Math.max(0, Math.round(Number(value) || 0));
  const hours = Math.floor(ms / 3600000);
  const minutes = Math.floor((ms % 3600000) / 60000);
  const seconds = Math.floor((ms % 60000) / 1000);
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")},${String(ms % 1000).padStart(3, "0")}`;
};

const finalize = (cues) => {
  const parsed = cues.filter(Boolean);
  if (!parsed.length) throw new Error("No subtitle cues found");
  const normalized = parsed.map((cue) =>
    cue.endMs === cue.startMs ? { ...cue, endMs: cue.startMs + 1 } : cue,
  );
  if (normalized.some((cue) => cue.endMs < cue.startMs)) {
    throw new Error("Subtitle cue end must be after start");
  }
  return normalized.map((cue, index) => ({
    ...cue,
    id: cue.id || `subtitle-${index + 1}`,
  }));
};

const parseCueBlock = (block, index, preserveId = false) => {
  const lines = block.split(/\r?\n/).map((line) => line.trimEnd());
  const timingIndex = lines.findIndex((line) => line.includes("-->"));
  if (timingIndex < 0) return null;
  const [start, rawEnd] = lines[timingIndex].split(/\s+-->\s+/);
  const end = rawEnd?.split(/\s+/)[0];
  const text = lines
    .slice(timingIndex + 1)
    .join("\n")
    .trim();
  if (!start || !end) throw new Error("Invalid subtitle cue");
  if (!text || text === SRT_TIMELINE_ANCHOR) return null;
  return {
    id: preserveId
      ? lines[timingIndex - 1]?.trim() || `subtitle-${index + 1}`
      : `subtitle-${index + 1}`,
    text,
    startMs: parseTimestamp(start),
    endMs: parseTimestamp(end),
  };
};

const splitBlocks = (source) =>
  String(source)
    .trim()
    .split(/\r?\n\s*\r?\n/);

export function parseSrt(source) {
  return finalize(
    splitBlocks(source).map((block, index) => parseCueBlock(block, index)),
  );
}

export function parseVtt(source) {
  const body = String(source)
    .replace(/^\uFEFF?WEBVTT[^\n]*(?:\r?\n|$)/i, "")
    .trim();
  return finalize(
    body
      ? splitBlocks(body).map((block, index) =>
          parseCueBlock(block, index, true),
        )
      : [],
  );
}

function parseAss(source) {
  const cues = [];
  let events = false;
  let fields = [];
  for (const raw of source.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith("[")) events = /^\[events\]$/i.test(line);
    if (!events) continue;
    if (/^format:/i.test(line)) {
      fields = line
        .slice(7)
        .toLowerCase()
        .split(",")
        .map((field) => field.trim());
      continue;
    }
    if (!/^dialogue:/i.test(line)) continue;
    if (
      fields.at(-1) !== "text" ||
      !fields.includes("start") ||
      !fields.includes("end")
    )
      throw new Error("Invalid ASS Events format");
    const parts = line.slice(9).split(",");
    const time = (name) =>
      parseTimestamp(
        (parts[fields.indexOf(name)] || "").trim().replace(/\.(\d{2})$/, "$&0"),
      );
    const body = parts.slice(fields.length - 1).join(",");
    if (/\{[^}]*\\p[1-9]/i.test(body)) continue;
    const text = body
      .replace(/\{[^}]*\}/g, "")
      .replace(/\\[Nn]/g, "\n")
      .replace(/\\h/g, " ")
      .trim();
    if (!text) continue;
    const startMs = time("start");
    const endMs = time("end");
    // A color change can be emitted as another dialogue event for the same phrase.
    const active = body
      .match(/\{\\1c&H[\da-f]+&\}([^{}]+)\{\\1c&/i)?.[1]
      ?.trim();
    const previous = cues.at(-1);
    const caption = active && { text: active, startMs, endMs };
    if (
      caption &&
      previous?.captions &&
      previous.text === text &&
      previous.endMs === startMs &&
      endMs > startMs
    ) {
      previous.endMs = endMs;
      previous.captions.push(caption);
    } else {
      cues.push({
        text,
        startMs,
        endMs,
        ...(caption ? { captions: [caption] } : {}),
      });
    }
  }
  return finalize(cues);
}

export function parseSubtitleFile(
  fileName,
  source,
  { playbackStartMs = 0, durationMs } = {},
) {
  const name = String(fileName).toLowerCase();
  let cues;
  if (name.endsWith(".srt")) cues = parseSrt(source);
  else if (name.endsWith(".vtt")) cues = parseVtt(source);
  else if (name.endsWith(".ass")) cues = parseAss(source);
  else throw new Error("Only .srt, .vtt and .ass subtitle files are supported");
  if (!(durationMs > 0)) return cues;
  const overlaps = (cue, offset) =>
    cue.endMs > offset && cue.startMs < offset + durationMs;
  // Prefer clip time for ambiguous files. Our own exports mark source time with an invisible cue.
  const sourceTimed =
    playbackStartMs > 0 &&
    cues.some((cue) => overlaps(cue, playbackStartMs)) &&
    (source.includes(SRT_TIMELINE_ANCHOR) ||
      !cues.some((cue) => overlaps(cue, 0)));
  const offset = sourceTimed ? playbackStartMs : 0;
  const trim = (items) =>
    items
      .filter((item) => overlaps(item, offset))
      .map((item) => ({
        ...item,
        startMs: Math.max(0, item.startMs - offset),
        endMs: Math.min(durationMs, item.endMs - offset),
        ...(item.captions ? { captions: trim(item.captions) } : {}),
      }));
  const result = trim(cues);
  if (!result.length)
    throw new Error(
      "No subtitles overlap this clip. Check the subtitle timestamps.",
    );
  return result.map((cue) => {
    if (cue.captions?.length)
      return { ...cue, captionTimingSource: "imported" };
    if (/\s/.test(cue.text)) return cue;
    const { text, startMs, endMs } = cue;
    return {
      ...cue,
      captionTimingSource: "imported",
      captions: [{ text, startMs, endMs }],
    };
  });
}

export function serializeSrt(cues, { includeTimelineAnchor = false } = {}) {
  const sortedCues = [...(cues || [])].sort(
    (a, b) => Number(a.startMs) - Number(b.startMs),
  );
  const firstCueStartMs = Number(sortedCues[0]?.startMs);
  const exportCues =
    includeTimelineAnchor && firstCueStartMs > 0
      ? [
          {
            text: SRT_TIMELINE_ANCHOR,
            startMs: 0,
            endMs: firstCueStartMs,
          },
          ...sortedCues,
        ]
      : sortedCues;

  return exportCues
    .map(
      (cue, index) =>
        `${index + 1}\n${formatTimestamp(cue.startMs)} --> ${formatTimestamp(cue.endMs)}\n${cue.text || ""}\n`,
    )
    .join("\n");
}
