export const CENSOR_CONFIDENCE_THRESHOLD = 0.9;
export const CENSOR_TEXT_MASK = "[censored]";
export const CENSOR_SOUND_OPTIONS = [
  {
    id: "bleep",
    label: "Classic bleep",
    description: "A quick electronic beep.",
    assetFile: "censor-bleep.wav",
    durationSeconds: 0.22,
    previewSrc: "/sounds/censor-bleep.wav",
  },
  {
    id: "boing",
    label: "Comic boing",
    description: "A playful springy boing.",
    assetFile: "censor-boing.wav",
    durationSeconds: 0.32,
    previewSrc: "/sounds/censor-boing.wav",
  },
  {
    id: "rizz",
    label: "Rizz sound",
    description: "A playful viral sound effect.",
    assetFile: "censor-rizz.wav",
    durationSeconds: 1.94,
    previewSrc: "/sounds/censor-rizz.wav",
  },
];

const validTimeRange = (startMs, endMs) =>
  Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs;

const isIndex = (value) => Number.isSafeInteger(value);

const CENSOR_SOUND_IDS = new Set(CENSOR_SOUND_OPTIONS.map(({ id }) => id));

export const normalizeSubtitleCensors = (censors = []) =>
  (Array.isArray(censors) ? censors : []).flatMap((censor, index) => {
    const startMs = Number(censor?.startMs);
    const endMs = Number(censor?.endMs);
    if (!validTimeRange(startMs, endMs)) return [];
    const rawConfidence = censor?.confidence;
    const confidence =
      typeof rawConfidence === "number" ? rawConfidence : Number.NaN;
    return [
      {
        id: String(censor?.id || "censor-" + index),
        ...(censor?.cueId != null ? { cueId: String(censor.cueId) } : {}),
        startMs: Math.max(0, startMs),
        endMs,
        category: String(censor?.category || "other_nsfw"),
        confidence:
          Number.isFinite(confidence) && confidence >= 0 && confidence <= 1
            ? confidence
            : 0,
        soundId: CENSOR_SOUND_IDS.has(censor?.soundId)
          ? censor.soundId
          : "bleep",
        ...(censor?.wholeCue === true ? { wholeCue: true } : {}),
        ...(Number.isFinite(Number(censor?.padMs))
          ? { padMs: Math.max(0, Number(censor.padMs)) }
          : {}),
      },
    ];
  });

const normalizeToken = (value) =>
  String(value || "")
    .normalize("NFKC")
    .replace(/[\p{P}\p{Z}\s]/gu, "")
    .toLocaleLowerCase();

const isEmojiSegment = (value) => /\p{Extended_Pictographic}/u.test(value);

