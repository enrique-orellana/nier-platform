import { useCallback, useEffect, useMemo, useState } from "react";
import { Check, Loader2, Save, X } from "lucide-react";
import { getApiUrl } from "../../config";
import { useRenewableMediaUrl } from "../../lib/videoUrls";
import LocalEditorTab from "../local-editor/LocalEditorTab";
import {
  DEFAULT_SUBTITLE_STYLE,
  normalizeSubtitleStyle,
} from "../local-editor/localEditorStyles";
import { SUBTITLE_LANGUAGES } from "../subtitleLanguages";
import {
  applySourceEditorCues,
  transcriptToSourceEditorState,
} from "./sourceTranscriptEditorState";
import {
  cueHasWordTimedCaptions,
  normalizeSubtitleTimingMode,
  subtitleTimingModeUsesWordTimings,
  SUBTITLE_TIMING_MODES,
  syncSubtitleCue,
} from "../local-editor/localEditorRender";
import {
  readActiveSourceSubtitleTrackId,
  saveActiveSourceSubtitleTrackId,
} from "./sourceTranscriptTrackPreference";
import { Button } from "../ui";

const readClipSubtitleStyle = async (projectId, signal) => {
  const fallbackStyle = normalizeSubtitleStyle(DEFAULT_SUBTITLE_STYLE);

  try {
    const clipsResponse = await fetch(
      getApiUrl(`/api/projects/clips/${encodeURIComponent(projectId)}`),
      { signal },
    );
    if (!clipsResponse.ok) return fallbackStyle;

    const clipsPayload = await clipsResponse.json();
    const clips = Array.isArray(clipsPayload?.clips)
      ? clipsPayload.clips.slice(0, 4)
      : [];

    for (const [index, clip] of clips.entries()) {
      const clipIndex =
        clip?.index != null && Number.isInteger(Number(clip.index))
          ? Number(clip.index)
          : index;
      const manifestResponse = await fetch(
        getApiUrl(
          `/api/clip/${encodeURIComponent(projectId)}/${clipIndex}/manifest`,
        ),
        { signal },
      );
      if (!manifestResponse.ok) continue;

      const responsePayload = await manifestResponse.json();
      const manifest = responsePayload?.manifest || responsePayload;
      const tracks = Array.isArray(manifest?.subtitle_tracks)
        ? manifest.subtitle_tracks
        : [];
      const originalTrack =
        tracks.find((track) => track?.id === "original") ||
        tracks.find((track) => track?.origin !== "translation");
      const trackStyle = originalTrack?.style;
      const layerStyle = manifest?.layers?.subtitles?.style;
      const savedStyle = trackStyle || layerStyle;
      if (!savedStyle || typeof savedStyle !== "object") continue;

      const isBaseEditorStyle =
        Boolean(trackStyle) || manifest?.subtitle_tracks_edited === true;
      const fontSize = Number(savedStyle.fontSize);
      const borderWidth = Number(savedStyle.borderWidth);
      return normalizeSubtitleStyle({
        ...savedStyle,
        fontSize:
          Number.isFinite(fontSize) && fontSize > 0
            ? isBaseEditorStyle
              ? fontSize
              : fontSize / 2.2
            : fallbackStyle.fontSize,
        borderWidth:
          Number.isFinite(borderWidth) && borderWidth >= 0
            ? isBaseEditorStyle
              ? borderWidth
              : borderWidth / 1.5
            : fallbackStyle.borderWidth,
        position:
          savedStyle.position ||
          manifest?.layers?.subtitles?.position ||
          fallbackStyle.position,
        fontColor: savedStyle.fontColor || fallbackStyle.fontColor,
        bgColor:
          savedStyle.bgColor ||
          savedStyle.backgroundColor ||
          fallbackStyle.bgColor,
        bgOpacity:
          savedStyle.bgOpacity ??
          savedStyle.backgroundOpacity ??
          fallbackStyle.bgOpacity,
      });
    }
  } catch (readError) {
    if (readError?.name === "AbortError") throw readError;
  }

  return fallbackStyle;
};

const readError = async (response) => {
  const payload = await response.json().catch(() => null);
  return (
    payload?.detail || payload?.error || `Request failed (${response.status})`
  );
};

