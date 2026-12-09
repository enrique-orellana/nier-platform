const normalizedSubtitleLanguage = (language) =>
  String(language || "")
    .trim()
    .toLowerCase()
    .split("-")[0];

const clipSubtitleTrackToRange = (track, startMs, endMs) => {
  const clipCue = (cue) => {
    const cueStartMs = Number(cue?.startMs);
    const cueEndMs = Number(cue?.endMs);
    if (
      !Number.isFinite(cueStartMs) ||
      !Number.isFinite(cueEndMs) ||
      cueEndMs <= cueStartMs ||
      cueEndMs <= startMs ||
      cueStartMs >= endMs
    )
      return null;
    const clippedStartMs = Math.max(cueStartMs, startMs);
    const clippedEndMs = Math.min(cueEndMs, endMs);
    const captions = Array.isArray(cue.captions)
      ? cue.captions.flatMap((caption) => {
          const captionStartMs = Number(caption?.startMs);
          const captionEndMs = Number(caption?.endMs);
          if (
            !Number.isFinite(captionStartMs) ||
            !Number.isFinite(captionEndMs) ||
            captionEndMs <= captionStartMs ||
            captionEndMs <= startMs ||
            captionStartMs >= endMs
          )
            return [];
          return [
            {
              ...caption,
              startMs: Math.round(Math.max(captionStartMs, startMs) - startMs),
              endMs: Math.round(Math.min(captionEndMs, endMs) - startMs),
            },
          ];
        })
      : null;
    return {
      ...cue,
      startMs: Math.round(clippedStartMs - startMs),
      endMs: Math.round(clippedEndMs - startMs),
      ...(captions ? { captions } : {}),
    };
  };
  const sourceCues = Array.isArray(track?.cues)
    ? track.cues
    : Array.isArray(track?.captions)
      ? track.captions
      : [];
  const cues = sourceCues.flatMap((cue) => {
    const clipped = clipCue(cue);
    return clipped ? [clipped] : [];
  });
  return cues.length ? { ...track, cues } : null;
};

export const manifestWithInheritedTranslationTracks = (
  manifest,
  sourceTracks,
  clip = {},
) => {
  if (
    !manifest ||
    manifest.subtitle_tracks_disabled === true ||
    !Array.isArray(sourceTracks)
  )
    return manifest;
  const trim = manifest.timeline?.trim || {};
  const startSeconds = Number.isFinite(Number(trim.start_sec))
    ? Number(trim.start_sec)
    : Number(clip.start);
  const endSeconds = Number.isFinite(Number(trim.end_sec))
    ? Number(trim.end_sec)
    : Number(clip.end);
  if (
    !Number.isFinite(startSeconds) ||
    !Number.isFinite(endSeconds) ||
    endSeconds <= startSeconds
  )
    return manifest;

  const legacySubtitles = manifest.layers?.subtitles;
  const existingTracks =
    Array.isArray(manifest.subtitle_tracks) && manifest.subtitle_tracks.length
      ? manifest.subtitle_tracks
      : legacySubtitles
        ? [
            {
              id: "original",
              language: legacySubtitles.language || "en",
              label: legacySubtitles.label || "Original",
              origin: "original",
              cues: Array.isArray(legacySubtitles.cues)
                ? legacySubtitles.cues
                : legacySubtitles.captions || [],
              style: legacySubtitles.style,
              reactions: legacySubtitles.reactions,
              reactionStyle: legacySubtitles.reactionStyle,
            },
          ]
        : [];
  const inheritedTracks = sourceTracks.flatMap((track) => {
    if (track?.origin !== "translation") return [];
    const language = normalizedSubtitleLanguage(track.language);
    const alreadyPresent = existingTracks.some(
      (existing) =>
        existing?.id === track.id ||
        (language &&
          normalizedSubtitleLanguage(existing?.language) === language),
    );
    if (alreadyPresent) return [];
    const clippedTrack = clipSubtitleTrackToRange(
      track,
      startSeconds * 1000,
      endSeconds * 1000,
    );
    return clippedTrack ? [clippedTrack] : [];
  });
  if (!inheritedTracks.length) return manifest;
  return {
    ...manifest,
    subtitle_tracks: [...existingTracks, ...inheritedTracks],
  };
};
