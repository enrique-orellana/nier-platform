import { getApiUrl } from "../../config";
import { renderInBrowser } from "../../lib/renderInBrowser";
import {
  getHookPositionCoordinates,
  normalizeHookBoxStyle,
} from "../../remotion/lib/hookVisual";
import { normalizeSubtitleStyle } from "./localEditorStyles";
import {
  normalizeSubtitleReactionStyle,
  normalizeSubtitleReactions,
} from "./subtitleReactions";
import { normalizeSubtitleCensors } from "./subtitleCensoring";

const wait = (milliseconds) =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

const generatedSourceClipPattern = /(?:^|\/)source_clip_[^/]+\.mp4(?:[?#]|$)/i;
const HOOK_POSITIONS = new Set(["top", "center", "bottom", "custom"]);

export const SUBTITLE_TIMING_MODES = Object.freeze({
  SINGLE_WORD: "single-word",
  TIMED_PHRASE: "timed-phrase",
  PHRASE: "phrase",
});

export const normalizeSubtitleTimingMode = (
  mode,
  legacySingleWord = false,
  fallback = SUBTITLE_TIMING_MODES.PHRASE,
) =>
  Object.values(SUBTITLE_TIMING_MODES).includes(mode)
    ? mode
    : legacySingleWord
      ? SUBTITLE_TIMING_MODES.SINGLE_WORD
      : fallback;

export const subtitleTimingModeUsesWordTimings = (mode) =>
  mode !== SUBTITLE_TIMING_MODES.PHRASE;

const isGeneratedSourceClipUrl = (url) => {
  if (!url) return false;
  try {
    return generatedSourceClipPattern.test(
      new URL(url, window.location.origin).pathname,
    );
  } catch {
    return generatedSourceClipPattern.test(String(url));
  }
};

export const resolveProjectExportStartSeconds = (
  sourceUrl,
  clipStartSeconds = 0,
  editorStartSeconds,
) => {
  if (isGeneratedSourceClipUrl(sourceUrl)) return 0;
  const preferredStart = Number(editorStartSeconds);
  const start = Number.isFinite(preferredStart)
    ? preferredStart
    : Number(clipStartSeconds);
  return Number.isFinite(start) && start > 0 ? start : 0;
};

const cueWords = (text) =>
  String(text || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);

const terminalPeriods = /\.+(?=["'’”»)\]]*\s*$)/;

const cleanSubtitleText = (text) =>
  String(text || "").replace(terminalPeriods, "");

export const cleanSubtitleCue = (cue) => ({
  ...cue,
  text: cleanSubtitleText(cue?.text),
  ...(Array.isArray(cue?.captions)
    ? {
        captions: cue.captions.map((caption) => ({
          ...caption,
          text: cleanSubtitleText(caption?.text),
        })),
      }
    : {}),
});

const cueText = (cue) => String(cue?.text || "").trim();
const captionText = (captions) =>
  captions
    .map((caption) => String(caption?.text || "").trim())
    .filter(Boolean)
    .join(" ")
    .trim();
const captionsAreWordTimed = (captions, text) =>
  Array.isArray(captions) &&
  captions.length === cueWords(text).length &&
  captions.every(
    (caption) =>
      cueWords(caption?.text).length === 1 &&
      Number.isFinite(Number(caption?.startMs)) &&
      Number.isFinite(Number(caption?.endMs)) &&
      Number(caption.endMs) > Number(caption.startMs),
  ) &&
  captionText(captions) === cueWords(text).join(" ");

export const cueHasWordTimedCaptions = (cue) =>
  captionsAreWordTimed(cue?.captions, cueText(cue));

export const normalizeCueCaptions = (cue) => {
  if (!Array.isArray(cue?.captions) || !cue.captions.length) return cue;

  const cueStart = Number(cue.startMs);
  const cueEnd = Number(cue.endMs);
  const captions = cue.captions.map((caption) => ({
    ...caption,
    startMs: Number(caption.startMs),
    endMs: Number(caption.endMs),
  }));
  if (
    !Number.isFinite(cueStart) ||
    !Number.isFinite(cueEnd) ||
    cueEnd <= cueStart ||
    captions.some(
      (caption) =>
        !Number.isFinite(caption.startMs) ||
        !Number.isFinite(caption.endMs) ||
        caption.endMs <= caption.startMs,
    )
  )
    return cue;

  const captionsStart = Math.min(...captions.map((caption) => caption.startMs));
  const captionsEnd = Math.max(...captions.map((caption) => caption.endMs));
  const captionsStayWithinCue = captions.every(
    (caption) => caption.startMs >= cueStart && caption.endMs <= cueEnd,
  );
  if (captionsStayWithinCue) return cue;

  const captionsDuration = Math.max(1, captionsEnd - captionsStart);
  const cueDuration = cueEnd - cueStart;
  return {
    ...cue,
    captionTimingSource: "estimated",
    captions: captions.map((caption) => {
      const startMs = Math.round(
        cueStart +
          ((caption.startMs - captionsStart) / captionsDuration) * cueDuration,
      );
      const endMs = Math.round(
        cueStart +
          ((caption.endMs - captionsStart) / captionsDuration) * cueDuration,
      );
      return {
        ...caption,
        startMs,
        endMs: Math.max(startMs + 1, endMs),
      };
    }),
  };
};

const sameCaptions = (left = [], right = []) =>
  left.length === right.length &&
  left.every((caption, index) => {
    const other = right[index];
    return (
      String(caption?.text || "") === String(other?.text || "") &&
      Number(caption?.startMs) === Number(other?.startMs) &&
      Number(caption?.endMs) === Number(other?.endMs)
    );
  });

const distributeCueWords = (text, startMs, endMs) => {
  const words = cueWords(text);
  if (!words.length) return [];
  const start = Number(startMs);
  const end = Number(endMs);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start)
    return [];
  const duration = end - start;
  if (duration < words.length)
    return [{ text: words.join(" "), startMs: start, endMs: end }];
  return words.map((word, index) => ({
    text: word,
    startMs: Math.round(start + (index * duration) / words.length),
    endMs: Math.max(
      Math.round(start + (index * duration) / words.length) + 1,
      Math.round(start + ((index + 1) * duration) / words.length),
    ),
  }));
};

export const syncSubtitleCue = (
  previousCue,
  nextCue,
  { useWordLevelTiming = false } = {},
) => {
  const normalizedPreviousCue = normalizeCueCaptions(previousCue);
  const nextText = cueText(nextCue);
  if (!useWordLevelTiming) {
    const cueWithoutWordTimings = { ...nextCue };
    delete cueWithoutWordTimings.captions;
    return cueWithoutWordTimings;
  }
  if (captionsAreWordTimed(nextCue.captions, nextText)) return nextCue;
  if (
    !Array.isArray(normalizedPreviousCue?.captions) ||
    !normalizedPreviousCue.captions.length
  ) {
    return nextText
      ? {
          ...nextCue,
          captions: distributeCueWords(
            nextText,
            nextCue.startMs,
            nextCue.endMs,
          ),
          captionTimingSource: "estimated",
        }
      : nextCue;
  }
  const previousText = captionText(normalizedPreviousCue.captions);
  if (
    Array.isArray(nextCue.captions) &&
    nextCue.captions.length &&
    !sameCaptions(normalizedPreviousCue.captions, nextCue.captions)
  ) {
    return captionsAreWordTimed(nextCue.captions, nextText)
      ? nextCue
      : {
          ...nextCue,
          captions: distributeCueWords(
            nextText,
            nextCue.startMs,
            nextCue.endMs,
          ),
          captionTimingSource: "estimated",
        };
  }
  const previousCaptionsAreWordTimed = captionsAreWordTimed(
    normalizedPreviousCue.captions,
    nextText,
  );
  if (previousText === nextText && !previousCaptionsAreWordTimed) {
    return {
      ...nextCue,
      captions: distributeCueWords(nextText, nextCue.startMs, nextCue.endMs),
      captionTimingSource: "estimated",
    };
  }
  if (previousText !== nextText) {
    return {
      ...nextCue,
      captions: distributeCueWords(nextText, nextCue.startMs, nextCue.endMs),
      captionTimingSource: "estimated",
    };
  }

  const previousStart = Number(normalizedPreviousCue.startMs) || 0;
  const previousDuration = Math.max(
    1,
    (Number(normalizedPreviousCue.endMs) || previousStart + 1) - previousStart,
  );
  const nextStart = Number(nextCue.startMs) || 0;
  const nextDuration = Math.max(
    1,
    (Number(nextCue.endMs) || nextStart + 1) - nextStart,
  );
  return {
    ...nextCue,
    captions: normalizedPreviousCue.captions.map((caption) => ({
      ...caption,
      startMs: Math.round(
        nextStart +
          (((Number(caption.startMs) || previousStart) - previousStart) /
            previousDuration) *
            nextDuration,
      ),
      endMs: Math.max(
        Math.round(
          nextStart +
            (((Number(caption.startMs) || previousStart) - previousStart) /
              previousDuration) *
              nextDuration,
        ) + 1,
        Math.round(
          nextStart +
            (((Number(caption.endMs) || previousStart + 1) - previousStart) /
              previousDuration) *
              nextDuration,
        ),
      ),
    })),
    ...(normalizedPreviousCue.captionTimingSource === "estimated" ||
    previousStart !== nextStart ||
    previousDuration !== nextDuration
      ? { captionTimingSource: "estimated" }
      : {}),
  };
};

export const regenerateWordTimedCues = (cues) =>
  (Array.isArray(cues) ? cues : []).map((cue) => {
    return syncSubtitleCue(cue, cue, {
      useWordLevelTiming: true,
    });
  });

export const cueCaptionsForRender = (cue) => {
  const normalizedCue = normalizeCueCaptions(cue);
  const text = cueText(normalizedCue);
  const captions = normalizedCue?.captions;
  const cueStart = Number(normalizedCue?.startMs);
  const cueEnd = Number(normalizedCue?.endMs);
  if (
    !Number.isFinite(cueStart) ||
    !Number.isFinite(cueEnd) ||
    cueEnd <= cueStart
  )
    return [];
  if (!Array.isArray(captions) || !captions.length) {
    return distributeCueWords(
      text,
      normalizedCue?.startMs,
      normalizedCue?.endMs,
    );
  }
  return captionsAreWordTimed(captions, text)
    ? captions.map((caption) => ({
        text: String(caption.text || ""),
        startMs: Number(caption.startMs),
        endMs: Number(caption.endMs),
      }))
    : distributeCueWords(text, normalizedCue.startMs, normalizedCue.endMs);
};

export const subtitleCuesForExport = (
  cues,
  { useWordLevelTiming = false, timeOffsetMs = 0 } = {},
) =>
  (Array.isArray(cues) ? cues : []).flatMap((cue) => {
    const expandedCues = useWordLevelTiming
      ? cueCaptionsForRender(cue).map((caption) => ({
          ...cue,
          text: caption.text,
          startMs: caption.startMs,
          endMs: caption.endMs,
        }))
      : [cue];
    return expandedCues.flatMap((item) => {
      const startMs = Number(item?.startMs);
      const endMs = Number(item?.endMs);
      if (
        !Number.isFinite(startMs) ||
        !Number.isFinite(endMs) ||
        endMs <= startMs
      )
        return [];
      return [
        {
          ...item,
          startMs: startMs + Number(timeOffsetMs || 0),
          endMs: endMs + Number(timeOffsetMs || 0),
        },
      ];
    });
  });

export const buildRemotionRenderProps = ({
  durationSeconds,
  fps = 30,
  videoStartSeconds = 0,
  width,
  height,
  videoFit = "cover",
  subtitleCues = [],
  useWordLevelSubtitleTiming = false,
  subtitleTimingMode = null,
  subtitleStyle = null,
  subtitleReactions = [],
  subtitleReactionStyle = null,
  subtitleCensors = [],
  hook = null,
  layout = null,
}) => {
  const fallbackTimingMode =
    subtitleStyle?.animation === "karaoke" ||
    subtitleStyle?.animation === "clean-karaoke" ||
    subtitleCues.some(cueHasWordTimedCaptions)
      ? SUBTITLE_TIMING_MODES.TIMED_PHRASE
      : SUBTITLE_TIMING_MODES.PHRASE;
  const timingMode = normalizeSubtitleTimingMode(
    subtitleTimingMode,
    useWordLevelSubtitleTiming,
    fallbackTimingMode,
  );
  const useWordTimings = subtitleTimingModeUsesWordTimings(timingMode);
  const normalizedHook = hook
    ? (() => {
        const hookWithoutCoordinates = { ...hook };
        delete hookWithoutCoordinates.positionX;
        delete hookWithoutCoordinates.positionY;
        const position = HOOK_POSITIONS.has(hook.position)
          ? hook.position
          : "top";
        const baseHook = {
          ...hookWithoutCoordinates,
          text: String(hook.text || ""),
          position,
          size: hook.size || "M",
          entranceAnimation: hook.entranceAnimation || "none",
          boxStyle: normalizeHookBoxStyle(hook.boxStyle),
          displayDurationSec: Math.max(
            0.001,
            (Number(hook.endMs) - Number(hook.startMs)) / 1000,
          ),
          startMs: Number(hook.startMs) || 0,
          endMs: Number(hook.endMs),
        };
        if (position !== "custom") return baseHook;
        const coordinates = getHookPositionCoordinates(
          { ...hook, position },
          width,
          height,
        );
        return {
          ...baseHook,
          positionX: coordinates.x,
          positionY: coordinates.y,
        };
      })()
    : null;
  const renderCensors = normalizeSubtitleCensors(subtitleCensors).map(
    ({ id, startMs, endMs, category, confidence, soundId }) => ({
      id,
      startMs,
      endMs,
      category,
      confidence,
      soundId,
    }),
  );

  return {
    durationInFrames: Math.max(
      1,
      Math.round(Number(durationSeconds || 0) * Number(fps || 30)),
    ),
    fps: Number(fps || 30),
    videoStartSeconds: Math.max(0, Number(videoStartSeconds) || 0),
    width: Number(width),
    height: Number(height),
    videoFit,
    subtitles:
      subtitleCues.length || renderCensors.length
        ? {
            captions: subtitleCues.flatMap((cue) => {
              if (useWordTimings) return cueCaptionsForRender(cue);
              const text = cueText(cue);
              const startMs = Number(cue?.startMs);
              const endMs = Number(cue?.endMs);
              return text && Number.isFinite(startMs) && endMs > startMs
                ? [{ text, startMs, endMs }]
                : [];
            }),
            position: subtitleStyle?.position || "bottom",
            style: normalizeSubtitleStyle({
              ...(subtitleStyle || {}),
              displayMode:
                timingMode === SUBTITLE_TIMING_MODES.SINGLE_WORD
                  ? "single-word"
                  : "phrase",
            }),
            reactions: normalizeSubtitleReactions(
              subtitleReactions,
              subtitleCues,
            ),
            reactionStyle: normalizeSubtitleReactionStyle(
              subtitleReactionStyle,
            ),
            censors: renderCensors,
          }
        : null,
    hook: normalizedHook,
    layout,
    effects: null,
  };
};

export async function renderLocalVideoOnBrowser({
  videoUrl,
  durationSeconds,
  fps = 30,
  videoStartSeconds = 0,
  width,
  height,
  videoFit = "cover",
  subtitleCues = [],
  useWordLevelSubtitleTiming = false,
  subtitleTimingMode = null,
  subtitleStyle = null,
  subtitleReactions = [],
  subtitleReactionStyle = null,
  subtitleCensors = [],
  hook = null,
  layout = null,
  onProgress = () => {},
  signal,
}) {
  const props = buildRemotionRenderProps({
    durationSeconds,
    fps,
    videoStartSeconds,
    width,
    height,
    videoFit,
    subtitleCues,
    useWordLevelSubtitleTiming,
    subtitleTimingMode,
    subtitleStyle,
    subtitleReactions,
    subtitleReactionStyle,
    subtitleCensors,
    hook,
    layout,
  });
  return renderInBrowser({
    videoUrl,
    videoStartSeconds,
    durationInSeconds: durationSeconds,
    fps,
    width,
    height,
    subtitles: props.subtitles,
    hook: props.hook,
    layout: props.layout,
    effects: props.effects,
    onProgress,
    signal,
  });
}

const responsePayload = async (response) => {
  const payload = await response.json().catch(() => ({}));
  if (!response.ok)
    throw new Error(
      payload.detail || payload.error || `Request failed (${response.status})`,
    );
  return payload;
};

export async function renderLocalVideoOnBackend({
  file,
  sourceUrl = "",
  jobId = "",
  clipIndex = 0,
  durationSeconds,
  fps = 30,
  videoStartSeconds = 0,
  width,
  height,
  videoFit = "cover",
  subtitleCues = [],
  useWordLevelSubtitleTiming = false,
  subtitleTimingMode = null,
  subtitleStyle = null,
  subtitleReactions = [],
  subtitleReactionStyle = null,
  subtitleCensors = [],
  hook = null,
  layout = null,
  onProgress = () => {},
  pollMs = 1200,
  fetchImpl = fetch,
  returnMetadata = false,
}) {
  if (!file && !sourceUrl) throw new Error("A local video is required.");
  const props = buildRemotionRenderProps({
    durationSeconds,
    fps,
    videoStartSeconds,
    width,
    height,
    videoFit,
    subtitleCues,
    useWordLevelSubtitleTiming,
    subtitleTimingMode,
    subtitleStyle,
    subtitleReactions,
    subtitleReactionStyle,
    subtitleCensors,
    hook,
    layout,
  });
  let requestUrl = getApiUrl("/api/local-editor/render");
  let requestOptions;
  if (file) {
    const formData = new FormData();
    formData.append("file", file, file.name);
    formData.append("props", JSON.stringify(props));
    requestOptions = { method: "POST", body: formData };
  } else {
    if (!jobId) throw new Error("A project video requires a project ID.");
    requestUrl = getApiUrl("/api/render");
    requestOptions = {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jobId,
        clipIndex,
        props: { ...props, videoUrl: sourceUrl },
      }),
    };
  }

  const started = await responsePayload(
    await fetchImpl(requestUrl, requestOptions),
  );
  if (!started.renderId || (!started.jobId && !jobId))
    throw new Error("Render service did not return a render ID.");
  const renderJobId = started.jobId || jobId;

  let status = null;
  do {
    if (pollMs > 0) await wait(pollMs);
    status = await responsePayload(
      await fetchImpl(getApiUrl(`/api/render/${started.renderId}`)),
    );
    const isComplete = ["done", "completed"].includes(status.status);
    const reportedProgress = Math.max(
      0,
      Math.min(1, Number(status.progress || 0) / 100),
    );
    onProgress(isComplete ? 1 : Math.min(reportedProgress, 0.99));
    if (status.status === "error" || status.status === "failed")
      throw new Error(status.error || "Native video render failed.");
    if (status.status === "done" || status.status === "completed") {
      const publishedOutputUrl = String(status.outputUrl || "");
      const filename = publishedOutputUrl
        .split(/[\\/]/)
        .filter(Boolean)
        .pop()
        ?.split("?")[0];
      if (!filename)
        throw new Error("Render completed without an output file.");
      const result = {
        outputUrl: /^https?:\/\//i.test(publishedOutputUrl)
          ? publishedOutputUrl
          : getApiUrl(publishedOutputUrl),
        jobId: renderJobId,
        filename,
      };
      return returnMetadata ? result : result.outputUrl;
    }
  } while (status.status !== "done" && status.status !== "completed");
}

export async function burnLocalEditorSubtitles({
  file,
  sourceUrl = "",
  jobId = "",
  clipIndex = 0,
  durationSeconds,
  fps = 30,
  videoStartSeconds = 0,
  width,
  height,
  videoFit = "cover",
  subtitleCues = [],
  useWordLevelSubtitleTiming = false,
  subtitleTimingMode = null,
  subtitleStyle = null,
  subtitleReactions = [],
  subtitleReactionStyle = null,
  subtitleCensors = [],
  hook = null,
  layout = null,
  onProgress = () => {},
  pollMs = 1200,
  fetchImpl = fetch,
}) {
  return renderLocalVideoOnBackend({
    file,
    sourceUrl,
    jobId,
    clipIndex,
    durationSeconds,
    fps,
    videoStartSeconds,
    width,
    height,
    videoFit,
    subtitleCues,
    useWordLevelSubtitleTiming,
    subtitleTimingMode,
    subtitleStyle,
    subtitleReactions,
    subtitleReactionStyle,
    subtitleCensors,
    hook,
    layout,
    onProgress,
    pollMs,
    fetchImpl,
  });
}