const sourceTrackFromEditorState = (trackId, state, existingTrack = {}) => {
  const language = String(state?.subtitleLanguage || "en").toLowerCase();
  const languageName = SUBTITLE_LANGUAGES[language] || language;
  const cues = (
    Array.isArray(state?.subtitleCues) ? state.subtitleCues : []
  ).map((cue) => ({
    ...(cue?.id ? { id: String(cue.id) } : {}),
    ...(cue?.sourceSegmentIndex != null &&
    Number.isInteger(Number(cue.sourceSegmentIndex))
      ? { sourceSegmentIndex: Number(cue.sourceSegmentIndex) }
      : {}),
    text: String(cue?.text || cue?.label || ""),
    startMs: Math.round(Number(cue?.startMs || 0)),
    endMs: Math.round(Number(cue?.endMs || cue?.startMs || 0)),
    ...(Array.isArray(cue?.captions) && cue.captions.length
      ? { captions: cue.captions }
      : {}),
    ...(cue?.captionTimingSource
      ? { captionTimingSource: cue.captionTimingSource }
      : {}),
  }));
  return {
    ...existingTrack,
    id: trackId,
    language,
    label:
      existingTrack.label ||
      (trackId === "original" ? "Original" : `${languageName} translation`),
    origin: trackId === "original" ? "original" : "translation",
    cues,
    style: state?.subtitleStyle || existingTrack.style || null,
    reactions: state?.subtitleReactions || existingTrack.reactions || [],
    reactionStyle:
      state?.subtitleReactionStyle || existingTrack.reactionStyle || null,
    use_word_level_subtitle_timing:
      normalizeSubtitleTimingMode(
        state?.subtitleTimingMode,
        state?.useWordLevelSubtitleTiming === true,
      ) === SUBTITLE_TIMING_MODES.SINGLE_WORD,
    subtitle_timing_mode: normalizeSubtitleTimingMode(
      state?.subtitleTimingMode,
      state?.useWordLevelSubtitleTiming === true,
    ),
  };
};

const upsertSourceTrack = (tracks, nextTrack) => {
  const next = [
    ...(Array.isArray(tracks) ? tracks : []).filter(
      (track) => track.id !== nextTrack.id,
    ),
    nextTrack,
  ];
  return next.sort((left, right) =>
    left.id === "original" ? -1 : right.id === "original" ? 1 : 0,
  );
};

const sourceEditorStateForTrack = (track, baseState) => {
  const fallbackTimingMode =
    track?.style?.animation === "karaoke" ||
    track?.style?.animation === "clean-karaoke" ||
    (Array.isArray(track?.cues) && track.cues.some(cueHasWordTimedCaptions))
      ? SUBTITLE_TIMING_MODES.TIMED_PHRASE
      : SUBTITLE_TIMING_MODES.PHRASE;
  const subtitleTimingMode = normalizeSubtitleTimingMode(
    track?.subtitle_timing_mode,
    track?.use_word_level_subtitle_timing === true,
    fallbackTimingMode,
  );
  const useSubtitleWordTimings =
    subtitleTimingModeUsesWordTimings(subtitleTimingMode);
  const useWordLevelSubtitleTiming =
    subtitleTimingMode === SUBTITLE_TIMING_MODES.SINGLE_WORD;
  const subtitleCues = (Array.isArray(track?.cues) ? track.cues : []).map(
    (cue, index) => {
      const text = String(cue?.text || cue?.label || "");
      const editorCue = {
        id: cue?.id || `${track?.id || "subtitle"}-${index}`,
        type: "subtitle",
        ...(cue?.sourceSegmentIndex != null &&
        Number.isInteger(Number(cue.sourceSegmentIndex))
          ? { sourceSegmentIndex: Number(cue.sourceSegmentIndex) }
          : {}),
        text,
        label: text,
        startMs: Number(cue?.startMs || 0),
        endMs: Number(cue?.endMs || cue?.startMs || 0),
        ...(Array.isArray(cue?.captions) ? { captions: cue.captions } : {}),
        ...(cue?.captionTimingSource
          ? { captionTimingSource: cue.captionTimingSource }
          : {}),
      };
      return useSubtitleWordTimings
        ? syncSubtitleCue(editorCue, editorCue, { useWordLevelTiming: true })
        : editorCue;
    },
  );
  return {
    ...baseState,
    subtitleLanguage: String(track?.language || "en").toLowerCase(),
    subtitleCues,
    subtitleStyle: {
      ...(track?.style || baseState.subtitleStyle || DEFAULT_SUBTITLE_STYLE),
      displayMode: useWordLevelSubtitleTiming ? "single-word" : "phrase",
    },
    subtitleReactions: track?.reactions || [],
    subtitleReactionStyle: track?.reactionStyle || null,
    useWordLevelSubtitleTiming,
    subtitleTimingMode,
  };
};