const wordSegments = (text, language) => {
  const value = String(text || "");
  if (!value) return [];
  if (typeof Intl !== "undefined" && typeof Intl.Segmenter === "function") {
    try {
      const segmenter = new Intl.Segmenter(
        language && language !== "auto" ? language : undefined,
        { granularity: "word" },
      );
      return [...segmenter.segment(value)]
        .filter((item) => item.isWordLike || isEmojiSegment(item.segment))
        .map((item) => ({
          text: item.segment,
          start: item.index,
          end: item.index + item.segment.length,
        }));
    } catch {
      // Fall through to a Unicode-aware token pattern for invalid locale hints.
    }
  }
  const tokens = [];
  const pattern =
    /[\p{L}\p{M}\p{N}]+(?:['’][\p{L}\p{M}\p{N}]+)*|\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*/gu;
  for (const match of value.matchAll(pattern)) {
    const start = Number(match.index) || 0;
    tokens.push({ text: match[0], start, end: start + match[0].length });
  }
  return tokens;
};

const captionsAlignWithText = (captions, tokens) =>
  Array.isArray(captions) &&
  captions.length === tokens.length &&
  captions.every(
    (caption, index) =>
      normalizeToken(caption?.text) === normalizeToken(tokens[index]?.text),
  );

export const wordsForCue = (cue, language = "auto") => {
  const tokens = wordSegments(cue?.text, language);
  const captions = Array.isArray(cue?.captions) ? cue.captions : [];
  const alignedCaptions = captionsAlignWithText(captions, tokens);
  const cueStartMs = Number(cue?.startMs);
  const cueEndMs = Number(cue?.endMs);
  const hasTrustedTiming = ["transcription", "provided"].includes(
    cue?.captionTimingSource,
  );

  return tokens.map((token, index) => {
    const caption = alignedCaptions ? captions[index] : null;
    const startMs = Number(caption?.startMs);
    const endMs = Number(caption?.endMs);
    const isWithinCue =
      validTimeRange(cueStartMs, cueEndMs) &&
      startMs >= cueStartMs &&
      endMs <= cueEndMs;
    const hasWordTiming =
      Boolean(caption) &&
      hasTrustedTiming &&
      validTimeRange(startMs, endMs) &&
      isWithinCue;
    return {
      index,
      text: token.text,
      start: token.start,
      end: token.end,
      startMs: hasWordTiming ? startMs : null,
      endMs: hasWordTiming ? endMs : null,
      hasWordTiming,
    };
  });
};

export const buildCensorRequestCues = (cues = [], language = "auto") =>
  cues.flatMap((cue, index) => {
    const text = String(cue?.text || "").trim();
    const startMs = Number(cue?.startMs);
    const endMs = Number(cue?.endMs);
    if (!text || !validTimeRange(startMs, endMs)) return [];
    const words = wordsForCue(cue, language);
    if (!words.length) return [];
    return [
      {
        index,
        id: String(cue?.id || "subtitle-" + index),
        text,
        startMs,
        endMs,
        words: words.map((word) => ({
          index: word.index,
          text: word.text,
          ...(Number.isFinite(word.startMs) && Number.isFinite(word.endMs)
            ? { startMs: word.startMs, endMs: word.endMs }
            : {}),
        })),
      },
    ];
  });

export const normalizeCensorDetections = (
  cues = [],
  detections = [],
  language = "auto",
) => {
  if (!Array.isArray(detections)) return [];
  return detections.flatMap((detection) => {
    const cueIndex = detection?.cueIndex;
    const wordStartIndex = detection?.wordStartIndex;
    const wordEndIndex = detection?.wordEndIndex;
    const cue = cues[cueIndex];
    const words = wordsForCue(cue, language);
    if (
      !isIndex(cueIndex) ||
      !cue ||
      !isIndex(wordStartIndex) ||
      !isIndex(wordEndIndex) ||
      wordStartIndex < 0 ||
      wordEndIndex < wordStartIndex ||
      wordEndIndex >= words.length
    )
      return [];
    const matchedWords = words.slice(wordStartIndex, wordEndIndex + 1);
    const hasWordTiming =
      matchedWords.length > 0 &&
      matchedWords.every((word) => word.hasWordTiming);
    const rawConfidence = detection?.confidence;
    const confidence =
      typeof rawConfidence === "number" ? rawConfidence : Number.NaN;
    const startMs = hasWordTiming
      ? matchedWords[0].startMs
      : Number(cue.startMs);
    const endMs = hasWordTiming ? matchedWords.at(-1).endMs : Number(cue.endMs);
    return [
      {
        id:
          String(cue.id || cueIndex) +
          ":" +
          wordStartIndex +
          "-" +
          wordEndIndex,
        cueIndex,
        cueId: String(cue.id || "subtitle-" + cueIndex),
        wordStartIndex,
        wordEndIndex,
        text: matchedWords.map((word) => word.text).join(" "),
        cueText: String(cue.text || ""),
        category: String(detection?.category || "other_nsfw"),
        confidence:
          Number.isFinite(confidence) && confidence >= 0 && confidence <= 1
            ? confidence
            : 0,
        startMs,
        endMs,
        hasWordTiming,
      },
    ];
  });
};

const maskTokenRanges = (text, tokens, ranges) => {
  let result = String(text || "");
  const indexes = new Set(
    ranges.flatMap(({ wordStartIndex, wordEndIndex }) =>
      Array.from(
        { length: wordEndIndex - wordStartIndex + 1 },
        (_, offset) => wordStartIndex + offset,
      ),
    ),
  );
  [...indexes]
    .map((index) => tokens[index])
    .filter(Boolean)
    .sort((left, right) => right.start - left.start)
    .forEach((token) => {
      result =
        result.slice(0, token.start) +
        CENSOR_TEXT_MASK +
        result.slice(token.end);
    });
  return result;
};

const maskCaptionWord = (value) => {
  const text = String(value || "");
  const [token] = wordSegments(text);
  if (!token) return CENSOR_TEXT_MASK;
  return text.slice(0, token.start) + CENSOR_TEXT_MASK + text.slice(token.end);
};

export const maskWholeSubtitleCue = (cue) => ({
  ...cue,
  text: CENSOR_TEXT_MASK,
  ...(cue?.label != null ? { label: CENSOR_TEXT_MASK } : {}),
  ...(Array.isArray(cue?.captions)
    ? {
        captions: cue.captions.map((caption) => ({
          ...caption,
          text: CENSOR_TEXT_MASK,
        })),
      }
    : {}),
});

export const applyCensorCandidates = (
  cues = [],
  existingCensors = [],
  candidates = [],
  { soundId = "bleep", wholeCueIds = [], padMs = 60, language = "auto" } = {},
) => {
  const wholeCueSet = new Set(wholeCueIds);
  const byCue = new Map();
  candidates.forEach((candidate) => {
    const items = byCue.get(candidate.cueIndex) || [];
    items.push(candidate);
    byCue.set(candidate.cueIndex, items);
  });

  const subtitleCues = cues.map((cue, cueIndex) => {
    const matches = byCue.get(cueIndex) || [];
    if (!matches.length) return cue;
    const tokens = wordsForCue(cue, language);
    const wholeCue = matches.some((match) => wholeCueSet.has(match.id));
    if (wholeCue) return maskWholeSubtitleCue(cue);
    const text = wholeCue
      ? CENSOR_TEXT_MASK
      : maskTokenRanges(String(cue.text || ""), tokens, matches);
    const captions = Array.isArray(cue.captions)
      ? cue.captions.map((caption, index) => {
          if (wholeCue) return { ...caption, text: CENSOR_TEXT_MASK };
          const masked = matches.some(
            (match) =>
              index >= match.wordStartIndex && index <= match.wordEndIndex,
          );
          return masked
            ? { ...caption, text: maskCaptionWord(caption.text) }
            : caption;
        })
      : cue.captions;
    return {
      ...cue,
      text,
      ...(cue.label != null ? { label: text } : {}),
      ...(Array.isArray(captions) ? { captions } : {}),
    };
  });

  const addedCensors = candidates.flatMap((candidate) => {
    const cue = cues[candidate.cueIndex];
    if (!cue) return [];
    const wholeCue = wholeCueSet.has(candidate.id);
    const start = wholeCue ? Number(cue.startMs) : Number(candidate.startMs);
    const end = wholeCue ? Number(cue.endMs) : Number(candidate.endMs);
    if (!validTimeRange(start, end)) return [];
    return [
      {
        id: candidate.id,
        cueId: String(
          candidate.cueId || cue.id || "subtitle-" + candidate.cueIndex,
        ),
        startMs: Math.max(0, start - Math.max(0, Number(padMs) || 0)),
        endMs: end + Math.max(0, Number(padMs) || 0),
        category: candidate.category,
        confidence: candidate.confidence,
        soundId: CENSOR_SOUND_IDS.has(soundId) ? soundId : "bleep",
        wholeCue,
        padMs: Math.max(0, Number(padMs) || 0),
      },
    ];
  });

  const nextCensors = [...existingCensors];
  const existingIds = new Set(nextCensors.map((censor) => censor.id));
  addedCensors.forEach((censor) => {
    if (!existingIds.has(censor.id)) {
      existingIds.add(censor.id);
      nextCensors.push(censor);
    }
  });

  return { subtitleCues, subtitleCensors: nextCensors };
};