const restoreTrackWordCaptions = (cues, track, transcript) => {
  const savedCuesBySegment = new Map();
  const savedCuesByRange = new Map();
  for (const cue of Array.isArray(track?.cues) ? track.cues : []) {
    if (!Array.isArray(cue?.captions) || !cue.captions.length) continue;
    if (cue.sourceSegmentIndex != null)
      savedCuesBySegment.set(Number(cue.sourceSegmentIndex), cue);
    savedCuesByRange.set(`${cue.startMs}:${cue.endMs}`, cue);
  }
  const sourceSegments = Array.isArray(transcript?.segments)
    ? transcript.segments
    : [];

  return cues.map((cue) => {
    const savedCue =
      savedCuesBySegment.get(cue.sourceSegmentIndex) ||
      savedCuesByRange.get(`${cue.startMs}:${cue.endMs}`);
    const transcriptCaptions = (
      sourceSegments[cue.sourceSegmentIndex]?.words || []
    ).flatMap((word) => {
      const text = String(word?.word || word?.text || "").trim();
      const startMs = Math.max(
        cue.startMs,
        Math.round(Number(word?.start) * 1000),
      );
      const endMs = Math.min(cue.endMs, Math.round(Number(word?.end) * 1000));
      return text && Number.isFinite(startMs) && endMs > startMs
        ? [{ text, startMs, endMs }]
        : [];
    });
    const wordCount = String(cue.text || "")
      .trim()
      .split(/\s+/)
      .filter(Boolean).length;
    const hasWordLevelCaptions = (candidates) => {
      const candidateText = candidates
        .map((caption) => caption?.text || caption?.word || "")
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
      return (
        candidates.length === wordCount &&
        candidates.every(
          (caption) =>
            String(caption?.text || caption?.word || "")
              .trim()
              .split(/\s+/)
              .filter(Boolean).length === 1,
        ) &&
        candidateText ===
          String(cue.text || "")
            .replace(/\s+/g, " ")
            .trim()
      );
    };
    if (hasWordLevelCaptions(savedCue?.captions || []))
      return { ...cue, captions: savedCue.captions };
    if (hasWordLevelCaptions(transcriptCaptions))
      return { ...cue, captions: transcriptCaptions };
    const convertedCue = syncSubtitleCue(cue, cue, {
      useWordLevelTiming: true,
    });
    return convertedCue;
  });
};

export default function SourceTranscriptEditor({ projectId, onClose }) {
  const [source, setSource] = useState(null);
  const [editorState, setEditorState] = useState(null);
  const [subtitleTracks, setSubtitleTracks] = useState([]);
  const [baselineSubtitleTracks, setBaselineSubtitleTracks] = useState([]);
  const [activeTrackId, setActiveTrackId] = useState("original");
  const [editorStateRevision, setEditorStateRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const { url: videoUrl } = useRenewableMediaUrl(
    source?.source_video_url ? getApiUrl(source.source_video_url) : "",
  );

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    setSaved(false);

    fetch(
      getApiUrl(
        `/api/projects/${encodeURIComponent(projectId)}/source-transcript`,
      ),
      { signal: controller.signal },
    )
      .then(async (response) => {
        if (!response.ok) throw new Error(await readError(response));
        return response.json();
      })
      .then(async (payload) => {
        if (!payload?.transcript || !payload?.source_video_url) {
          throw new Error(
            "The complete source video or transcript is unavailable.",
          );
        }
        const [nextEditorState, subtitleStyle] = await Promise.all([
          Promise.resolve(transcriptToSourceEditorState(payload.transcript)),
          readClipSubtitleStyle(projectId, controller.signal),
        ]);
        const savedTracks = Array.isArray(payload.subtitle_tracks)
          ? payload.subtitle_tracks
          : [];
        const originalTrack =
          savedTracks.find((track) => track?.id === "original") || {};
        const fallbackTimingMode =
          originalTrack.style?.animation === "karaoke" ||
          originalTrack.style?.animation === "clean-karaoke" ||
          (Array.isArray(originalTrack.cues) &&
            originalTrack.cues.some(cueHasWordTimedCaptions))
            ? SUBTITLE_TIMING_MODES.TIMED_PHRASE
            : SUBTITLE_TIMING_MODES.PHRASE;
        const subtitleTimingMode = normalizeSubtitleTimingMode(
          originalTrack.subtitle_timing_mode,
          originalTrack.use_word_level_subtitle_timing ??
            payload.use_word_timings === true,
          fallbackTimingMode,
        );
        const useWordLevelSubtitleTiming =
          subtitleTimingMode === SUBTITLE_TIMING_MODES.SINGLE_WORD;
        if (subtitleTimingModeUsesWordTimings(subtitleTimingMode))
          nextEditorState.subtitleCues = restoreTrackWordCaptions(
            nextEditorState.subtitleCues,
            originalTrack,
            payload.transcript,
          );
        nextEditorState.useWordLevelSubtitleTiming = useWordLevelSubtitleTiming;
        nextEditorState.subtitleTimingMode = subtitleTimingMode;
        nextEditorState.subtitleStyle = {
          ...(originalTrack.style || subtitleStyle),
          displayMode: useWordLevelSubtitleTiming ? "single-word" : "phrase",
        };
        nextEditorState.subtitleReactions = originalTrack.reactions || [];
        nextEditorState.subtitleReactionStyle =
          originalTrack.reactionStyle || null;
        const nextSubtitleTracks = upsertSourceTrack(
          savedTracks.filter((track) => track?.id !== "original"),
          sourceTrackFromEditorState(
            "original",
            nextEditorState,
            originalTrack,
          ),
        );
        const nextActiveTrackId = readActiveSourceSubtitleTrackId(
          projectId,
          nextSubtitleTracks,
        );
        const nextActiveTrack = nextSubtitleTracks.find(
          (track) => track.id === nextActiveTrackId,
        );
        setSource(payload);
        setEditorState(
          nextActiveTrackId === "original"
            ? nextEditorState
            : sourceEditorStateForTrack(nextActiveTrack, nextEditorState),
        );
        setSubtitleTracks(nextSubtitleTracks);
        setBaselineSubtitleTracks(nextSubtitleTracks);
        setActiveTrackId(nextActiveTrackId);
        setEditorStateRevision((current) => current + 1);
      })
      .catch((fetchError) => {
        if (fetchError?.name !== "AbortError") {
          setError(
            fetchError.message || "Could not load the source transcript.",
          );
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [projectId]);

  const currentSubtitleTracks = useMemo(() => {
    if (!editorState) return subtitleTracks;
    return upsertSourceTrack(
      subtitleTracks,
      sourceTrackFromEditorState(
        activeTrackId,
        editorState,
        subtitleTracks.find((track) => track.id === activeTrackId),
      ),
    );
  }, [activeTrackId, editorState, subtitleTracks]);
  const isDirty = useMemo(
    () =>
      JSON.stringify(currentSubtitleTracks) !==
      JSON.stringify(baselineSubtitleTracks),
    [baselineSubtitleTracks, currentSubtitleTracks],
  );

  const saveTranscript = useCallback(async () => {
    if (!source?.transcript || !editorState || saving) return;
    setSaving(true);
    setError("");
    setSaved(false);
    let nextTracks = currentSubtitleTracks;
    const originalTrack = currentSubtitleTracks.find(
      (track) => track.id === "original",
    );
    const originalBaseline = baselineSubtitleTracks.find(
      (track) => track.id === "original",
    );
    const originalCuesChanged =
      JSON.stringify(originalTrack?.cues || []) !==
        JSON.stringify(originalBaseline?.cues || []) ||
      (originalTrack?.cues?.length &&
        originalTrack.language !== originalBaseline?.language);
    const transcript = originalCuesChanged
      ? applySourceEditorCues(
          source.transcript,
          sourceEditorStateForTrack(originalTrack, editorState).subtitleCues,
        )
      : null;
    if (transcript) {
      transcript.language =
        originalTrack?.language || source.transcript.language;
      transcript.text = transcript.segments
        .map((segment) => segment.text)
        .join(" ");
    }

    try {
      const response = await fetch(
        getApiUrl(
          `/api/projects/${encodeURIComponent(projectId)}/source-transcript`,
        ),
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            subtitle_tracks: nextTracks,
            ...(transcript
              ? {
                  transcript,
                  synchronize_word_timings: false,
                  use_word_timings: false,
                }
              : {}),
          }),
        },
      );
      if (!response.ok) throw new Error(await readError(response));
      const payload = await response.json();
      const savedTranscript = payload?.transcript || transcript;
      let nextEditorState = editorState;
      if (savedTranscript) {
        const savedTranscriptCues =
          transcriptToSourceEditorState(savedTranscript).subtitleCues;
        const useWordLevelSubtitleTiming =
          originalTrack?.use_word_level_subtitle_timing === true;
        const restoredCues = useWordLevelSubtitleTiming
          ? restoreTrackWordCaptions(
              savedTranscriptCues,
              originalTrack,
              savedTranscript,
            )
          : savedTranscriptCues;
        const savedState = sourceEditorStateForTrack(
          {
            ...originalTrack,
            cues: restoredCues,
          },
          editorState,
        );
        nextTracks = upsertSourceTrack(
          nextTracks,
          sourceTrackFromEditorState("original", savedState, originalTrack),
        );
        setSource((current) => ({
          ...current,
          transcript: savedTranscript,
          use_word_timings: false,
        }));
        if (activeTrackId === "original") nextEditorState = savedState;
      }
      setEditorState(nextEditorState);
      setSubtitleTracks(nextTracks);
      setBaselineSubtitleTracks(nextTracks);
      setSaved(true);
    } catch (saveError) {
      setError(saveError.message || "Could not save the transcript.");
    } finally {
      setSaving(false);
    }
  }, [
    activeTrackId,
    baselineSubtitleTracks,
    currentSubtitleTracks,
    editorState,
    projectId,
    saving,
    source,
  ]);

  const originalEditorState = () => {
    const originalTrack = currentSubtitleTracks.find(
      (track) => track.id === "original",
    );
    const fallbackTimingMode =
      originalTrack?.style?.animation === "karaoke" ||
      originalTrack?.style?.animation === "clean-karaoke" ||
      (Array.isArray(originalTrack?.cues) &&
        originalTrack.cues.some(cueHasWordTimedCaptions))
        ? SUBTITLE_TIMING_MODES.TIMED_PHRASE
        : SUBTITLE_TIMING_MODES.PHRASE;
    const useWordLevelSubtitleTiming =
      normalizeSubtitleTimingMode(
        originalTrack?.subtitle_timing_mode,
        originalTrack?.use_word_level_subtitle_timing === true,
        fallbackTimingMode,
      ) === SUBTITLE_TIMING_MODES.SINGLE_WORD;
    const subtitleTimingMode = normalizeSubtitleTimingMode(
      originalTrack?.subtitle_timing_mode,
      originalTrack?.use_word_level_subtitle_timing === true,
      fallbackTimingMode,
    );
    const transcriptState = transcriptToSourceEditorState(source?.transcript);
    return {
      ...editorState,
      ...transcriptState,
      subtitleStyle: {
        ...(originalTrack?.style ||
          editorState?.subtitleStyle ||
          DEFAULT_SUBTITLE_STYLE),
        displayMode: useWordLevelSubtitleTiming ? "single-word" : "phrase",
      },
      subtitleReactions: originalTrack?.reactions || [],
      subtitleReactionStyle: originalTrack?.reactionStyle || null,
      useWordLevelSubtitleTiming,
      subtitleTimingMode,
    };
  };

  const handleSubtitleTrackChange = (trackId) => {
    if (!trackId || trackId === activeTrackId) return;
    const currentTrack = currentSubtitleTracks.find(
      (track) => track.id === trackId,
    );
    if (!currentTrack) return;
    const baseState = originalEditorState();
    const nextState = sourceEditorStateForTrack(currentTrack, baseState);
    saveActiveSourceSubtitleTrackId(projectId, trackId);
    setSubtitleTracks(currentSubtitleTracks);
    setActiveTrackId(trackId);
    setEditorState(nextState);
    setEditorStateRevision((current) => current + 1);
  };

  const handleSubtitleTrackCreate = (track) => {
    if (!track?.id || !editorState) return;
    const nextTracks = upsertSourceTrack(currentSubtitleTracks, track);
    const nextState = sourceEditorStateForTrack(track, originalEditorState());
    saveActiveSourceSubtitleTrackId(projectId, track.id);
    setSubtitleTracks(nextTracks);
    setActiveTrackId(track.id);
    setEditorState(nextState);
    setEditorStateRevision((current) => current + 1);
  };

  useEffect(() => {
    if (!saved) return;
    if (isDirty) {
      setSaved(false);
      return;
    }
    const timer = window.setTimeout(() => setSaved(false), 3500);
    return () => window.clearTimeout(timer);
  }, [saved, isDirty]);

  const showSaved = saved && !saving && !isDirty;
  const saveAction = (
    <Button
      variant="ghost"
      size="sm"
      type="button"
      onClick={saveTranscript}
      title="Saving the original updates existing clip subtitles. Master translations fill missing tracks when a clip opens."
      disabled={!isDirty || saving}
      className={`!h-8 !min-h-8 !max-h-8 w-40 shrink-0 gap-1.5 rounded-md px-2 text-xs font-semibold leading-none disabled:cursor-not-allowed ${
        showSaved
          ? "bg-emerald-500/10 text-emerald-700 ring-1 ring-inset ring-emerald-500/25 disabled:opacity-100 dark:text-emerald-300"
          : "bg-emerald-500 text-white hover:bg-emerald-400 disabled:opacity-50"
      }`}
    >
      {saving ? (
        <Loader2 size={13} className="animate-spin" />
      ) : showSaved ? (
        <Check size={14} aria-hidden="true" />
      ) : (
        <Save size={13} />
      )}
      <span aria-live="polite">
        {saving
          ? "Saving..."
          : showSaved
            ? "Saved"
            : activeTrackId === "original"
              ? "Save subtitle tracks"
              : "Save master track"}
      </span>
    </Button>
  );

  return (
    <div className="fixed inset-0 z-[70] flex h-[100dvh] flex-col bg-[#0d0d0f] text-white">
      {error && (
        <div
          role="alert"
          className="absolute left-1/2 top-16 z-50 flex w-max max-w-[90vw] -translate-x-1/2 items-center gap-2 rounded-lg border border-red-500/30 bg-zinc-900 px-3 py-2 text-xs text-red-100 shadow-lg"
        >
          <span className="max-w-md break-words">{error}</span>
          {editorState && videoUrl && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-6"
              aria-label="Dismiss error"
              onClick={() => setError("")}
            >
              <X />
            </Button>
          )}
        </div>
      )}
      <div className="min-h-0 flex-1">
        {loading || !editorState || !videoUrl ? (
          <div className="relative flex h-full items-center justify-center gap-2 text-sm text-zinc-400">
            {!error && (
              <>
                <Loader2 size={18} className="animate-spin" />
                Loading the full video and transcript…
              </>
            )}
            <Button
              variant="ghost"
              type="button"
              onClick={onClose}
              aria-label="Close full source editor"
              className="absolute right-3 top-3"
            >
              <X size={16} /> Close
            </Button>
          </div>
        ) : (
          <LocalEditorTab
            initialVideoUrl={videoUrl}
            initialVideoName={`Full source · ${projectId}`}
            initialProjectId={projectId}
            initialClipIndex={null}
            initialPlaybackStartMs={0}
            initialPlaybackDurationMs={
              Number(source.source_duration_seconds) * 1000
            }
            initialEditorState={editorState}
            initialStateKey={`source:${activeTrackId}:${editorStateRevision}`}
            scaleSubtitlePreviewToOutput
            activeSubtitleTrackId={activeTrackId}
            subtitleTracks={currentSubtitleTracks}
            onSubtitleTrackChange={handleSubtitleTrackChange}
            onSubtitleTrackCreate={handleSubtitleTrackCreate}
            allowFullSourceTranscription
            onStateChange={setEditorState}
            onClose={onClose}
            headerActions={saveAction}
            persistHistory={false}
            allowLocalUpload={false}
            editorTitle="Full Video Transcript"
            hideExport
            initialFeature="subtitles"
            initialSubtitleView="table"
          />
        )}
      </div>
    </div>
  );
}
