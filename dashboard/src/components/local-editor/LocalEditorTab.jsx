import { HookText } from "../../remotion/compositions/HookText";
import { desktop } from "../../desktop";
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ChevronDown,
  Bookmark,
  Blend,
  Crop,
  Download,
  PanelLeftClose,
  PanelRightClose,
  FileScan,
  FastForward,
  FileText,
  Film,
  FolderOpen,
  Languages,
  Loader2,
  Maximize2,
  Magnet,
  Minimize2,
  MousePointer2,
  Pause,
  Play,
  Plus,
  Redo2,
  Repeat,
  Rewind,
  RotateCcw,
  Save,
  Scissors,
  ShieldCheck,
  SkipBack,
  SkipForward,
  Split,
  Square,
  Trash2,
  Undo2,
  Upload,
  Volume2,
  VolumeX,
  ZoomIn,
  ZoomOut,
  X,
} from "lucide-react";
import LocalEditorTimeline from "./LocalEditorTimeline";
import TranslationModelPicker from "./TranslationModelPicker";
import { useTranslationModel } from "./useTranslationModel";
import SoundEventPreviewOverlay from "./SoundEventPreviewOverlay";
import { activeSoundEventAt, normalizeSoundEvents } from "./soundEventTimeline";
import ClipMetadataPanel from "./ClipMetadataPanel";
import SubtitleCueTable from "./SubtitleCueTable";
import SubtitleCueModal from "./SubtitleCueModal";
import CensorSoundCatalog from "./CensorSoundCatalog";
import LocalEditorFeaturePanel from "./LocalEditorFeaturePanel";
import LocalEditorFeatureRail from "./LocalEditorFeatureRail";
import { LOCAL_EDITOR_FEATURES } from "./localEditorFeatures";
import RemotionPreview from "../RemotionPreview";
import {
  getSubtitleWordsForDisplay,
  groupCaptionsIntoBlocks,
} from "../../remotion/lib/captions";
import { parseSubtitleFile, serializeSrt } from "./subtitleFormats";
import { activeCueAt, formatClock } from "./localEditorExport";
import {
  burnLocalEditorSubtitles,
  cueHasWordTimedCaptions,
  cueCaptionsForRender,
  cleanSubtitleCue,
  renderLocalVideoOnBackend,
  regenerateWordTimedCues,
  resolveProjectExportStartSeconds,
  subtitleCuesForExport,
  syncSubtitleCue,
  normalizeSubtitleTimingMode,
  subtitleTimingModeUsesWordTimings,
  SUBTITLE_TIMING_MODES,
} from "./localEditorRender";
import { detectEmbeddedSideBars } from "./localEditorVideo";
import {
  formatAspectRatio,
  LOCAL_EDITOR_ASPECT_RATIOS,
  normalizeAspectRatio,
  resolveAspectRatioDimensions,
  scaleCanvasCoordinate,
} from "./localEditorAspectRatio";
import {
  clipTimeToSourceTime,
  sourceTimeToClipTime,
} from "./localEditorPlayback";
import { getApiUrl } from "../../config";
import {
  createSubtitleCue,
  splitCue,
  trimCueLeft,
  trimCueRight,
} from "../../editor/timelineModel";
import {
  createLayoutSegments,
  clearLayoutSegmentFraming,
  normalizeLayoutSegments,
  splitLayoutSegment,
  updateLayoutSegment,
} from "../../editor/layoutTimelineModel";
import { normalizeFaceTrackingCache } from "../../editor/faceTracking";
import {
  getHookAnimationStyle,
  getHookBoxStyle,
  getHookCardBorderRadius,
  getHookCardOverlap,
  getHookCardStackStyle,
  getHookPositionCoordinates,
  getHookPositionStyle,
  getHookTextLines,
  normalizeHookBoxStyle,
} from "../../remotion/lib/hookVisual";
import LocalEditorProjects from "./LocalEditorProjects";
import {
  getLocalAiHeaders,
  getLocalTranscriptionLanguage,
  setLocalTranscriptionLanguage,
} from "./localEditorAi";
import {
  createEmptyEditorHistory,
  createStoredProject,
  deleteStoredProject,
  EDITOR_HISTORY_LIMIT,
  EDITOR_HISTORY_STORAGE_KEY,
  getActiveProjectId,
  listStoredProjects,
  loadStoredProject,
  migrateLegacyProject,
  readEditorHistory,
  renameStoredProject,
  saveEditorHistory,
  saveStoredProject,
  setActiveProjectId,
} from "./localEditorPersistence";
import {
  EDITOR_PLAYBACK_RATES,
  normalizeEditorPreferences,
  readEditorLayout,
  readEditorPreferences,
  saveEditorLayout,
  saveEditorPreferences,
  updateEditorPreferencesFromState,
} from "./localEditorPreferences";
import {
  DEFAULT_SUBTITLE_STYLE,
  hexToRgba,
  normalizeSubtitleStyle,
  toClipGeneratorSubtitleStyle,
} from "./localEditorStyles";
import { getFontStack, subtitleFontFace } from "../../remotion/lib/fonts";
import {
  getSubtitlePositionCoordinates,
  getSubtitlePositionStyle,
} from "../../remotion/lib/subtitlePosition";
import {
  PlaybackClockProvider,
  usePlaybackClockState,
} from "../../lib/playbackClock";
import { SUBTITLE_LANGUAGES } from "../subtitleLanguages";
import {
  DEFAULT_DURATION_MS,
  sleep,
  clamp,
  clampCue,
  normalizeGeneratedCues,
  outlineTextShadow,
  downloadBlob,
} from "./localEditorUtils";
import LocalEditorUploadState from "./LocalEditorUploadState";
import LocalEditorSubtitleStyleInspector from "./LocalEditorSubtitleStyleInspector";
import LocalEditorHookInspector from "./LocalEditorHookInspector";
import LocalEditorSaveProjectDialog from "./LocalEditorSaveProjectDialog";
import SubtitleReactionReviewPanel from "./SubtitleReactionReviewPanel";
import SubtitleCensorReviewPanel from "./SubtitleCensorReviewPanel";
import {
  DEFAULT_SUBTITLE_REACTION_STYLE,
  makePendingReactionReview,
  normalizeSubtitleReactionStyle,
  normalizeSubtitleReactions,
  reactionRequestCues,
} from "./subtitleReactions";
import {
  applyCensorCandidates,
  buildCensorRequestCues,
  CENSOR_CONFIDENCE_THRESHOLD,
  CENSOR_SOUND_OPTIONS,
  maskWholeSubtitleCue,
  normalizeCensorDetections,
  normalizeSubtitleCensors,
} from "./subtitleCensoring";
import { Button, Card, CardContent, Input, NativeSelect, Switch } from "../ui";

const MIN_TIMELINE_HEIGHT = 220;
const MIN_PREVIEW_HEIGHT = 260;
const MIN_INSPECTOR_WIDTH = 220;
const MAX_INSPECTOR_WIDTH = 520;
const DEFAULT_INSPECTOR_WIDTH = 300;
const MIN_TIMELINE_ZOOM = 0.0001;
const MAX_TIMELINE_ZOOM = 4;
const TIMELINE_ZOOM_SLIDER_STEPS = 1000;
const timingModeForEditorState = (state = {}) =>
  normalizeSubtitleTimingMode(
    state.subtitleTimingMode,
    state.useWordLevelSubtitleTiming === true,
    state.subtitleStyle?.animation === "karaoke" ||
      state.subtitleStyle?.animation === "clean-karaoke" ||
      (Array.isArray(state.subtitleCues) &&
        state.subtitleCues.some(cueHasWordTimedCaptions))
      ? SUBTITLE_TIMING_MODES.TIMED_PHRASE
      : SUBTITLE_TIMING_MODES.PHRASE,
  );
const timelineZoomToSliderValue = (zoom) =>
  Math.round(
    (Math.log(
      clamp(
        Number(zoom) || MIN_TIMELINE_ZOOM,
        MIN_TIMELINE_ZOOM,
        MAX_TIMELINE_ZOOM,
      ) / MIN_TIMELINE_ZOOM,
    ) /
      Math.log(MAX_TIMELINE_ZOOM / MIN_TIMELINE_ZOOM)) *
      TIMELINE_ZOOM_SLIDER_STEPS,
  );
const timelineZoomFromSliderValue = (value) =>
  Number(
    (
      MIN_TIMELINE_ZOOM *
      Math.pow(
        MAX_TIMELINE_ZOOM / MIN_TIMELINE_ZOOM,
        clamp(Number(value) / TIMELINE_ZOOM_SLIDER_STEPS, 0, 1),
      )
    ).toPrecision(6),
  );

export default function LocalEditorTab({
  initialVideoUrl = "",
  initialExportVideoUrl = "",
  initialVideoName = "",
  initialProjectId = "",
  initialClipIndex = null,
  initialPlaybackStartMs = 0,
  initialPlaybackDurationMs = null,
  initialSoundEvents = [],
  remotionPreviewProps = null,
  initialEditorState = null,
  initialStateKey = null,
  activeSubtitleTrackId = "original",
  subtitleTracks = null,
  onSubtitleTrackChange = null,
  onSubtitleTrackCreate = null,
  onStateChange,
  onClose = null,
  headerActions = null,
  sidePanel = null,
  versionHistoryPanel = null,
  footer = null,
  persistHistory = true,
  allowLocalUpload = true,
  allowFullSourceTranscription = false,
  onSubtitleTimingModeChange = null,
  clipMetadata = null,
  masterDuration = null,
  onHashtagsChange = null,
  onClipInfoChange = null,
  onExport = null,
  onEditorControlsReady = null,
  onFaceTracking = null,
  faceTrackingReady = true,
  editorTitle = "Local Editor",
  hideExport = false,
  initialFeature = "details",
  initialSubtitleView = "timeline",
  scaleSubtitlePreviewToOutput = false,
}) {
  const projectClipIndex = Number(initialClipIndex);
  const hasProjectClipSource = Boolean(
    initialProjectId &&
    initialVideoUrl &&
    initialClipIndex !== null &&
    Number.isInteger(projectClipIndex) &&
    projectClipIndex >= 0,
  );
  const hasFullProjectSource = Boolean(
    allowFullSourceTranscription &&
    initialProjectId &&
    initialVideoUrl &&
    initialClipIndex === null,
  );
  const videoRef = useRef(null);
  const playerRef = useRef(null);
  const previewCanvasRef = useRef(null);
  const workspaceRef = useRef(null);
  const layoutResizeRef = useRef(null);
  const inspectorResizeRef = useRef(null);
  const remotionPlayerRef = useRef(null);
  const remotionPlayheadTimerRef = useRef(null);
  const remotionNativeClockActiveRef = useRef(false);
  const remotionMediaPlayheadTimerRef = useRef(null);
  const censorAudioRef = useRef(null);
  const previewAudioTimeRef = useRef(0);
  const censorContextRef = useRef(null);
  censorContextRef.current = {
    trackId: activeSubtitleTrackId,
    projectId: initialProjectId,
    clipIndex: initialClipIndex,
  };
  const objectUrlRef = useRef("");
  const previewObjectUrlRef = useRef("");
  const subtitleInputRef = useRef(null);
  const timelineDragRef = useRef(null);
  const timelineApiRef = useRef(null);
  const scrollToCurrentRef = useRef(null);
  const videoRestoreGenerationRef = useRef(0);
  const videoLoadStartedRef = useRef(false);
  const [videoFile, setVideoFile] = useState(null);
  const [videoUrl, setVideoUrl] = useState("");
  const [previewVideoUrl, setPreviewVideoUrl] = useState("");
  const [sourceDimensions, setSourceDimensions] = useState(null);
  const [previewCanvasSize, setPreviewCanvasSize] = useState({
    width: 0,
    height: 0,
  });
  useEffect(() => {
    setSourceDimensions(null);
  }, [
    initialClipIndex,
    initialProjectId,
    previewVideoUrl,
    remotionPreviewProps?.videoUrl,
    videoUrl,
  ]);
  useEffect(() => {
    if (!scaleSubtitlePreviewToOutput) return undefined;
    const canvas = previewCanvasRef.current;
    if (!canvas) return undefined;

    const updateSize = () => {
      const { width, height } = canvas.getBoundingClientRect();
      setPreviewCanvasSize((current) =>
        Math.abs(current.width - width) < 0.5 &&
        Math.abs(current.height - height) < 0.5
          ? current
          : { width, height },
      );
    };

    updateSize();
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(updateSize);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [scaleSubtitlePreviewToOutput, videoUrl]);
  const editorPreferencesRef = useRef(readEditorPreferences());
  const aspectRatioControlRef = useRef(null);
  const [editHistory, setEditHistory] = useState(() => {
    const history = createEmptyEditorHistory(editorPreferencesRef.current);
    if (initialEditorState) {
      const initialPresent = { ...history.present, ...initialEditorState };
      initialPresent.subtitleTimingMode = timingModeForEditorState({
        ...initialPresent,
        ...initialEditorState,
        subtitleTimingMode: initialEditorState.subtitleTimingMode,
      });
      initialPresent.useWordLevelSubtitleTiming =
        initialPresent.subtitleTimingMode === SUBTITLE_TIMING_MODES.SINGLE_WORD;
      initialPresent.subtitleStyle = normalizeSubtitleStyle({
        ...initialPresent.subtitleStyle,
        displayMode:
          initialPresent.subtitleTimingMode ===
          SUBTITLE_TIMING_MODES.SINGLE_WORD
            ? "single-word"
            : "phrase",
      });
      if (
        !Object.prototype.hasOwnProperty.call(
          initialEditorState,
          "aspectRatio",
        ) &&
        editorPreferencesRef.current.aspectRatio
      )
        initialPresent.aspectRatio = editorPreferencesRef.current.aspectRatio;
      return {
        ...history,
        present: initialPresent,
      };
    }
    try {
      return localStorage.getItem(EDITOR_HISTORY_STORAGE_KEY)
        ? readEditorHistory()
        : history;
    } catch {
      return history;
    }
  });
  const [selected, setSelected] = useState(null);
  const [selectedCueIds, setSelectedCueIds] = useState([]);
  const subtitleSelectionAnchorRef = useRef(null);
  const [selectedLayoutSegmentId, setSelectedLayoutSegmentId] = useState(null);
  const [faceTrackingStatus, setFaceTrackingStatus] = useState({});
  const [gameplayFramingSegmentId, setGameplayFramingSegmentId] =
    useState(null);
  const [gameplayFramingDraft, setGameplayFramingDraft] = useState(null);
  const [selectedMarkerId, setSelectedMarkerId] = useState(null);
  const [selectedSoundEventId, setSelectedSoundEventId] = useState(null);
  const [showSoundEventsInPreview, setShowSoundEventsInPreview] =
    useState(true);
  const [editingSubtitle, setEditingSubtitle] = useState(null);
  const [pendingSubtitle, setPendingSubtitle] = useState(null);
  const [error, setError] = useState("");
  const [generatingSubtitles, setGeneratingSubtitles] = useState(false);
  const [transcriptionLanguage, setTranscriptionLanguage] = useState(
    getLocalTranscriptionLanguage,
  );
  const [generatingReactions, setGeneratingReactions] = useState(false);
  const [reactionReview, setReactionReview] = useState(null);
  const [reactionReviewStyle, setReactionReviewStyle] = useState(
    DEFAULT_SUBTITLE_REACTION_STYLE,
  );
  const [editingAppliedReactions, setEditingAppliedReactions] = useState(false);
  const [reactionError, setReactionError] = useState("");
  const [generatingCensors, setGeneratingCensors] = useState(false);
  const [censorReview, setCensorReview] = useState(null);
  const [censorSoundId, setCensorSoundId] = useState("bleep");
  const [censorError, setCensorError] = useState("");
  const [translatingSubtitles, setTranslatingSubtitles] = useState(false);
  const [translationTarget, setTranslationTarget] = useState("");
  const translation = useTranslationModel();
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [safetyGridVisible, setSafetyGridVisible] = useState(
    () => editorPreferencesRef.current.safetyGridVisible,
  );
  const [isMuted, setIsMuted] = useState(
    () => editorPreferencesRef.current.isMuted,
  );
  const [playbackRateMenuOpen, setPlaybackRateMenuOpen] = useState(false);
  const [loopSegment, setLoopSegment] = useState(false);
  const [followAudio, setFollowAudio] = useState(true);
  const [videoViewMode, setVideoViewMode] = useState(
    () => editorPreferencesRef.current.videoViewMode,
  );
  const [snapCues, setSnapCues] = useState(
    () => editorPreferencesRef.current.snapCues,
  );
  const [autoCrop, setAutoCrop] = useState(false);
  const [subtitleTrackActionsOpen, setSubtitleTrackActionsOpen] =
    useState(true);
  const [subtitleCueEditingOpen, setSubtitleCueEditingOpen] = useState(true);
  const [hookOpen, setHookOpen] = useState(true);
  const [activeFeature, setActiveFeature] = useState(initialFeature);
  const [subtitleView, setSubtitleView] = useState(initialSubtitleView);
  const [chosenZoom, setTimelineZoom] = useState(
    hasFullProjectSource ? null : 1,
  );
  const timelineZoom = chosenZoom ?? 1;
  const [timelineHeight, setTimelineHeight] = useState(() => {
    const savedHeight = readEditorLayout().timelineHeight;
    return savedHeight >= MIN_TIMELINE_HEIGHT ? savedHeight : null;
  });
  const [inspectorWidth, setInspectorWidth] = useState(() => {
    const savedWidth = readEditorLayout().inspectorWidth;
    return savedWidth >= MIN_INSPECTOR_WIDTH ? savedWidth : null;
  });
  const [projects, setProjects] = useState([]);
  const [activeProjectId, setActiveProjectIdState] = useState(null);
  const [projectsOpen, setProjectsOpen] = useState(false);
  const [saveProjectDialogOpen, setSaveProjectDialogOpen] = useState(false);
  const [projectNameDraft, setProjectNameDraft] = useState("");
  const [projectStorageWarning, setProjectStorageWarning] = useState("");
  const [projectSaveNotice, setProjectSaveNotice] = useState("");

  const playbackStartMs = Math.max(0, Number(initialPlaybackStartMs) || 0);
  const requestedPlaybackDurationMs =
    Number(initialPlaybackDurationMs) > 0
      ? Number(initialPlaybackDurationMs)
      : null;
  const remotionFps = Number(remotionPreviewProps?.fps || 30);
  const configuredPreviewDurationMs =
    Number(remotionPreviewProps?.durationInSeconds) > 0
      ? Number(remotionPreviewProps.durationInSeconds) * 1000
      : null;
  const initialClockDurationMs =
    requestedPlaybackDurationMs ||
    configuredPreviewDurationMs ||
    DEFAULT_DURATION_MS;
  const playbackClock = usePlaybackClockState({
    initialDurationMs: initialClockDurationMs,
    initialPlaybackRate: editorPreferencesRef.current.playbackRate,
    fps: remotionFps,
  });
  const {
    durationMs,
    playheadMs,
    isPlaying,
    isLooping,
    playbackRate,
    playheadRef: remotionPlayheadRef,
    setDurationMs,
    setPlayheadMs,
    setIsPlaying,
    setIsLooping,
    setPlaybackRate,
    resetPlayback,
    seekTo,
  } = playbackClock;
  const handleRemotionFrameChange = useCallback(
    (frame) => {
      if (remotionNativeClockActiveRef.current) return;
      remotionPlayheadRef.current = Math.min(
        durationMs,
        (frame / remotionFps) * 1000,
      );
      if (remotionPlayheadTimerRef.current) return;
      remotionPlayheadTimerRef.current = window.setTimeout(() => {
        remotionPlayheadTimerRef.current = null;
        if (!remotionNativeClockActiveRef.current)
          setPlayheadMs(remotionPlayheadRef.current);
      }, 100);
    },
    [durationMs, remotionFps, remotionPlayheadRef, setPlayheadMs],
  );
  const handleRemotionMediaTimeChange = useCallback(
    (mediaTimeMs) => {
      if (!Number.isFinite(mediaTimeMs)) {
        remotionNativeClockActiveRef.current = false;
        if (remotionMediaPlayheadTimerRef.current) {
          window.clearTimeout(remotionMediaPlayheadTimerRef.current);
          remotionMediaPlayheadTimerRef.current = null;
        }
        setPlayheadMs(
          Math.min(durationMs, Math.max(0, remotionPlayheadRef.current)),
        );
        return;
      }

      remotionNativeClockActiveRef.current = true;
      remotionPlayheadRef.current = Math.min(
        durationMs,
        Math.max(0, mediaTimeMs),
      );
      if (remotionMediaPlayheadTimerRef.current) return;
      remotionMediaPlayheadTimerRef.current = window.setTimeout(() => {
        remotionMediaPlayheadTimerRef.current = null;
        if (remotionNativeClockActiveRef.current)
          setPlayheadMs(remotionPlayheadRef.current);
      }, 50);
    },
    [durationMs, remotionPlayheadRef, setPlayheadMs],
  );
  const handleRemotionPlayerReady = useCallback((player) => {
    remotionPlayerRef.current = player;
  }, []);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.playbackRate = playbackRate;
      videoRef.current.muted = isMuted;
    }
    if (remotionPlayerRef.current) {
      if (isMuted) remotionPlayerRef.current.mute?.();
      else remotionPlayerRef.current.unmute?.();
    }
  }, [
    isMuted,
    playbackRate,
    previewVideoUrl,
    remotionPreviewProps?.videoUrl,
    videoUrl,
  ]);

  const subtitleCensors = useMemo(
    () => normalizeSubtitleCensors(editHistory.present?.subtitleCensors),
    [editHistory.present?.subtitleCensors],
  );

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.Audio !== "function")
      return undefined;
    const sounds = Object.fromEntries(
      CENSOR_SOUND_OPTIONS.map((sound) => [
        sound.id,
        new window.Audio(sound.previewSrc),
      ]),
    );
    Object.values(sounds).forEach((sound) => {
      sound.preload = "auto";
    });
    censorAudioRef.current = sounds;
    return () => {
      Object.values(sounds).forEach((sound) => sound.pause());
      censorAudioRef.current = null;
    };
  }, []);

  useEffect(() => {
    Object.values(censorAudioRef.current || {}).forEach((sound) => {
      sound.muted = isMuted;
    });
  }, [isMuted]);

  useEffect(() => {
    if (!isPlaying || remotionPlayerRef.current || !videoRef.current)
      return undefined;
    let animationFrame = 0;
    const updateCensorAudio = () => {
      const video = videoRef.current;
      if (!video) return;
      const clipTimeMs = sourceTimeToClipTime(
        video.currentTime * 1000,
        playbackStartMs,
        durationMs,
      );
      const previousMs = previewAudioTimeRef.current;
      const activeCensor = subtitleCensors.find(
        (censor) => clipTimeMs >= censor.startMs && clipTimeMs < censor.endMs,
      );
      video.volume = activeCensor ? 0 : 1;
      if (clipTimeMs >= previousMs) {
        const startedCensor = subtitleCensors.find(
          (censor) =>
            previousMs < censor.startMs && clipTimeMs >= censor.startMs,
        );
        const baseSound = censorAudioRef.current?.[startedCensor?.soundId];
        if (baseSound && startedCensor) {
          const effect = baseSound.cloneNode(true);
          effect.currentTime = 0;
          effect.muted = isMuted;
          effect.play().catch(() => {});
        }
      }
      previewAudioTimeRef.current = clipTimeMs;
      animationFrame = window.requestAnimationFrame(updateCensorAudio);
    };
    animationFrame = window.requestAnimationFrame(updateCensorAudio);
    return () => window.cancelAnimationFrame(animationFrame);
  }, [
    durationMs,
    isMuted,
    isPlaying,
    playbackStartMs,
    subtitleCensors,
    previewVideoUrl,
    videoUrl,
  ]);

  const scrollToCurrentSubtitle = useCallback(() => {
    setSubtitleView("table");
    window.setTimeout(() => scrollToCurrentRef.current?.(), 0);
  }, []);

  useEffect(
    () => () => {
      if (remotionPlayheadTimerRef.current)
        window.clearTimeout(remotionPlayheadTimerRef.current);
      if (remotionMediaPlayheadTimerRef.current)
        window.clearTimeout(remotionMediaPlayheadTimerRef.current);
    },
    [],
  );

  const {
    subtitleCues,
    subtitleLanguage,
    subtitleReactions = [],
    subtitleReactionStyle = DEFAULT_SUBTITLE_REACTION_STYLE,
    hook,
    markers = [],
    layoutSegments = [],
  } = editHistory.present;
  const subtitleTimingMode = normalizeSubtitleTimingMode(
    editHistory.present.subtitleTimingMode,
    editHistory.present.useWordLevelSubtitleTiming === true,
  );
  const useSubtitleWordTimings =
    subtitleTimingModeUsesWordTimings(subtitleTimingMode);
  const subtitleStyle = normalizeSubtitleStyle({
    ...editHistory.present.subtitleStyle,
    displayMode:
      subtitleTimingMode === SUBTITLE_TIMING_MODES.SINGLE_WORD
        ? "single-word"
        : "phrase",
  });
  const aspectRatio = normalizeAspectRatio(editHistory.present.aspectRatio);
  const sourceWidth =
    Number(sourceDimensions?.width) ||
    Number(remotionPreviewProps?.width) ||
    Number(clipMetadata?.source_width) ||
    Number(clipMetadata?.output_width) ||
    0;
  const sourceHeight =
    Number(sourceDimensions?.height) ||
    Number(remotionPreviewProps?.height) ||
    Number(clipMetadata?.source_height) ||
    Number(clipMetadata?.output_height) ||
    0;
  const outputDimensions = useMemo(
    () => resolveAspectRatioDimensions(aspectRatio, sourceWidth, sourceHeight),
    [aspectRatio, sourceHeight, sourceWidth],
  );
  const isReelsAspectRatio =
    formatAspectRatio(outputDimensions.width, outputDimensions.height) ===
    "9:16";
  const hookRenderWidth = outputDimensions.width;
  const hookRenderHeight = outputDimensions.height;
  const effectiveLayoutSegments = useMemo(
    () =>
      normalizeLayoutSegments(
        Array.isArray(layoutSegments) && layoutSegments.length
          ? layoutSegments
          : createLayoutSegments(durationMs),
        durationMs,
      ),
    [durationMs, layoutSegments],
  );
  const soundEvents = useMemo(
    () => normalizeSoundEvents(initialSoundEvents, durationMs),
    [durationMs, initialSoundEvents],
  );
  const activeSoundEvent = useMemo(
    () => activeSoundEventAt(soundEvents, playheadMs),
    [playheadMs, soundEvents],
  );
  useEffect(() => {
    setSelectedSoundEventId(null);
    setShowSoundEventsInPreview(true);
  }, [initialClipIndex, initialProjectId]);
  const previewLayout = useMemo(() => {
    const segments = effectiveLayoutSegments.map((segment) =>
      segment.id === gameplayFramingSegmentId && gameplayFramingDraft
        ? { ...segment, ...gameplayFramingDraft }
        : segment,
    );
    return {
      ...(remotionPreviewProps?.layout || {}),
      segments,
    };
  }, [
    effectiveLayoutSegments,
    gameplayFramingDraft,
    gameplayFramingSegmentId,
    remotionPreviewProps?.layout,
  ]);
  const selectedLayoutSegment = effectiveLayoutSegments.find(
    (segment) => segment.id === selectedLayoutSegmentId,
  );
  const faceTrackingIsAnalyzing =
    selectedLayoutSegment &&
    faceTrackingStatus[selectedLayoutSegment.id]?.status === "pending";
  const faceTrackingStatusLabel = faceTrackingIsAnalyzing
    ? "Analyzing"
    : selectedLayoutSegment?.face_tracking_enabled === true
      ? "On"
      : "Off";
  const canSplitSelectedLayout = Boolean(
    selectedLayoutSegment &&
    playheadMs > selectedLayoutSegment.startMs &&
    playheadMs < selectedLayoutSegment.endMs,
  );
  const editHistoryRef = useRef(editHistory);
  const activeProjectIdRef = useRef(null);
  const activeProjectNameRef = useRef("");
  const appliedInitialStateKeyRef = useRef(null);
  const projectSaveTimerRef = useRef(null);
  const legacyHistoryPresentRef = useRef(
    (() => {
      try {
        return Boolean(localStorage.getItem(EDITOR_HISTORY_STORAGE_KEY));
      } catch {
        return false;
      }
    })(),
  );
  useEffect(() => {
    editHistoryRef.current = editHistory;
    if (persistHistory && !activeProjectIdRef.current)
      saveEditorHistory(editHistory);
    onStateChange?.(editHistory.present);
    const persistedProjectId = activeProjectIdRef.current || activeProjectId;
    if (!persistedProjectId || !videoFile) return undefined;
    if (projectSaveTimerRef.current)
      window.clearTimeout(projectSaveTimerRef.current);
    projectSaveTimerRef.current = window.setTimeout(async () => {
      const saved = await saveStoredProject(
        {
          id: persistedProjectId,
          name: activeProjectNameRef.current || videoFile.name,
          history: editHistoryRef.current,
          videoName: videoFile.name,
          durationMs,
        },
        null,
      );
      if (!saved)
        setProjectStorageWarning(
          "Could not save this project in browser storage. Your current edits are still available in memory.",
        );
      else {
        setProjectStorageWarning("");
        setProjects(await listStoredProjects());
      }
    }, 350);
    return () => {
      if (projectSaveTimerRef.current)
        window.clearTimeout(projectSaveTimerRef.current);
    };
  }, [
    activeProjectId,
    durationMs,
    editHistory,
    onStateChange,
    persistHistory,
    videoFile,
  ]);

  useEffect(() => {
    if (
      !initialEditorState ||
      initialStateKey === null ||
      appliedInitialStateKeyRef.current === initialStateKey
    )
      return;
    appliedInitialStateKeyRef.current = initialStateKey;
    setEditHistory((current) => {
      const initialPresent = { ...current.present, ...initialEditorState };
      initialPresent.subtitleTimingMode = timingModeForEditorState({
        ...initialPresent,
        ...initialEditorState,
        subtitleTimingMode: initialEditorState.subtitleTimingMode,
      });
      initialPresent.useWordLevelSubtitleTiming =
        initialPresent.subtitleTimingMode === SUBTITLE_TIMING_MODES.SINGLE_WORD;
      initialPresent.subtitleStyle = normalizeSubtitleStyle({
        ...initialPresent.subtitleStyle,
        displayMode:
          initialPresent.subtitleTimingMode ===
          SUBTITLE_TIMING_MODES.SINGLE_WORD
            ? "single-word"
            : "phrase",
      });
      if (
        !Object.prototype.hasOwnProperty.call(
          initialEditorState,
          "aspectRatio",
        ) &&
        editorPreferencesRef.current.aspectRatio
      )
        initialPresent.aspectRatio = editorPreferencesRef.current.aspectRatio;
      return {
        ...createEmptyEditorHistory(editorPreferencesRef.current),
        present: initialPresent,
      };
    });
    setSelected(null);
    setSelectedCueIds([]);
    subtitleSelectionAnchorRef.current = null;
    setSelectedLayoutSegmentId(null);
  }, [initialEditorState, initialStateKey]);

  useEffect(() => {
    if (timelineHeight !== null) saveEditorLayout({ timelineHeight });
  }, [timelineHeight]);

  useEffect(() => {
    if (inspectorWidth !== null) saveEditorLayout({ inspectorWidth });
  }, [inspectorWidth]);

  useEffect(() => {
    const persistCurrentHistory = () => {
      if (persistHistory && !activeProjectIdRef.current)
        saveEditorHistory(editHistoryRef.current);
    };
    window.addEventListener("pagehide", persistCurrentHistory);
    window.addEventListener("beforeunload", persistCurrentHistory);
    return () => {
      window.removeEventListener("pagehide", persistCurrentHistory);
      window.removeEventListener("beforeunload", persistCurrentHistory);
    };
  }, [persistHistory]);

  const refreshProjects = async () => {
    const storedProjects = await listStoredProjects();
    setProjects(storedProjects);
    return storedProjects;
  };

  useEffect(
    () => () => {
      if (projectSaveTimerRef.current)
        window.clearTimeout(projectSaveTimerRef.current);
    },
    [],
  );

  const commitEdit = (
    updater,
    { coalesce = false, transaction = null, recordAction = false } = {},
  ) =>
    setEditHistory((current) => {
      const rawNext =
        typeof updater === "function" ? updater(current.present) : updater;
      const existingCensors = normalizeSubtitleCensors(
        current.present?.subtitleCensors,
      );
      let nextCensors = normalizeSubtitleCensors(
        rawNext?.subtitleCensors ?? current.present?.subtitleCensors,
      );
      let nextCues = Array.isArray(rawNext?.subtitleCues)
        ? rawNext.subtitleCues
        : current.present?.subtitleCues || [];
      const censorsChanged =
        JSON.stringify(existingCensors) !== JSON.stringify(nextCensors);
      if (!censorsChanged && existingCensors.length) {
        const previousCues = new Map(
          (current.present?.subtitleCues || []).map((cue) => [
            String(cue?.id || ""),
            cue,
          ]),
        );
        const cueContent = (cue) =>
          JSON.stringify({
            text: cue?.text,
            label: cue?.label,
            startMs: cue?.startMs,
            endMs: cue?.endMs,
            captions: cue?.captions,
          });
        nextCues = nextCues.map((cue) => {
          const cueId = String(cue?.id || "");
          const related = existingCensors.filter(
            (censor) => censor.cueId === cueId,
          );
          if (!related.length) return cue;
          const previousCue = previousCues.get(cueId);
          if (previousCue && cueContent(previousCue) === cueContent(cue))
            return cue;
          const startMs = Number(cue?.startMs);
          const endMs = Number(cue?.endMs);
          if (
            Number.isFinite(startMs) &&
            Number.isFinite(endMs) &&
            endMs > startMs
          ) {
            const relatedIds = new Set(related.map((censor) => censor.id));
            const primaryId = related[0].id;
            nextCensors = nextCensors
              .filter(
                (censor) =>
                  !relatedIds.has(censor.id) || censor.id === primaryId,
              )
              .map((censor) =>
                censor.id === primaryId
                  ? {
                      ...censor,
                      startMs: Math.max(
                        0,
                        startMs - Math.max(0, Number(censor.padMs) || 0),
                      ),
                      endMs: endMs + Math.max(0, Number(censor.padMs) || 0),
                      wholeCue: true,
                    }
                  : censor,
              );
          }
          return maskWholeSubtitleCue(cue);
        });
      }
      const next = {
        ...rawNext,
        subtitleCues: nextCues,
        subtitleReactions: normalizeSubtitleReactions(
          rawNext?.subtitleReactions,
          rawNext?.subtitleCues,
        ),
        subtitleCensors: nextCensors,
      };
      if (next === current.present) return current;
      if (coalesce && transaction) {
        if (recordAction) {
          return {
            past: [...current.past, current.present].slice(
              -EDITOR_HISTORY_LIMIT,
            ),
            present: next,
            future: [],
          };
        }
        return { ...current, present: next, future: [] };
      }
      return {
        past: [...current.past, current.present].slice(-EDITOR_HISTORY_LIMIT),
        present: next,
        future: [],
      };
    });
  const rememberEditorSettings = (state) => {
    const next = updateEditorPreferencesFromState(
      editorPreferencesRef.current,
      state,
    );
    editorPreferencesRef.current = next;
    saveEditorPreferences(next);
  };
  const rememberToolbarPreference = (key, value) => {
    const next = normalizeEditorPreferences({
      ...editorPreferencesRef.current,
      [key]: value,
    });
    editorPreferencesRef.current = next;
    saveEditorPreferences(next);
  };
  const undo = () =>
    setEditHistory((current) => {
      if (!current.past.length) return current;
      const previous = current.past[current.past.length - 1];
      return {
        past: current.past.slice(0, -1),
        present: previous,
        future: [current.present, ...current.future].slice(
          0,
          EDITOR_HISTORY_LIMIT,
        ),
      };
    });
  const redo = () =>
    setEditHistory((current) => {
      if (!current.future.length) return current;
      const [next, ...future] = current.future;
      return {
        past: [...current.past, current.present].slice(-EDITOR_HISTORY_LIMIT),
        present: next,
        future,
      };
    });

  useEffect(
    () => () => {
      if (objectUrlRef.current && typeof URL.revokeObjectURL === "function")
        URL.revokeObjectURL(objectUrlRef.current);
    },
    [],
  );

  useEffect(() => {
    const handleFullscreenChange = () =>
      setIsFullscreen(document.fullscreenElement === playerRef.current);
    document.addEventListener?.("fullscreenchange", handleFullscreenChange);
    return () =>
      document.removeEventListener?.(
        "fullscreenchange",
        handleFullscreenChange,
      );
  }, []);

  useEffect(() => {
    const handleHistoryKeyDown = (event) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      const key = event.key.toLowerCase();
      if (key === "z" && !event.shiftKey) {
        event.preventDefault();
        undo();
      } else if ((key === "z" && event.shiftKey) || key === "y") {
        event.preventDefault();
        redo();
      }
    };
    document.addEventListener("keydown", handleHistoryKeyDown);
    return () => document.removeEventListener("keydown", handleHistoryKeyDown);
  });

  const selectedCue = useMemo(() => {
    if (!selected) return null;
    if (selected.type === "hook") return hook;
    return subtitleCues.find((cue) => cue.id === selected.id) || null;
  }, [hook, selected, subtitleCues]);

  const selectedSubtitleCueIsEditable = Boolean(
    selected?.type === "subtitle" &&
    selectedCue &&
    playheadMs > selectedCue.startMs &&
    playheadMs < selectedCue.endMs,
  );

  const loadVideo = useCallback(
    (
      file,
      {
        persist = true,
        projectId = null,
        restoredDurationMs = null,
        previewFile = file,
        previewUrl = "",
      } = {},
    ) => {
      if (!file?.type?.startsWith("video/")) {
        setError("Please choose a playable video file.");
        return;
      }
      videoLoadStartedRef.current = true;
      if (persist && !projectId) {
        activeProjectIdRef.current = null;
        activeProjectNameRef.current = "";
        setActiveProjectIdState(null);
        void setActiveProjectId(null);
      }
      const nextUrl = URL.createObjectURL(file);
      if (objectUrlRef.current && typeof URL.revokeObjectURL === "function")
        URL.revokeObjectURL(objectUrlRef.current);
      if (
        previewObjectUrlRef.current &&
        previewObjectUrlRef.current !== objectUrlRef.current &&
        typeof URL.revokeObjectURL === "function"
      )
        URL.revokeObjectURL(previewObjectUrlRef.current);
      objectUrlRef.current = nextUrl;
      const nextPreviewUrl =
        previewUrl ||
        (previewFile === file ? nextUrl : URL.createObjectURL(previewFile));
      previewObjectUrlRef.current = previewUrl ? "" : nextPreviewUrl;
      setVideoFile(file);
      setVideoUrl(nextUrl);
      setPreviewVideoUrl(nextPreviewUrl);
      setError("");
      setDurationMs(
        requestedPlaybackDurationMs ||
          restoredDurationMs ||
          initialClockDurationMs,
      );
      remotionPlayheadRef.current = 0;
      remotionNativeClockActiveRef.current = false;
      if (remotionPlayheadTimerRef.current) {
        window.clearTimeout(remotionPlayheadTimerRef.current);
        remotionPlayheadTimerRef.current = null;
      }
      if (remotionMediaPlayheadTimerRef.current) {
        window.clearTimeout(remotionMediaPlayheadTimerRef.current);
        remotionMediaPlayheadTimerRef.current = null;
      }
      resetPlayback();
      setLoopSegment(false);
      setFollowAudio(true);
      setAutoCrop(false);
      if (videoRef.current) videoRef.current.loop = false;
    },
    [
      initialClockDurationMs,
      remotionPlayheadRef,
      requestedPlaybackDurationMs,
      resetPlayback,
      setDurationMs,
    ],
  );

  useEffect(() => {
    let active = true;
    const initializeProjects = async () => {
      await migrateLegacyProject({
        hasLegacyHistory: legacyHistoryPresentRef.current,
      });
      const storedProjects = await listStoredProjects();
      const storedActiveId = await getActiveProjectId();
      if (!active) return;
      setProjects(storedProjects);
      if (initialVideoUrl || !storedActiveId || videoLoadStartedRef.current)
        return;
      const stored = await loadStoredProject(storedActiveId);
      if (!active) return;
      if (!stored?.file) {
        await setActiveProjectId(null);
        return;
      }
      activeProjectIdRef.current = stored.project.id;
      activeProjectNameRef.current = stored.project.name;
      setActiveProjectIdState(stored.project.id);
      setEditHistory(stored.project.history);
      loadVideo(stored.file, {
        persist: false,
        projectId: stored.project.id,
        restoredDurationMs: stored.project.durationMs,
      });
    };
    void initializeProjects();
    return () => {
      active = false;
    };
  }, [initialVideoUrl, loadVideo]);

  useEffect(() => {
    if (!initialVideoUrl) return undefined;
    videoLoadStartedRef.current = true;
    const streamUrl = initialExportVideoUrl || initialVideoUrl;
    setVideoFile(null);
    setVideoUrl(streamUrl);
    setPreviewVideoUrl(streamUrl);
    setDurationMs(initialClockDurationMs);
    remotionPlayheadRef.current = 0;
    remotionNativeClockActiveRef.current = false;
    if (remotionPlayheadTimerRef.current) {
      window.clearTimeout(remotionPlayheadTimerRef.current);
      remotionPlayheadTimerRef.current = null;
    }
    if (remotionMediaPlayheadTimerRef.current) {
      window.clearTimeout(remotionMediaPlayheadTimerRef.current);
      remotionMediaPlayheadTimerRef.current = null;
    }
    resetPlayback();
    setLoopSegment(false);
    setFollowAudio(true);
    setError("");
    const videoElement = videoRef.current;
    return () => {
      if (videoElement) videoElement.pause();
    };
  }, [
    initialExportVideoUrl,
    initialVideoUrl,
    initialClockDurationMs,
    remotionPlayheadRef,
    requestedPlaybackDurationMs,
    resetPlayback,
    setDurationMs,
  ]);

  const handleVideoError = () => {
    if (!videoFile)
      setError("Could not stream the project video from object storage.");
  };

  const onRemotionSourceDimensionsChange =
    remotionPreviewProps?.onSourceDimensionsChange;
  const handleRemotionSourceDimensionsChange = useCallback(
    (dimensions) => {
      const width = Number(dimensions?.width);
      const height = Number(dimensions?.height);
      if (width > 0 && height > 0) setSourceDimensions({ width, height });
      onRemotionSourceDimensionsChange?.(dimensions);
    },
    [onRemotionSourceDimensionsChange],
  );

  const handleMetadata = () => {
    const sourceVideo = videoRef.current;
    if (sourceVideo?.videoWidth > 0 && sourceVideo?.videoHeight > 0) {
      setSourceDimensions({
        width: sourceVideo.videoWidth,
        height: sourceVideo.videoHeight,
      });
    }
    const sourceDurationMs = Math.max(
      1,
      Math.round((sourceVideo?.duration || 30) * 1000),
    );
    const availableClipDurationMs = Math.max(
      1,
      sourceDurationMs - playbackStartMs,
    );
    const nextDuration = requestedPlaybackDurationMs
      ? Math.min(requestedPlaybackDurationMs, availableClipDurationMs)
      : sourceDurationMs;
    if (videoRef.current && playbackStartMs > 0) {
      videoRef.current.currentTime = playbackStartMs / 1000;
    }
    setDurationMs(nextDuration);
    setEditHistory((current) => ({
      ...current,
      present: {
        ...current.present,
        subtitleCues: current.present.subtitleCues.map((cue) =>
          clampCue(cue, nextDuration),
        ),
        hook: current.present.hook
          ? clampCue(current.present.hook, nextDuration)
          : current.present.hook,
        layoutSegments: normalizeLayoutSegments(
          current.present.layoutSegments,
          nextDuration,
        ),
      },
    }));
  };

  const detectVideoFraming = () => {
    const video = videoRef.current;
    if (!video) return;
    const detect = () => {
      try {
        setAutoCrop(detectEmbeddedSideBars(video));
      } catch {
        setAutoCrop(false);
      }
    };
    if (typeof video.requestVideoFrameCallback === "function")
      video.requestVideoFrameCallback(detect);
    else window.setTimeout(detect, 0);
  };

  const toggleVideoViewMode = () =>
    setVideoViewMode((current) => {
      const isCurrentlyFilling =
        current === "fill" || (current === "auto" && autoCrop);
      const next = isCurrentlyFilling ? "fit" : "fill";
      rememberToolbarPreference("videoViewMode", next);
      return next;
    });

  const updateSubtitle = (cue, options) =>
    commitEdit(
      (current) => ({
        ...current,
        subtitleCues: current.subtitleCues.map((item) =>
          item.id === cue.id
            ? syncSubtitleCue(item, clampCue(cue, durationMs), {
                useWordLevelTiming: subtitleTimingModeUsesWordTimings(
                  normalizeSubtitleTimingMode(
                    current.subtitleTimingMode,
                    current.useWordLevelSubtitleTiming === true,
                  ),
                ),
              })
            : item,
        ),
      }),
      options,
    );
  const updateSubtitleGroup = (cues, options) =>
    commitEdit((current) => {
      const updatesById = new Map(
        cues.map((cue) => [cue.id, clampCue(cue, durationMs)]),
      );
      return {
        ...current,
        subtitleCues: current.subtitleCues.map((item) => {
          const update = updatesById.get(item.id);
          return update
            ? syncSubtitleCue(item, update, {
                useWordLevelTiming: subtitleTimingModeUsesWordTimings(
                  normalizeSubtitleTimingMode(
                    current.subtitleTimingMode,
                    current.useWordLevelSubtitleTiming === true,
                  ),
                ),
              })
            : item;
        }),
      };
    }, options);
  const updateHook = (nextHook, options) => {
    const normalizedHook = clampCue(nextHook, durationMs);
    rememberEditorSettings({
      ...editHistoryRef.current.present,
      hook: normalizedHook,
    });
    return commitEdit(
      (current) => ({ ...current, hook: normalizedHook }),
      options,
    );
  };
  const updateSubtitleStyle = (nextStyle) => {
    rememberEditorSettings({
      ...editHistoryRef.current.present,
      subtitleStyle: nextStyle,
    });
    commitEdit((current) => ({ ...current, subtitleStyle: nextStyle }));
  };
  const applySubtitleTimingMode = (mode) => {
    const nextMode = normalizeSubtitleTimingMode(mode);
    if (onSubtitleTimingModeChange) {
      onSubtitleTimingModeChange(nextMode);
      return;
    }
    commitEdit((current) => ({
      ...current,
      subtitleTimingMode: nextMode,
      useWordLevelSubtitleTiming:
        nextMode === SUBTITLE_TIMING_MODES.SINGLE_WORD,
      subtitleStyle: {
        ...(current.subtitleStyle || DEFAULT_SUBTITLE_STYLE),
        displayMode:
          nextMode === SUBTITLE_TIMING_MODES.SINGLE_WORD
            ? "single-word"
            : "phrase",
      },
      subtitleCues: subtitleTimingModeUsesWordTimings(nextMode)
        ? regenerateWordTimedCues(current.subtitleCues || [])
        : current.subtitleCues,
    }));
  };

  const updateSubtitleLanguage = (nextLanguage) => {
    rememberEditorSettings({
      ...editHistoryRef.current.present,
      subtitleLanguage: nextLanguage,
    });
    commitEdit((current) => ({ ...current, subtitleLanguage: nextLanguage }));
  };

  const handleTimelineSelect = (
    cue,
    type,
    { openEditor = true, event = null } = {},
  ) => {
    finishGameplayFraming();
    if (type === "subtitle") {
      const orderedCues = [...subtitleCues].sort(
        (left, right) =>
          left.startMs - right.startMs || left.endMs - right.endMs,
      );
      const anchorIndex = orderedCues.findIndex(
        (item) => item.id === subtitleSelectionAnchorRef.current,
      );
      const cueIndex = orderedCues.findIndex((item) => item.id === cue.id);
      if (event?.shiftKey && anchorIndex >= 0 && cueIndex >= 0) {
        const first = Math.min(anchorIndex, cueIndex);
        const last = Math.max(anchorIndex, cueIndex);
        setSelectedCueIds(
          orderedCues.slice(first, last + 1).map((item) => item.id),
        );
      } else if (event?.ctrlKey || event?.metaKey) {
        const next = selectedCueIds.includes(cue.id)
          ? selectedCueIds.filter((id) => id !== cue.id)
          : [...selectedCueIds, cue.id];
        setSelectedCueIds(next);
        setSelected(
          next.includes(cue.id)
            ? { id: cue.id, type }
            : next.length
              ? { id: next[next.length - 1], type }
              : null,
        );
        subtitleSelectionAnchorRef.current = cue.id;
      } else {
        setSelectedCueIds([cue.id]);
        setSelected({ id: cue.id, type });
        subtitleSelectionAnchorRef.current = cue.id;
      }
      if (event?.shiftKey && anchorIndex >= 0 && cueIndex >= 0)
        setSelected({ id: cue.id, type });
    } else {
      setSelectedCueIds([]);
      subtitleSelectionAnchorRef.current = null;
      setSelected({ id: cue.id, type });
    }
    setSelectedLayoutSegmentId(null);
    if (type === "subtitle" && openEditor) setEditingSubtitle(cue);
  };
  const handleLayoutSelect = (segment) => {
    if (gameplayFramingSegmentId && gameplayFramingSegmentId !== segment?.id)
      finishGameplayFraming();
    setSelectedLayoutSegmentId(segment?.id || null);
    setSelectedMarkerId(null);
    setSelectedCueIds([]);
    subtitleSelectionAnchorRef.current = null;
    setActiveFeature("details");
  };
  const beginGameplayFraming = () => {
    if (
      !selectedLayoutSegment ||
      selectedLayoutSegment.format !== "streamer_stack" ||
      !remotionPreviewProps
    )
      return;
    setIsPlaying(false);
    const frameStepMs = 1000 / Math.max(1, remotionFps);
    const transitionPreviewOffsetMs =
      selectedLayoutSegment.transition === "crossfade"
        ? selectedLayoutSegment.transitionDurationMs || 0
        : frameStepMs;
    seekTo(
      Math.min(
        Math.max(
          selectedLayoutSegment.startMs,
          selectedLayoutSegment.endMs - frameStepMs,
        ),
        selectedLayoutSegment.startMs + transitionPreviewOffsetMs,
      ),
    );
    setGameplayFramingSegmentId(selectedLayoutSegment.id);
    setGameplayFramingDraft(null);
  };
  const handleGameplayCropChange = (next) => {
    if (!gameplayFramingSegmentId || !next) return;
    setGameplayFramingDraft({
      gameplay_focus: {
        x: Number(next.focus?.x),
        y: Number(next.focus?.y),
      },
      gameplay_zoom: Number(next.zoom),
    });
  };
  const finishGameplayFraming = () => {
    const segmentId = gameplayFramingSegmentId;
    const draft = gameplayFramingDraft;
    if (segmentId && draft) {
      commitEdit((current) => ({
        ...current,
        layoutSegments: updateLayoutSegment(
          Array.isArray(current.layoutSegments) && current.layoutSegments.length
            ? current.layoutSegments
            : createLayoutSegments(durationMs),
          segmentId,
          draft,
        ),
      }));
    }
    setGameplayFramingSegmentId(null);
    setGameplayFramingDraft(null);
  };
  const resetGameplayFraming = () => {
    if (!gameplayFramingSegmentId) return;
    commitEdit((current) => ({
      ...current,
      layoutSegments: clearLayoutSegmentFraming(
        Array.isArray(current.layoutSegments) && current.layoutSegments.length
          ? current.layoutSegments
          : createLayoutSegments(durationMs),
        gameplayFramingSegmentId,
      ),
    }));
    setGameplayFramingDraft(null);
  };
  const handleLayoutFormatChange = (format) => {
    finishGameplayFraming();
    updateSelectedLayout({ format });
  };
  const splitLayoutAtPlayhead = () => {
    if (!selectedLayoutSegmentId) return;
    finishGameplayFraming();
    const replacement = splitLayoutSegment(
      effectiveLayoutSegments,
      selectedLayoutSegmentId,
      playheadMs,
    );
    if (!replacement) return;
    const nextSegment = replacement.find(
      (segment) => segment.startMs === Math.round(playheadMs),
    );
    commitEdit((current) => ({
      ...current,
      layoutSegments:
        splitLayoutSegment(
          Array.isArray(current.layoutSegments) && current.layoutSegments.length
            ? current.layoutSegments
            : createLayoutSegments(durationMs),
          selectedLayoutSegmentId,
          playheadMs,
        ) || current.layoutSegments,
    }));
    setSelectedLayoutSegmentId(nextSegment?.id || selectedLayoutSegmentId);
  };
  const updateSelectedLayout = (changes) => {
    if (!selectedLayoutSegmentId) return;
    commitEdit((current) => ({
      ...current,
      layoutSegments: updateLayoutSegment(
        Array.isArray(current.layoutSegments) && current.layoutSegments.length
          ? current.layoutSegments
          : createLayoutSegments(durationMs),
        selectedLayoutSegmentId,
        changes,
      ),
    }));
  };
  const toggleFaceTracking = async (enabled) => {
    const segment = selectedLayoutSegment;
    if (!segment || segment.format !== "standard") return;
    if (enabled && faceTrackingStatus[segment.id]?.status === "pending") return;
    const segmentId = segment.id;
    const segmentDurationMs = Math.max(1, segment.endMs - segment.startMs);
    if (!enabled) {
      updateSelectedLayout({ face_tracking_enabled: false });
      setFaceTrackingStatus((current) => ({
        ...current,
        [segmentId]: { status: "off" },
      }));
      return;
    }

    updateSelectedLayout({ face_tracking_enabled: true });
    const cached = normalizeFaceTrackingCache(segment.face_tracking_cache, {
      durationMs: segmentDurationMs,
    });
    if (cached) {
      setFaceTrackingStatus((current) => ({
        ...current,
        [segmentId]: { status: "ready" },
      }));
      return;
    }
    if (!onFaceTracking) {
      setFaceTrackingStatus((current) => ({
        ...current,
        [segmentId]: {
          status: "error",
          message: "Face tracking is unavailable for this editor source.",
        },
      }));
      setError("Face tracking is unavailable for this editor source.");
      return;
    }
    setFaceTrackingStatus((current) => ({
      ...current,
      [segmentId]: { status: "pending" },
    }));
    try {
      const response = await onFaceTracking(segment);
      const cache = normalizeFaceTrackingCache(response, {
        durationMs: segmentDurationMs,
      });
      if (!cache) throw new Error("Face tracking returned an invalid cache.");
      commitEdit((current) => {
        const currentSegment = (current.layoutSegments || []).find(
          (item) => item.id === segmentId,
        );
        if (
          !currentSegment ||
          currentSegment.format !== "standard" ||
          currentSegment.startMs !== segment.startMs ||
          currentSegment.endMs !== segment.endMs
        )
          return current;
        return {
          ...current,
          layoutSegments: updateLayoutSegment(
            Array.isArray(current.layoutSegments) &&
              current.layoutSegments.length
              ? current.layoutSegments
              : createLayoutSegments(durationMs),
            segmentId,
            {
              face_tracking_enabled:
                currentSegment.face_tracking_enabled === true,
              face_tracking_cache: cache,
            },
          ),
        };
      });
      setFaceTrackingStatus((current) => ({
        ...current,
        [segmentId]: { status: "ready" },
      }));
    } catch (trackingError) {
      const message =
        trackingError?.message || "Face tracking analysis failed.";
      setFaceTrackingStatus((current) => ({
        ...current,
        [segmentId]: { status: "error", message },
      }));
      setError(message);
    }
  };
  const beginTimelineEdit = () => {
    timelineDragRef.current = { recorded: false };
  };
  const endTimelineEdit = () => {
    timelineDragRef.current = null;
  };
  const handleTimelineChange = (cue, type) => {
    const transaction = timelineDragRef.current;
    const recordAction = Boolean(transaction && !transaction.recorded);
    if (transaction) transaction.recorded = true;
    const options = transaction
      ? { coalesce: true, transaction, recordAction }
      : {};
    return type === "hook"
      ? updateHook(cue, options)
      : updateSubtitle(cue, options);
  };
  const handleTimelineGroupChange = (cues, type) => {
    if (type !== "subtitle") return;
    const transaction = timelineDragRef.current;
    const recordAction = Boolean(transaction && !transaction.recorded);
    if (transaction) transaction.recorded = true;
    const options = transaction
      ? { coalesce: true, transaction, recordAction }
      : {};
    return updateSubtitleGroup(cues, options);
  };

  const handleLayoutResizeStart = (event) => {
    const workspace = workspaceRef.current;
    const bounds = workspace?.getBoundingClientRect();
    if (!bounds) return;
    const workspaceHeight = bounds.height || 800;
    layoutResizeRef.current = {
      startY: Number.isFinite(event.clientY) ? event.clientY : 0,
      startHeight: timelineHeight ?? workspaceHeight * 0.4,
      workspaceHeight,
    };
    event.currentTarget.setPointerCapture?.(event.pointerId);
    event.preventDefault();
  };

  const handleLayoutResizeMove = (event) => {
    const resize = layoutResizeRef.current;
    if (!resize) return;
    const minHeight = Math.min(
      MIN_TIMELINE_HEIGHT,
      Math.max(160, resize.workspaceHeight * 0.45),
    );
    const maxHeight = Math.max(
      minHeight,
      resize.workspaceHeight - MIN_PREVIEW_HEIGHT,
    );
    const currentY = Number.isFinite(event.clientY)
      ? event.clientY
      : resize.startY;
    const deltaY = currentY - resize.startY;
    setTimelineHeight(
      Math.round(clamp(resize.startHeight - deltaY, minHeight, maxHeight)),
    );
  };

  const handleLayoutResizeEnd = () => {
    layoutResizeRef.current = null;
  };

  const handleLayoutResizeKeyDown = (event) => {
    if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const bounds = workspaceRef.current?.getBoundingClientRect();
    const workspaceHeight = bounds?.height || 800;
    const minHeight = Math.min(
      MIN_TIMELINE_HEIGHT,
      Math.max(160, workspaceHeight * 0.45),
    );
    const maxHeight = Math.max(minHeight, workspaceHeight - MIN_PREVIEW_HEIGHT);
    const currentHeight = timelineHeight ?? workspaceHeight * 0.4;
    const nextHeight =
      event.key === "Home"
        ? minHeight
        : event.key === "End"
          ? maxHeight
          : currentHeight + (event.key === "ArrowUp" ? 32 : -32);
    setTimelineHeight(Math.round(clamp(nextHeight, minHeight, maxHeight)));
  };

  const handleInspectorResizeStart = (event) => {
    inspectorResizeRef.current = {
      startX: Number.isFinite(event.clientX) ? event.clientX : 0,
      startWidth: inspectorWidth ?? DEFAULT_INSPECTOR_WIDTH,
    };
    event.currentTarget.setPointerCapture?.(event.pointerId);
    event.preventDefault();
  };

  const handleInspectorResizeMove = (event) => {
    const resize = inspectorResizeRef.current;
    if (!resize) return;
    const currentX = Number.isFinite(event.clientX)
      ? event.clientX
      : resize.startX;
    const workspaceWidth = workspaceRef.current?.getBoundingClientRect().width;
    const maxWidth = Math.min(
      MAX_INSPECTOR_WIDTH,
      Math.max(
        MIN_INSPECTOR_WIDTH,
        (workspaceWidth || 1280) - MIN_PREVIEW_HEIGHT - 220,
      ),
    );
    setInspectorWidth(
      Math.round(
        clamp(
          resize.startWidth + currentX - resize.startX,
          MIN_INSPECTOR_WIDTH,
          maxWidth,
        ),
      ),
    );
  };

  const handleInspectorResizeEnd = () => {
    inspectorResizeRef.current = null;
  };

  const handleInspectorResizeKeyDown = (event) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const workspaceWidth = workspaceRef.current?.getBoundingClientRect().width;
    const maxWidth = Math.min(
      MAX_INSPECTOR_WIDTH,
      Math.max(
        MIN_INSPECTOR_WIDTH,
        (workspaceWidth || 1280) - MIN_PREVIEW_HEIGHT - 220,
      ),
    );
    const currentWidth = inspectorWidth ?? DEFAULT_INSPECTOR_WIDTH;
    const nextWidth =
      event.key === "Home"
        ? MIN_INSPECTOR_WIDTH
        : event.key === "End"
          ? maxWidth
          : currentWidth + (event.key === "ArrowRight" ? 32 : -32);
    setInspectorWidth(
      Math.round(clamp(nextWidth, MIN_INSPECTOR_WIDTH, maxWidth)),
    );
  };

  const importSubtitleFile = async (file) => {
    if (!file) return;
    try {
      if (
        subtitleCues.length &&
        !window.confirm("Replace the current subtitle track?")
      )
        return;
      const importedCues = parseSubtitleFile(file.name, await file.text(), {
        playbackStartMs,
        durationMs,
      });
      setCensorReview(null);
      commitEdit((current) => ({
        ...current,
        subtitleCues: importedCues,
        subtitleLanguage: "en",
        subtitleReactions: [],
        subtitleCensors: [],
      }));
      setPendingSubtitle(null);
      if (subtitleInputRef.current) subtitleInputRef.current.value = "";
      setSelected(null);
      setSelectedCueIds([]);
      subtitleSelectionAnchorRef.current = null;
      setError("");
    } catch (importError) {
      setError(importError.message || "Could not import subtitles.");
    }
  };

  const handleTranscriptionLanguageChange = (event) => {
    setTranscriptionLanguage(setLocalTranscriptionLanguage(event.target.value));
  };

  const generateSubtitles = async () => {
    if (
      subtitleCues.length &&
      !window.confirm("Replace the current subtitle track?")
    )
      return;
    setGeneratingSubtitles(true);
    setError("");
    try {
      const headers = {
        ...getLocalAiHeaders(),
        "X-AI-Transcription-Language": transcriptionLanguage,
      };
      let response;
      if (videoFile) {
        const formData = new FormData();
        formData.append("file", videoFile, videoFile.name);
        response = await fetch(getApiUrl("/api/local-editor/transcribe"), {
          method: "POST",
          headers,
          body: formData,
        });
      } else if (hasFullProjectSource) {
        response = await fetch(
          getApiUrl(
            `/api/projects/${encodeURIComponent(initialProjectId)}/source-transcript/transcribe`,
          ),
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              ...headers,
            },
            body: JSON.stringify({}),
          },
        );
      } else if (hasProjectClipSource) {
        response = await fetch(
          getApiUrl(
            `/api/projects/${encodeURIComponent(initialProjectId)}/clips/${projectClipIndex}/transcribe`,
          ),
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              ...headers,
            },
            body: JSON.stringify({}),
          },
        );
      } else {
        throw new Error("Choose a video before generating subtitles.");
      }
      const payload = await response.json().catch(() => ({}));
      if (!response.ok)
        throw new Error(payload.detail || "Could not generate subtitles.");
      const generatedCues = normalizeGeneratedCues(
        payload.captions?.length ? payload.captions : payload.segments,
        durationMs,
      );
      if (!generatedCues.length)
        throw new Error("No speech was detected in this video.");
      setCensorReview(null);
      commitEdit((current) => ({
        ...current,
        subtitleCues: generatedCues,
        subtitleLanguage:
          transcriptionLanguage !== "auto"
            ? transcriptionLanguage
            : String(payload.language || "und").toLowerCase(),
        subtitleReactions: [],
        subtitleCensors: [],
      }));
      setSelected(null);
      setSelectedCueIds([]);
      subtitleSelectionAnchorRef.current = null;
    } catch (generationError) {
      setError(generationError.message || "Could not generate subtitles.");
    } finally {
      setGeneratingSubtitles(false);
    }
  };

  const suggestReactions = async () => {
    const requestCues = reactionRequestCues(subtitleCues);
    if (!requestCues.length || generatingReactions) return;
    setGeneratingReactions(true);
    setReactionError("");
    try {
      const response = await fetch(
        getApiUrl("/api/local-editor/subtitle-reactions"),
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...getLocalAiHeaders(),
          },
          body: JSON.stringify({
            track_id: activeSubtitleTrackId,
            cues: requestCues,
          }),
        },
      );
      const payload = await response.json().catch(() => ({}));
      if (!response.ok)
        throw new Error(
          payload.detail || "Could not suggest subtitle reactions.",
        );
      const pending = (
        Array.isArray(payload.reactions) ? payload.reactions : []
      ).flatMap((reaction) => {
        const cue = subtitleCues[Number(reaction?.cueIndex)];
        return cue
          ? [
              {
                ...reaction,
                startMs: Number(cue.startMs),
                endMs: Number(cue.endMs),
              },
            ]
          : [];
      });
      const suggestions = makePendingReactionReview(pending, subtitleCues);
      if (!suggestions.length)
        throw new Error("No usable subtitle reactions were suggested.");
      setEditingAppliedReactions(false);
      setReactionReview(suggestions);
      setReactionReviewStyle(
        normalizeSubtitleReactionStyle(subtitleReactionStyle),
      );
    } catch (suggestionError) {
      setReactionError(
        suggestionError.message || "Could not suggest subtitle reactions.",
      );
    } finally {
      setGeneratingReactions(false);
    }
  };

  const editAppliedReactions = () => {
    const applied = makePendingReactionReview(subtitleReactions, subtitleCues);
    if (!applied.length) return;
    setEditingAppliedReactions(true);
    setReactionReview(applied);
    setReactionReviewStyle(
      normalizeSubtitleReactionStyle(subtitleReactionStyle),
    );
    setReactionError("");
  };

  const detectAndCensorSubtitles = async () => {
    const language = String(subtitleLanguage || "auto").toLowerCase();
    const requestCues = buildCensorRequestCues(subtitleCues, language);
    if (!requestCues.length || generatingCensors) return;
    const requestContext = {
      trackId: activeSubtitleTrackId,
      projectId: initialProjectId,
      clipIndex: initialClipIndex,
    };
    setGeneratingCensors(true);
    setCensorError("");
    setCensorReview(null);
    try {
      const response = await fetch(
        getApiUrl("/api/local-editor/censor-detections"),
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...getLocalAiHeaders(),
          },
          body: JSON.stringify({
            track_id: activeSubtitleTrackId,
            language,
            cues: requestCues,
          }),
        },
      );
      const payload = await response.json().catch(() => ({}));
      if (!response.ok)
        throw new Error(payload.detail || "Could not analyze subtitles.");
      const currentState = editHistoryRef.current.present;
      if (
        JSON.stringify(currentState.subtitleCues) !==
          JSON.stringify(subtitleCues) ||
        JSON.stringify(currentState.subtitleCensors) !==
          JSON.stringify(subtitleCensors) ||
        JSON.stringify(censorContextRef.current) !==
          JSON.stringify(requestContext)
      ) {
        setCensorError(
          "Subtitles changed while the safety check was running. Run it again.",
        );
        return;
      }
      const detections = normalizeCensorDetections(
        subtitleCues,
        payload.detections,
        language,
      );
      if (!detections.length) {
        setCensorError("No potential NSFW subtitle words were found.");
        return;
      }
      const automatic = detections.filter(
        (detection) =>
          detection.confidence >= CENSOR_CONFIDENCE_THRESHOLD &&
          detection.hasWordTiming,
      );
      const review = detections.filter(
        (detection) => !automatic.includes(detection),
      );
      const baseCues = subtitleCues;
      const baseCensors = subtitleCensors;
      let expectedCues = baseCues;
      let expectedCensors = baseCensors;
      if (automatic.length) {
        const applied = applyCensorCandidates(
          baseCues,
          baseCensors,
          automatic,
          { soundId: censorSoundId, language },
        );
        expectedCues = applied.subtitleCues;
        expectedCensors = applied.subtitleCensors;
        commitEdit((current) => ({
          ...current,
          subtitleCues: applied.subtitleCues,
          subtitleCensors: applied.subtitleCensors,
        }));
      }
      setCensorReview(
        review.length
          ? {
              pending: review,
              accepted: automatic,
              baseCues,
              baseCensors,
              expectedCues,
              expectedCensors,
              language,
            }
          : null,
      );
      setCensorError(
        automatic.length
          ? `Censored ${automatic.length} high-confidence match${automatic.length === 1 ? "" : "es"}.`
          : "Review the possible matches below.",
      );
    } catch (detectionError) {
      setCensorError(detectionError.message || "Could not analyze subtitles.");
    } finally {
      setGeneratingCensors(false);
    }
  };

  const resolveCensorReview = (candidate, wholeCue = false) => {
    if (!censorReview) return;
    if (
      JSON.stringify(editHistory.present.subtitleCues) !==
        JSON.stringify(censorReview.expectedCues) ||
      JSON.stringify(editHistory.present.subtitleCensors) !==
        JSON.stringify(censorReview.expectedCensors)
    ) {
      setCensorReview(null);
      setCensorError(
        "Subtitles changed during review. Run the safety check again.",
      );
      return;
    }
    const accepted = [
      ...censorReview.accepted,
      ...(wholeCue ? [{ ...candidate, wholeCue: true }] : [candidate]),
    ];
    const pending = censorReview.pending.filter(
      (item) => item.id !== candidate.id,
    );
    const applied = applyCensorCandidates(
      censorReview.baseCues,
      censorReview.baseCensors,
      accepted,
      {
        soundId: censorSoundId,
        wholeCueIds: accepted
          .filter((item) => item.wholeCue)
          .map((item) => item.id),
        language: censorReview.language,
      },
    );
    commitEdit((current) => ({
      ...current,
      subtitleCues: applied.subtitleCues,
      subtitleCensors: applied.subtitleCensors,
    }));
    setCensorReview(
      pending.length
        ? {
            ...censorReview,
            pending,
            accepted,
            expectedCues: applied.subtitleCues,
            expectedCensors: applied.subtitleCensors,
          }
        : null,
    );
    setCensorError("");
  };

  const skipCensorReview = (candidateId) => {
    if (!censorReview) return;
    const pending = censorReview.pending.filter(
      (candidate) => candidate.id !== candidateId,
    );
    setCensorReview(pending.length ? { ...censorReview, pending } : null);
  };

  const applyReactionReview = (approved, style) => {
    commitEdit((current) => ({
      ...current,
      subtitleReactions: normalizeSubtitleReactions(approved),
      subtitleReactionStyle: normalizeSubtitleReactionStyle(style),
    }));
    setReactionReview(null);
    setEditingAppliedReactions(false);
    setReactionError("");
  };

  const handleImport = () => {
    if (pendingSubtitle) {
      importSubtitleFile(pendingSubtitle);
      return;
    }
    subtitleInputRef.current?.click();
  };

  const translateSubtitles = async () => {
    if (!subtitleCues.length || translatingSubtitles) return;
    const sourceLanguage = String(subtitleLanguage || "en").toLowerCase();
    const targetLanguage = String(translationTarget || "").toLowerCase();
    const managedTracks =
      Array.isArray(subtitleTracks) &&
      typeof onSubtitleTrackCreate === "function";
    const existingTargetTrack = managedTracks
      ? subtitleTracks.find(
          (track) =>
            String(track?.language || "").toLowerCase() === targetLanguage &&
            track.id !== activeSubtitleTrackId,
        )
      : null;
    if (!targetLanguage || targetLanguage === sourceLanguage) {
      setError("Choose a target language different from the source language.");
      return;
    }
    if (
      existingTargetTrack &&
      !window.confirm(
        `Replace the existing ${SUBTITLE_LANGUAGES[targetLanguage] || targetLanguage} subtitle track?`,
      )
    )
      return;
    setTranslatingSubtitles(true);
    setError("");
    try {
      const sourceCues = subtitleCues.map(({ id, text, startMs, endMs }) => ({
        id,
        text,
        startMs,
        endMs,
      }));
      const response = await fetch(getApiUrl("/api/local-editor/translate"), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...translation.headers(),
        },
        body: JSON.stringify({
          target_language: targetLanguage,
          source_track_id: activeSubtitleTrackId || "original",
          tracks: [
            {
              id: activeSubtitleTrackId || "original",
              language: sourceLanguage,
              cues: sourceCues,
            },
          ],
        }),
      });
      let statusPayload = await response.json().catch(() => ({}));
      if (!response.ok)
        throw new Error(statusPayload.detail || "Subtitle translation failed.");
      const translationId = statusPayload.translationId;
      if (!translationId)
        throw new Error("Translation service did not return a job id.");
      while (!["done", "error", "failed"].includes(statusPayload.status)) {
        await sleep(500);
        const statusResponse = await fetch(
          getApiUrl(`/api/translation/${translationId}`),
        );
        statusPayload = await statusResponse.json().catch(() => ({}));
        if (!statusResponse.ok)
          throw new Error(
            statusPayload.detail || "Unable to read translation status.",
          );
      }
      if (statusPayload.status !== "done")
        throw new Error(statusPayload.error || "Subtitle translation failed.");
      const translatedCues = statusPayload.track?.cues;
      if (
        !Array.isArray(translatedCues) ||
        translatedCues.length !== sourceCues.length
      )
        throw new Error("Translation returned an invalid subtitle track.");
      // Estimated word captions are available for opt-in timing, not a mode selection.
      const targetTiming = normalizeSubtitleTimingMode(
        existingTargetTrack?.subtitle_timing_mode,
        existingTargetTrack?.use_word_level_subtitle_timing === true,
      );
      const singleWord = targetTiming === SUBTITLE_TIMING_MODES.SINGLE_WORD;
      const translatedTrack = {
        id: existingTargetTrack?.id || `translation-${targetLanguage}`,
        language: targetLanguage,
        label: `${SUBTITLE_LANGUAGES[targetLanguage] || targetLanguage} translation`,
        origin: "translation",
        cues: sourceCues.map((cue, index) => {
          const translatedCue = translatedCues[index];
          const translated = {
            ...cue,
            text: String(translatedCue?.text || "").trim(),
            label: String(translatedCue?.text || "").trim(),
          };
          if (Array.isArray(translatedCue?.captions)) {
            const captions = translatedCue.captions.flatMap((caption) => {
              const text = String(caption?.text || "").trim();
              const startMs = Number(caption?.startMs);
              const endMs = Number(caption?.endMs);
              return text &&
                Number.isFinite(startMs) &&
                Number.isFinite(endMs) &&
                endMs > startMs
                ? [{ text, startMs, endMs }]
                : [];
            });
            if (captions.length) translated.captions = captions;
            else delete translated.captions;
          } else {
            delete translated.captions;
          }
          return translated;
        }),
        style: {
          ...subtitleStyle,
          displayMode: singleWord ? "single-word" : "phrase",
        },
        reactions: [],
        reactionStyle: DEFAULT_SUBTITLE_REACTION_STYLE,
        subtitle_timing_mode: targetTiming,
        use_word_level_subtitle_timing: singleWord,
      };
      if (managedTracks) {
        onSubtitleTrackCreate(translatedTrack);
      } else {
        setCensorReview(null);
        commitEdit((current) => ({
          ...current,
          subtitleLanguage: targetLanguage,
          subtitleCues: translatedTrack.cues,
          subtitleTimingMode: targetTiming,
          useWordLevelSubtitleTiming: singleWord,
          subtitleStyle: translatedTrack.style,
          subtitleCensors: [],
        }));
      }
      setSelected(null);
    } catch (translationError) {
      setError(translationError.message || "Subtitle translation failed.");
    } finally {
      setTranslatingSubtitles(false);
    }
  };

  const addHook = () => {
    if (hook && !window.confirm("Replace the current viral hook?")) return;
    const { durationMs: hookDurationMs, ...hookDefaults } =
      editorPreferencesRef.current.hookDefaults;
    const nextHook = {
      id: "hook",
      text: "Your viral hook",
      startMs: 0,
      endMs: Math.min(hookDurationMs, durationMs),
      ...hookDefaults,
    };
    rememberEditorSettings({
      ...editHistoryRef.current.present,
      hook: nextHook,
    });
    commitEdit((current) => ({ ...current, hook: nextHook }));
    setSelected({ id: "hook", type: "hook" });
    setHookOpen(true);
  };

  const removeHook = () => {
    if (!hook || !window.confirm("Remove viral hook?")) return;
    commitEdit((current) => ({ ...current, hook: null }));
    setSelected((current) => (current?.type === "hook" ? null : current));
  };

  const removeSubtitles = () => {
    if (!window.confirm("Remove all subtitles?")) return;
    setCensorReview(null);
    commitEdit((current) => ({
      ...current,
      subtitleCues: [],
      subtitleStyle: DEFAULT_SUBTITLE_STYLE,
      subtitleLanguage: "en",
      subtitleReactions: [],
      subtitleReactionStyle: DEFAULT_SUBTITLE_REACTION_STYLE,
      subtitleCensors: [],
    }));
    setSelected((current) => (current?.type === "subtitle" ? null : current));
    setSelectedCueIds([]);
    subtitleSelectionAnchorRef.current = null;
    setEditingSubtitle(null);
  };

  const cleanSubtitleDots = () => {
    if (!subtitleCues.length) return;
    commitEdit((current) => ({
      ...current,
      subtitleCues: current.subtitleCues.map(cleanSubtitleCue),
    }));
  };

  const addSubtitleCue = () => {
    const nextCue = clampCue(
      createSubtitleCue({
        playheadMs,
        durationMs,
        existingIds: subtitleCues.map((cue) => cue.id),
      }),
      durationMs,
    );
    commitEdit((current) => ({
      ...current,
      subtitleCues: [...current.subtitleCues, nextCue],
    }));
    setSelected({ id: nextCue.id, type: "subtitle" });
    setSelectedCueIds([nextCue.id]);
    subtitleSelectionAnchorRef.current = nextCue.id;
    setEditingSubtitle(nextCue);
  };

  const addMarker = () => {
    const markerId = `marker-${Date.now()}-${markers.length}`;
    commitEdit((current) => ({
      ...current,
      markers: [
        ...(Array.isArray(current.markers) ? current.markers : []),
        {
          id: markerId,
          timeMs: clamp(playheadMs, 0, durationMs),
          label: "",
        },
      ],
    }));
    setSelectedMarkerId(markerId);
  };

  const removeMarker = (markerId) => {
    if (!markerId) return;
    commitEdit((current) => ({
      ...current,
      markers: (current.markers || []).filter(
        (marker) => marker.id !== markerId,
      ),
    }));
    setSelectedMarkerId(null);
  };

  const moveMarker = (markerId, markerTimeMs) => {
    const nextTimeMs = clamp(markerTimeMs, 0, durationMs);
    commitEdit((current) => {
      const currentMarkers = Array.isArray(current.markers)
        ? current.markers
        : [];
      if (!currentMarkers.some((marker) => marker.id === markerId))
        return current;
      return {
        ...current,
        markers: currentMarkers.map((marker) =>
          marker.id === markerId ? { ...marker, timeMs: nextTimeMs } : marker,
        ),
      };
    });
    handleSeek(nextTimeMs);
    setSelectedMarkerId(markerId);
  };

  const selectMarker = (markerId, markerTimeMs) => {
    setSelectedMarkerId(markerId);
    setSelectedLayoutSegmentId(null);
    setSelected(null);
    handleSeek(markerTimeMs);
  };

  const activeMarker =
    markers.find(
      (marker) => Math.abs(Number(marker.timeMs) - playheadMs) <= 1,
    ) || null;

  const toggleMarker = () => {
    if (activeMarker) {
      removeMarker(activeMarker.id);
      return;
    }
    addMarker();
  };

  const handleTimelineKeyDown = (event) => {
    if (["INPUT", "TEXTAREA", "SELECT"].includes(event.target.tagName)) return;
    const key = event.key.toLowerCase();
    if ((event.ctrlKey || event.metaKey) && key === "b") {
      event.preventDefault();
      if (selectedLayoutSegmentId) splitLayoutAtPlayhead();
      else applyCueAction("split");
      return;
    }
    if (!event.ctrlKey && !event.metaKey && key === "q") {
      event.preventDefault();
      applyCueAction("delete-left");
      return;
    }
    if (!event.ctrlKey && !event.metaKey && key === "w") {
      event.preventDefault();
      applyCueAction("delete-right");
      return;
    }
    if (event.key === "Delete" || event.key === "Backspace") {
      if (!selectedMarkerId) return;
      event.preventDefault();
      removeMarker(selectedMarkerId);
      return;
    }
    if (key !== "m") return;
    event.preventDefault();
    toggleMarker();
  };

  const removeSubtitleCue = (id) => {
    if (!window.confirm("Remove this subtitle cue?")) return;
    commitEdit((current) => ({
      ...current,
      subtitleCues: current.subtitleCues.filter((cue) => cue.id !== id),
    }));
    setSelected((current) =>
      current?.id === id && current.type === "subtitle" ? null : current,
    );
    setSelectedCueIds((current) => current.filter((cueId) => cueId !== id));
    if (subtitleSelectionAnchorRef.current === id)
      subtitleSelectionAnchorRef.current = null;
    setEditingSubtitle((current) => (current?.id === id ? null : current));
  };

  const removeSelectedTimelineItem = () => {
    if (selected?.type === "hook") {
      removeHook();
      return;
    }
    if (selected?.type === "subtitle") removeSubtitleCue(selected.id);
  };

  const applyCueAction = (action) => {
    if (!selectedSubtitleCueIsEditable) return;
    const cueId = selected.id;
    const currentCue = subtitleCues.find((cue) => cue.id === cueId);
    if (!currentCue) return;

    if (action === "split") {
      const replacement = splitCue(
        currentCue,
        playheadMs,
        subtitleCues.map((cue) => cue.id),
      );
      if (!replacement) return;
      commitEdit((current) => ({
        ...current,
        subtitleCues: current.subtitleCues.flatMap((cue) =>
          cue.id === cueId ? replacement : [cue],
        ),
      }));
      setSelected({ id: replacement[1].id, type: "subtitle" });
      setSelectedCueIds([replacement[1].id]);
      subtitleSelectionAnchorRef.current = replacement[1].id;
      return;
    }

    const nextCue =
      action === "delete-left"
        ? trimCueLeft(currentCue, playheadMs)
        : trimCueRight(currentCue, playheadMs);
    if (!nextCue) return;
    commitEdit((current) => ({
      ...current,
      subtitleCues: current.subtitleCues.map((cue) =>
        cue.id === cueId ? nextCue : cue,
      ),
    }));
  };

  const handleSeek = (nextMs) => {
    const clampedMs = clamp(nextMs, 0, durationMs);
    previewAudioTimeRef.current = clampedMs;
    if (videoRef.current) {
      videoRef.current.volume = subtitleCensors.some(
        (censor) => clampedMs >= censor.startMs && clampedMs < censor.endMs,
      )
        ? 0
        : 1;
    }
    const markerAtPlayhead = markers.find(
      (marker) => Math.abs(Number(marker.timeMs) - clampedMs) <= 1,
    );
    remotionPlayheadRef.current = clampedMs;
    remotionNativeClockActiveRef.current = false;
    if (remotionMediaPlayheadTimerRef.current) {
      window.clearTimeout(remotionMediaPlayheadTimerRef.current);
      remotionMediaPlayheadTimerRef.current = null;
    }
    setSelectedMarkerId(markerAtPlayhead?.id || null);
    seekTo(clampedMs);
    if (remotionPlayerRef.current) {
      remotionPlayerRef.current.seekTo?.(
        Math.round((clampedMs / 1000) * remotionFps),
      );
      return;
    }
    if (videoRef.current)
      videoRef.current.currentTime =
        clipTimeToSourceTime(clampedMs, playbackStartMs, durationMs) / 1000;
  };

  const handleVideoTimeUpdate = (event) => {
    const sourceMs = event.currentTarget.currentTime * 1000;
    if (sourceMs < playbackStartMs) {
      event.currentTarget.currentTime = playbackStartMs / 1000;
      previewAudioTimeRef.current = 0;
      setPlayheadMs(0);
      return;
    }
    const nextMs = sourceTimeToClipTime(sourceMs, playbackStartMs, durationMs);
    const activeCensor = subtitleCensors.find(
      (censor) => nextMs >= censor.startMs && nextMs < censor.endMs,
    );
    event.currentTarget.volume = activeCensor ? 0 : 1;
    if (sourceMs >= playbackStartMs + durationMs) {
      if (isLooping) {
        event.currentTarget.currentTime = playbackStartMs / 1000;
        previewAudioTimeRef.current = 0;
        seekTo(0);
        return;
      }
      event.currentTarget.pause();
      event.currentTarget.currentTime =
        clipTimeToSourceTime(durationMs, playbackStartMs, durationMs) / 1000;
      setPlayheadMs(durationMs);
      setIsPlaying(false);
      return;
    }
    const loopCue = loopSegment
      ? selected?.type === "subtitle"
        ? subtitleCues.find((cue) => cue.id === selected.id)
        : activeCueAt(subtitleCues, playheadMs)
      : null;
    if (loopCue && nextMs >= loopCue.endMs) {
      event.currentTarget.currentTime =
        clipTimeToSourceTime(loopCue.startMs, playbackStartMs, durationMs) /
        1000;
      previewAudioTimeRef.current = loopCue.startMs;
      seekTo(loopCue.startMs);
      return;
    }
    setPlayheadMs(nextMs);
  };

  const seekBy = (deltaMs) => {
    handleSeek(playheadMs + deltaMs);
  };

  const seekByFrame = (direction) => {
    seekBy((Number(direction) || 0) * (1000 / remotionFps));
  };

  const togglePlayback = async (event) => {
    const remotionPlayer = remotionPlayerRef.current;
    if (remotionPlayer) {
      if (isPlaying) {
        remotionPlayer.pause?.();
        setIsPlaying(false);
      } else {
        try {
          await remotionPlayer.play?.(event);
          setIsPlaying(true);
        } catch (playError) {
          setError(playError.message || "Could not play project video.");
        }
      }
      return;
    }
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      try {
        await video.play();
        setIsPlaying(true);
      } catch (playError) {
        setError(playError.message || "Could not play local video.");
      }
    } else {
      video.pause();
      setIsPlaying(false);
    }
  };

  const stopVideo = () => {
    if (remotionPlayerRef.current) {
      remotionNativeClockActiveRef.current = false;
      remotionPlayerRef.current.pause?.();
      remotionPlayerRef.current.seekTo?.(0);
      seekTo(0);
      setIsPlaying(false);
      return;
    }
    const video = videoRef.current;
    if (!video) return;
    video.pause();
    video.currentTime = playbackStartMs / 1000;
    seekTo(0);
    setIsPlaying(false);
  };

  const toggleLoop = () => {
    const nextLooping = !isLooping;
    setIsLooping(nextLooping);
    if (videoRef.current) videoRef.current.loop = nextLooping;
  };

  const toggleMute = () => {
    const nextMuted = !isMuted;
    setIsMuted(nextMuted);
    rememberToolbarPreference("isMuted", nextMuted);
    if (remotionPlayerRef.current) {
      if (nextMuted) remotionPlayerRef.current.mute?.();
      else remotionPlayerRef.current.unmute?.();
    } else if (videoRef.current) videoRef.current.muted = nextMuted;
  };

  const handlePlayerKeyDown = (event) => {
    if (event.defaultPrevented || event.target.isContentEditable) return;
    if (
      ["INPUT", "TEXTAREA", "SELECT", "BUTTON"].includes(event.target.tagName)
    )
      return;
    const key = event.key.toLowerCase();
    if (event.key === " " || key === "k") {
      event.preventDefault();
      togglePlayback(event);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      seekByFrame(-1);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      seekByFrame(1);
    } else if (event.key === "Home") {
      event.preventDefault();
      handleSeek(0);
    } else if (event.key === "End") {
      event.preventDefault();
      handleSeek(durationMs);
    } else if (key === "m") {
      event.preventDefault();
      toggleMute();
    } else if (key === "f") {
      event.preventDefault();
      toggleFullscreen();
    }
  };

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen?.();
      } else if (playerRef.current?.requestFullscreen) {
        await playerRef.current.requestFullscreen();
      } else {
        setError("Fullscreen is not supported by this browser.");
      }
    } catch (fullscreenError) {
      setError(fullscreenError.message || "Could not open fullscreen mode.");
    }
  };

  const changeAspectRatio = (value) => {
    const nextAspectRatio = normalizeAspectRatio(value);
    rememberToolbarPreference("aspectRatio", nextAspectRatio);
    commitEdit((current) => {
      const currentAspectRatio = normalizeAspectRatio(current.aspectRatio);
      if (nextAspectRatio === currentAspectRatio) return current;

      const fromDimensions = resolveAspectRatioDimensions(
        currentAspectRatio,
        sourceWidth,
        sourceHeight,
      );
      const toDimensions = resolveAspectRatioDimensions(
        nextAspectRatio,
        sourceWidth,
        sourceHeight,
      );
      const remapPosition = (item, getCoordinates) => {
        if (!item || item.position !== "custom") return item;
        const coordinates = getCoordinates(
          item,
          fromDimensions.width,
          fromDimensions.height,
        );
        return {
          ...item,
          positionX: scaleCanvasCoordinate(
            coordinates.x,
            fromDimensions.width,
            toDimensions.width,
          ),
          positionY: scaleCanvasCoordinate(
            coordinates.y,
            fromDimensions.height,
            toDimensions.height,
          ),
        };
      };

      return {
        ...current,
        aspectRatio: nextAspectRatio,
        subtitleStyle: remapPosition(
          current.subtitleStyle,
          getSubtitlePositionCoordinates,
        ),
        hook: remapPosition(current.hook, getHookPositionCoordinates),
      };
    });
  };
  aspectRatioControlRef.current = changeAspectRatio;

  useEffect(() => {
    if (!onEditorControlsReady) return undefined;
    onEditorControlsReady({
      setAspectRatio: (value) => aspectRatioControlRef.current?.(value),
    });
    return () => onEditorControlsReady(null);
  }, [onEditorControlsReady]);

  const exportSubtitles = () => {
    const exportCues = subtitleCuesForExport(subtitleCues, {
      useWordLevelTiming:
        subtitleTimingMode === SUBTITLE_TIMING_MODES.SINGLE_WORD,
      timeOffsetMs: playbackStartMs,
    });
    downloadBlob(
      new Blob([serializeSrt(exportCues, { includeTimelineAnchor: true })], {
        type: "application/x-subrip",
      }),
      "openshorts-subtitles.srt",
    );
  };

  const exportVideo = async (target = "download") => {
    setBusy(true);
    setProgress(0);
    setError("");
    try {
      if (target === "source") {
        const { sendToStudio } = await import("../../studio");
        await sendToStudio(videoFile, videoFile.name);
        return;
      }
      const video = videoRef.current;
      const exportSourceWidth =
        Number(video?.videoWidth) ||
        sourceWidth ||
        Number(remotionPreviewProps?.width) ||
        Number(clipMetadata?.output_width);
      const exportSourceHeight =
        Number(video?.videoHeight) ||
        sourceHeight ||
        Number(remotionPreviewProps?.height) ||
        Number(clipMetadata?.output_height);
      if (!exportSourceWidth || !exportSourceHeight)
        throw new Error("Video metadata is not ready for export.");
      const cropForExport =
        videoViewMode === "fill" || (videoViewMode === "auto" && autoCrop);
      const exportDimensions = resolveAspectRatioDimensions(
        aspectRatio,
        exportSourceWidth,
        exportSourceHeight,
      );
      const projectSourceUrl =
        !videoFile && initialProjectId && initialClipIndex !== null
          ? clipMetadata?.video_url ||
            clipMetadata?.source_video_url ||
            clipMetadata?.original_video_url ||
            ""
          : "";
      const renderParams = {
        durationSeconds: durationMs / 1000,
        fps: 60,
        videoStartSeconds: projectSourceUrl
          ? resolveProjectExportStartSeconds(
              projectSourceUrl,
              clipMetadata?.start,
              remotionPreviewProps?.videoStartSeconds,
            )
          : 0,
        ...exportDimensions,
        videoFit: cropForExport ? "cover" : "contain",
        subtitleCues,
        useWordLevelSubtitleTiming:
          subtitleTimingMode === SUBTITLE_TIMING_MODES.SINGLE_WORD,
        subtitleTimingMode,
        subtitleStyle,
        subtitleReactions,
        subtitleReactionStyle,
        subtitleCensors,
        hook,
        layout: previewLayout,
        onProgress: setProgress,
      };
      const backendSourceParams = projectSourceUrl
        ? {
            sourceUrl: projectSourceUrl,
            jobId: initialProjectId,
            clipIndex: projectClipIndex,
          }
        : {};
      let outputUrl;
      if (onExport) {
        outputUrl = await onExport({
          onProgress: setProgress,
          videoFit: renderParams.videoFit,
        });
        if (!outputUrl) throw new Error("Export did not return a video URL.");
      } else if (subtitleCues.length) {
        outputUrl = await burnLocalEditorSubtitles({
          file: videoFile,
          ...backendSourceParams,
          ...renderParams,
        });
      } else {
        outputUrl = await renderLocalVideoOnBackend({
          file: videoFile,
          ...backendSourceParams,
          ...renderParams,
        });
      }
      setProgress(1);
      if (target === "studio") {
        const { sendToStudio } = await import("../../studio");
        await sendToStudio(
          outputUrl,
          (videoFile?.name || initialVideoName || "Clip") + " edit.mp4",
        );
      } else window.open(outputUrl, "_blank", "noopener,noreferrer");
    } catch (exportError) {
      setError(exportError.message || "Could not export this video locally.");
    } finally {
      setBusy(false);
    }
  };

  const startNewProject = () => {
    videoRestoreGenerationRef.current += 1;
    videoLoadStartedRef.current = true;
    activeProjectIdRef.current = null;
    activeProjectNameRef.current = "";
    setActiveProjectIdState(null);
    void setActiveProjectId(null);
    videoRef.current?.pause();
    if (videoRef.current) videoRef.current.loop = false;
    if (objectUrlRef.current && typeof URL.revokeObjectURL === "function")
      URL.revokeObjectURL(objectUrlRef.current);
    if (
      previewObjectUrlRef.current &&
      previewObjectUrlRef.current !== objectUrlRef.current &&
      typeof URL.revokeObjectURL === "function"
    )
      URL.revokeObjectURL(previewObjectUrlRef.current);
    objectUrlRef.current = "";
    previewObjectUrlRef.current = "";
    setVideoFile(null);
    setVideoUrl("");
    setPreviewVideoUrl("");
    setEditHistory(createEmptyEditorHistory(editorPreferencesRef.current));
    setCensorReview(null);
    setCensorError("");
    setSelected(null);
    setSelectedLayoutSegmentId(null);
    setPendingSubtitle(null);
    setProgress(0);
    resetPlayback();
    setLoopSegment(false);
    setFollowAudio(true);
    setError("");
  };

  const openSaveProjectDialog = () => {
    if (!videoFile) return;
    setProjectNameDraft(activeProjectNameRef.current || videoFile.name);
    setProjectStorageWarning("");
    setProjectSaveNotice("");
    setSaveProjectDialogOpen(true);
  };

  const saveProject = async () => {
    if (!videoFile) return;
    const name = projectNameDraft.trim();
    if (!name) return;
    try {
      const saved = activeProjectId
        ? await saveStoredProject(
            {
              id: activeProjectId,
              name,
              history: editHistoryRef.current,
              videoName: videoFile.name,
              durationMs,
            },
            videoFile,
          )
        : await createStoredProject({
            name,
            history: editHistoryRef.current,
            file: videoFile,
            durationMs,
          });
      if (!saved) {
        setProjectStorageWarning(
          "Could not save this project in browser storage. Your current edits are still available in memory.",
        );
        return;
      }
      activeProjectIdRef.current = saved.id;
      activeProjectNameRef.current = saved.name;
      setActiveProjectIdState(saved.id);
      await setActiveProjectId(saved.id);
      setProjectStorageWarning("");
      setProjectSaveNotice(`Saved “${saved.name}”`);
      setSaveProjectDialogOpen(false);
      await refreshProjects();
    } catch {
      setProjectStorageWarning(
        "Could not save this project in browser storage. Your current edits are still available in memory.",
      );
    }
  };

  const openProject = async (projectId) => {
    const stored = await loadStoredProject(projectId);
    if (!stored?.file) {
      setProjectStorageWarning(
        "This project video is unavailable in browser storage.",
      );
      return;
    }
    activeProjectIdRef.current = stored.project.id;
    activeProjectNameRef.current = stored.project.name;
    setActiveProjectIdState(stored.project.id);
    await setActiveProjectId(stored.project.id);
    setEditHistory(stored.project.history);
    setSelected(null);
    setSelectedLayoutSegmentId(null);
    loadVideo(stored.file, {
      persist: false,
      projectId: stored.project.id,
      restoredDurationMs: stored.project.durationMs,
    });
    setProjectsOpen(false);
    setProjectStorageWarning("");
  };

  const renameProject = async (project) => {
    const name = window.prompt("Project name", project.name)?.trim() || "";
    if (!name) return;
    const renamed = await renameStoredProject(project.id, name);
    if (!renamed) {
      setProjectStorageWarning(
        "Could not rename this project in browser storage.",
      );
      return;
    }
    if (project.id === activeProjectIdRef.current)
      activeProjectNameRef.current = renamed.name;
    await refreshProjects();
  };

  const deleteProject = async (projectId) => {
    const project = projects.find((item) => item.id === projectId);
    if (!project || !window.confirm(`Delete ${project.name}?`)) return;
    const deleted = await deleteStoredProject(projectId);
    if (!deleted) {
      setProjectStorageWarning(
        "Could not delete this project from browser storage.",
      );
      return;
    }
    if (projectId === activeProjectIdRef.current) startNewProject();
    await refreshProjects();
  };

  const openProjects = async () => {
    await refreshProjects();
    setProjectsOpen(true);
  };

  const reset = startNewProject;
  const cueEditingOpen = subtitleCueEditingOpen;
  const projectsDialog = (
    <LocalEditorProjects
      open={projectsOpen}
      projects={projects}
      activeProjectId={activeProjectId}
      onClose={() => setProjectsOpen(false)}
      onOpen={openProject}
      onRename={renameProject}
      onDelete={deleteProject}
      onNewProject={() => {
        startNewProject();
        setProjectsOpen(false);
      }}
    />
  );

  if (!videoFile && !videoUrl) {
    return (
      <div className="flex h-full min-h-0 flex-col overflow-y-auto bg-background text-foreground">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b bg-card/40 px-5 py-4 md:px-8">
          <div className="space-y-1">
            <h1 className="text-2xl font-semibold tracking-tight">
              {editorTitle}
            </h1>
            <p className="text-sm text-muted-foreground">
              Edit local videos, subtitles, and viral hooks in your browser.
            </p>
          </div>
          <div className="flex items-center gap-2">
            {!initialProjectId && (
              <Button
                variant="outline"
                size="sm"
                type="button"
                onClick={openProjects}
              >
                <FolderOpen className="size-3.5" />
                Projects
              </Button>
            )}
            {onClose && (
              <Button
                variant="ghost"
                size="icon"
                type="button"
                onClick={onClose}
                aria-label="Close editor"
                title="Close editor"
              >
                <X className="size-4" />
              </Button>
            )}
          </div>
        </header>
        {projectStorageWarning && (
          <div className="px-5 pt-4 md:px-8">
            <Card className="border-amber-500/30 bg-amber-500/5 shadow-none">
              <CardContent className="p-3 text-sm text-primary">
                {projectStorageWarning}
              </CardContent>
            </Card>
          </div>
        )}
        {!allowLocalUpload ? (
          <div className="flex h-64 items-center justify-center gap-2 text-sm text-muted-foreground">
            {error || "Project video is unavailable."}
          </div>
        ) : (
          <LocalEditorUploadState onFile={loadVideo} error={error} />
        )}
        {projectsDialog}
      </div>
    );
  }

  const previewSubtitleCaptions = subtitleCues.flatMap((cue) => {
    if (useSubtitleWordTimings) return cueCaptionsForRender(cue);
    const text = String(cue?.text || cue?.label || "").trim();
    const startMs = Number(cue?.startMs);
    const endMs = Number(cue?.endMs);
    return text && Number.isFinite(startMs) && endMs > startMs
      ? [{ text, startMs, endMs }]
      : [];
  });
  const previewSubtitleBlocks = groupCaptionsIntoBlocks(
    previewSubtitleCaptions,
  );
  const activeSubtitle = previewSubtitleBlocks.find(
    (block) => playheadMs >= block.startMs && playheadMs < block.endMs,
  );
  const activeSubtitleWords = activeSubtitle?.words || [];
  const activeSubtitleWordIndex = activeSubtitleWords.findIndex(
    (word) => playheadMs >= word.startMs && playheadMs < word.endMs,
  );
  const activeHook =
    hook && playheadMs >= hook.startMs && playheadMs < hook.endMs ? hook : null;
  const previewSubtitleStyle = normalizeSubtitleStyle(subtitleStyle);
  const previewCanvasScale =
    scaleSubtitlePreviewToOutput &&
    previewCanvasSize.width > 0 &&
    previewCanvasSize.height > 0 &&
    outputDimensions.width > 0 &&
    outputDimensions.height > 0
      ? Math.min(
          previewCanvasSize.width / outputDimensions.width,
          previewCanvasSize.height / outputDimensions.height,
        )
      : 0;
  const clipRenderSubtitleStyle =
    toClipGeneratorSubtitleStyle(previewSubtitleStyle);
  const previewSubtitleFontSize = scaleSubtitlePreviewToOutput
    ? clipRenderSubtitleStyle.fontSize * previewCanvasScale
    : Math.max(12, previewSubtitleStyle.fontSize);
  const previewSubtitleOutlineWidth = scaleSubtitlePreviewToOutput
    ? clipRenderSubtitleStyle.borderWidth * previewCanvasScale
    : previewSubtitleStyle.borderWidth;
  const previewSubtitlePosition = getSubtitlePositionStyle(
    previewSubtitleStyle,
    outputDimensions.width,
    outputDimensions.height,
  );
  const previewSubtitleWords = getSubtitleWordsForDisplay(
    activeSubtitleWords,
    activeSubtitleWordIndex,
    previewSubtitleStyle.displayMode,
  );
  const previewSubtitleReactions = normalizeSubtitleReactions(
    subtitleReactions,
    subtitleCues,
  );
  const shouldShowPreviewSubtitle =
    Boolean(activeSubtitle) &&
    previewSubtitleWords.length > 0 &&
    (!scaleSubtitlePreviewToOutput || previewCanvasScale > 0);
  const previewSubtitleWordSpans = previewSubtitleWords.map((word, index) => {
    const isActive =
      previewSubtitleStyle.displayMode === "single-word" ||
      index === activeSubtitleWordIndex;
    const isKaraoke = previewSubtitleStyle.animation === "karaoke" && isActive;
    const scaled = scaleSubtitlePreviewToOutput ? previewCanvasScale : 1;

    return (
      <span
        key={`${word.startMs}-${index}`}
        style={{
          color: isKaraoke
            ? previewSubtitleStyle.bgColor
            : isActive
              ? previewSubtitleStyle.highlightColor
              : previewSubtitleStyle.fontColor,
          display: "inline-block",
          transform:
            isActive && previewSubtitleStyle.animation === "pop"
              ? "scale(1.1)"
              : "none",
          textShadow:
            previewSubtitleStyle.animation === "word-highlight" && isActive
              ? `0 0 ${12 * scaled}px ${previewSubtitleStyle.highlightColor}, 0 0 ${24 * scaled}px ${previewSubtitleStyle.highlightColor}40`
              : "inherit",
          backgroundColor: isKaraoke
            ? previewSubtitleStyle.highlightColor
            : "transparent",
          borderRadius: isKaraoke ? 4 * scaled : 0,
          padding: isKaraoke ? `${2 * scaled}px ${6 * scaled}px` : 0,
          margin: isKaraoke ? `${-2 * scaled}px ${-6 * scaled}px` : 0,
        }}
      >
        {word.text}
      </span>
    );
  });
  const previewSubtitles =
    subtitleCues.length || subtitleCensors.length
      ? {
          captions: previewSubtitleCaptions,
          position: previewSubtitleStyle.position || "bottom",
          style: previewSubtitleStyle,
          reactions: previewSubtitleReactions,
          reactionStyle: normalizeSubtitleReactionStyle(subtitleReactionStyle),
          censors: subtitleCensors,
        }
      : null;
  const hookElapsedMs = activeHook
    ? Math.max(0, playheadMs - activeHook.startMs)
    : 0;
  const hookEntranceStyle = activeHook
    ? getHookAnimationStyle(activeHook.entranceAnimation, hookElapsedMs)
    : {};
  const shouldCropVideo =
    videoViewMode === "fill" || (videoViewMode === "auto" && autoCrop);
  const videoViewActionLabel = shouldCropVideo ? "Fit video" : "Fill video";
  const activeFeatureLabel =
    LOCAL_EDITOR_FEATURES.find(({ id }) => id === activeFeature)?.label ||
    "Details";
  const renderedVersionHistoryPanel = React.isValidElement(versionHistoryPanel)
    ? React.cloneElement(versionHistoryPanel, {
        key: `version-history-${activeFeature}`,
      })
    : versionHistoryPanel;

  return (
    <div
      className="flex h-full min-h-0 flex-col overflow-hidden bg-background text-foreground"
      onKeyDown={handlePlayerKeyDown}
    >
      <div
        data-testid="local-editor-header"
        className="flex min-h-12 flex-wrap items-center justify-between gap-3 border-b border-border bg-card px-4 py-2"
      >
        <div>
          <h1 className="text-sm font-semibold leading-5">{editorTitle}</h1>
          <p className="text-xs leading-4 text-muted-foreground">
            {videoFile?.name || initialVideoName || "Project video"} ·{" "}
            {videoFile ? "local-only editing" : "streamed project video"}
          </p>
        </div>
        <div
          data-testid="local-editor-header-actions"
          className="flex flex-wrap items-center gap-2"
        >
          {!initialProjectId && (
            <div
              data-testid="local-editor-header-workspace"
              className="flex items-center gap-1"
            >
              <Button
                type="button"
                onClick={openProjects}
                size="sm"
                variant="outline"
              >
                <FolderOpen size={13} />
                Projects
              </Button>
            </div>
          )}
          {!initialProjectId && (
            <div
              data-testid="local-editor-header-edit"
              className="flex items-center gap-1 border-l border-border pl-3"
            >
              {editHistory.past.length > 0 && (
                <Button
                  type="button"
                  onClick={undo}
                  disabled={busy}
                  aria-label="Undo"
                  title="Undo (Ctrl/Cmd+Z)"
                  size="sm"
                  variant="outline"
                >
                  <Undo2 size={13} />
                  Undo
                </Button>
              )}
              {editHistory.future.length > 0 && (
                <Button
                  type="button"
                  onClick={redo}
                  disabled={busy}
                  aria-label="Redo"
                  title="Redo (Ctrl/Cmd+Shift+Z)"
                  size="sm"
                  variant="outline"
                >
                  <Redo2 size={13} />
                  Redo
                </Button>
              )}
            </div>
          )}
          <div
            data-testid="local-editor-header-output"
            className={
              initialProjectId
                ? "flex items-center gap-2"
                : "flex items-center gap-2 border-l border-border pl-3"
            }
          >
            {videoFile && (
              <Button
                type="button"
                onClick={openSaveProjectDialog}
                disabled={busy}
                size="sm"
                variant="secondary"
              >
                <Save size={13} />
                Save Project
              </Button>
            )}
            {desktop &&
              !hideExport &&
              (videoFile || initialExportVideoUrl || videoUrl) && (
                <select
                  aria-label="Send to HyperFrames"
                  value=""
                  disabled={busy}
                  className="h-8 rounded-md border border-border bg-background px-2 text-xs"
                  onChange={(event) => exportVideo(event.target.value)}
                >
                  <option disabled value="">
                    HyperFrames
                  </option>
                  {videoFile && (
                    <option value="source">Open original video</option>
                  )}
                  <option value="studio">
                    Render current edit as one clip
                  </option>
                </select>
              )}
            {!hideExport &&
              (videoFile || initialExportVideoUrl || videoUrl) && (
                <Button
                  type="button"
                  onClick={() => exportVideo()}
                  disabled={busy}
                  size="sm"
                  variant="default"
                  className="!h-8 !min-h-8 !max-h-8 box-border gap-1.5 px-2 text-xs leading-none"
                >
                  <Film size={13} />
                  {busy
                    ? `Exporting ${Math.round(progress * 100)}%`
                    : "Export Video"}
                </Button>
              )}
            {headerActions}
          </div>
          <div
            data-testid="local-editor-header-utility"
            className="flex items-center gap-2 border-l border-border pl-3"
          >
            <Button
              type="button"
              onClick={reset}
              disabled={busy}
              aria-label="Reset"
              size="sm"
              variant="outline"
              className="!h-8 !min-h-8 !max-h-8 box-border gap-1.5 px-2 text-xs leading-none"
            >
              <RotateCcw size={13} />
              Reset
            </Button>
            {onClose && (
              <Button
                type="button"
                onClick={onClose}
                aria-label="Close editor"
                title="Close editor"
                size="sm"
                variant="outline"
                className="!h-8 !min-h-8 !max-h-8 box-border gap-1.5 px-2 text-xs leading-none"
              >
                <X size={13} />
                Close
              </Button>
            )}
          </div>
        </div>
      </div>
      {error && (
        <div className="mx-4 mt-3 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive-foreground">
          {error}
        </div>
      )}
      {projectStorageWarning && (
        <div className="mx-4 mt-3 rounded-md border border-border bg-muted px-3 py-2 text-xs text-muted-foreground">
          {projectStorageWarning}
        </div>
      )}
      {projectSaveNotice && (
        <div
          className="mx-4 mt-3 rounded-md border border-border bg-secondary px-3 py-2 text-xs text-secondary-foreground"
          role="status"
        >
          {projectSaveNotice}
        </div>
      )}
      <LocalEditorSaveProjectDialog
        open={saveProjectDialogOpen}
        projectNameDraft={projectNameDraft}
        onChange={setProjectNameDraft}
        onSave={saveProject}
        onClose={() => setSaveProjectDialogOpen(false)}
      />
      <div
        ref={workspaceRef}
        data-testid="local-editor-workspace"
        className="relative grid min-h-0 flex-1 gap-2 overflow-hidden p-2 xl:grid-cols-[auto_var(--local-editor-inspector-width)_minmax(0,1fr)] xl:grid-rows-[minmax(0,1fr)_minmax(280px,40vh)]"
        style={{
          "--local-editor-inspector-width": inspectorWidth
            ? `${inspectorWidth}px`
            : "minmax(260px, 320px)",
          ...(timelineHeight
            ? { gridTemplateRows: `minmax(0, 1fr) ${timelineHeight}px` }
            : {}),
        }}
      >
        <LocalEditorFeatureRail
          activeFeature={activeFeature}
          onSelect={setActiveFeature}
        />
        <main className="contents">
          <div className="min-h-0 min-w-0 xl:col-start-3 xl:row-start-1">
            <div
              ref={playerRef}
              data-testid="local-editor-player"
              tabIndex={0}
              role="region"
              aria-label="Video preview. Use Space or K to play or pause, arrow keys to step one frame, M to mute, and F for fullscreen."
              aria-keyshortcuts="Space K ArrowLeft ArrowRight Home End M F"
              className={
                isFullscreen
                  ? "fixed inset-0 z-50 flex flex-col overflow-hidden bg-black p-4"
                  : "mx-auto flex h-full max-h-full w-full flex-col overflow-hidden rounded-lg border border-border bg-black shadow-sm"
              }
            >
              <div
                data-testid="local-editor-player-stage"
                className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-muted"
              >
                <div
                  ref={previewCanvasRef}
                  className="relative h-full max-h-full w-auto max-w-full"
                  style={{
                    aspectRatio: `${outputDimensions.width} / ${outputDimensions.height}`,
                  }}
                >
                  {remotionPreviewProps ? (
                    <PlaybackClockProvider clock={playbackClock}>
                      <RemotionPreview
                        {...remotionPreviewProps}
                        width={outputDimensions.width}
                        height={outputDimensions.height}
                        videoFit={shouldCropVideo ? "cover" : "contain"}
                        layout={previewLayout}
                        subtitles={previewSubtitles}
                        subtitleTracks={[]}
                        activeSubtitleTrackId={null}
                        hook={hook}
                        controls={false}
                        className="h-full w-full"
                        onSourceDimensionsChange={
                          handleRemotionSourceDimensionsChange
                        }
                        onFrameChange={handleRemotionFrameChange}
                        onMediaTimeChange={handleRemotionMediaTimeChange}
                        onPlayerReady={handleRemotionPlayerReady}
                        gameplayCropEditing={Boolean(
                          gameplayFramingSegmentId &&
                          selectedLayoutSegment?.id ===
                            gameplayFramingSegmentId &&
                          selectedLayoutSegment.format === "streamer_stack",
                        )}
                        onGameplayCropChange={handleGameplayCropChange}
                        onGameplayCropReset={resetGameplayFraming}
                        onGameplayCropDone={finishGameplayFraming}
                      />
                    </PlaybackClockProvider>
                  ) : (
                    <>
                      <video
                        ref={videoRef}
                        data-testid="local-editor-native-video"
                        src={previewVideoUrl || videoUrl}
                        controls={false}
                        className={`h-full w-full ${shouldCropVideo ? "object-cover" : "object-contain"}`}
                        onLoadedMetadata={handleMetadata}
                        onLoadedData={detectVideoFraming}
                        onError={handleVideoError}
                        onPlay={() => setIsPlaying(true)}
                        onPause={() => setIsPlaying(false)}
                        onEnded={() => {
                          setPlayheadMs(durationMs);
                          setIsPlaying(false);
                        }}
                        onTimeUpdate={handleVideoTimeUpdate}
                      />
                      <div className="pointer-events-none absolute inset-0">
                        <style>{subtitleFontFace}</style>
                        {activeHook && (
                          <div
                            className="absolute w-[88%]"
                            style={{
                              ...getHookPositionStyle(
                                activeHook,
                                activeHook.layoutFormat,
                                activeHook.facecamSize,
                                hookRenderWidth,
                                hookRenderHeight,
                              ),
                            }}
                          >
                            <div
                              className="text-center"
                              style={{
                                ...(normalizeHookBoxStyle(
                                  activeHook.boxStyle,
                                ) === "headline_cards"
                                  ? getHookCardStackStyle(activeHook.boxStyle)
                                  : getHookBoxStyle(activeHook)),
                                ...hookEntranceStyle,
                              }}
                            >
                              {normalizeHookBoxStyle(activeHook.boxStyle) ===
                              "headline_cards" ? (
                                getHookTextLines(
                                  activeHook.text,
                                  activeHook.boxStyle,
                                ).map((line, index) => (
                                  <div
                                    key={`${index}-${line}`}
                                    style={{
                                      maxWidth: "100%",
                                      ...getHookBoxStyle(activeHook),
                                      borderRadius: getHookCardBorderRadius(
                                        activeHook.boxStyle,
                                        index,
                                        getHookTextLines(
                                          activeHook.text,
                                          activeHook.boxStyle,
                                        ).length,
                                      ),
                                      marginTop:
                                        index === 0
                                          ? "0px"
                                          : `-${getHookCardOverlap(activeHook.boxStyle)}px`,
                                    }}
                                  >
                                    <HookText text={line} />
                                  </div>
                                ))
                              ) : (
                                <HookText text={activeHook.text} />
                              )}
                            </div>
                          </div>
                        )}
                        {shouldShowPreviewSubtitle &&
                          (scaleSubtitlePreviewToOutput ? (
                            <div
                              className="absolute flex w-[88%] justify-center"
                              style={previewSubtitlePosition}
                            >
                              <div
                                className="flex max-w-[85%] flex-wrap justify-center text-center font-bold"
                                style={{
                                  fontFamily: getFontStack(
                                    previewSubtitleStyle.fontFamily,
                                  ),
                                  fontSize: `${previewSubtitleFontSize}px`,
                                  fontWeight: 700,
                                  lineHeight: 1.2,
                                  gap: `${6 * previewCanvasScale}px ${8 * previewCanvasScale}px`,
                                  textShadow: outlineTextShadow(
                                    previewSubtitleOutlineWidth,
                                    previewSubtitleStyle.borderColor,
                                  ),
                                  backgroundColor:
                                    previewSubtitleStyle.bgOpacity > 0
                                      ? hexToRgba(
                                          previewSubtitleStyle.bgColor,
                                          previewSubtitleStyle.bgOpacity,
                                        )
                                      : "transparent",
                                  borderRadius:
                                    previewSubtitleStyle.bgOpacity > 0
                                      ? 8 * previewCanvasScale
                                      : 0,
                                  padding:
                                    previewSubtitleStyle.bgOpacity > 0
                                      ? `${8 * previewCanvasScale}px ${16 * previewCanvasScale}px`
                                      : 0,
                                }}
                              >
                                {previewSubtitleWordSpans}
                              </div>
                            </div>
                          ) : (
                            <div
                              className="absolute flex w-[88%] flex-wrap justify-center gap-x-2 gap-y-1 rounded-lg px-3 py-2 text-center font-bold shadow-lg"
                              style={{
                                ...previewSubtitlePosition,
                                fontFamily: getFontStack(
                                  previewSubtitleStyle.fontFamily,
                                ),
                                fontSize: `${previewSubtitleFontSize}px`,
                                fontWeight: 700,
                                textShadow: outlineTextShadow(
                                  previewSubtitleOutlineWidth,
                                  previewSubtitleStyle.borderColor,
                                ),
                                backgroundColor:
                                  previewSubtitleStyle.bgOpacity > 0
                                    ? hexToRgba(
                                        previewSubtitleStyle.bgColor,
                                        previewSubtitleStyle.bgOpacity,
                                      )
                                    : "transparent",
                              }}
                            >
                              {previewSubtitleWordSpans}
                            </div>
                          ))}
                      </div>
                    </>
                  )}
                  <SoundEventPreviewOverlay
                    event={showSoundEventsInPreview ? activeSoundEvent : null}
                  />
                  {isReelsAspectRatio && safetyGridVisible && (
                    <img
                      src="/ig-safety-grid.png"
                      alt="Instagram Reels safe zones"
                      draggable={false}
                      className="pointer-events-none absolute inset-0 z-20 h-full w-full object-fill"
                    />
                  )}
                </div>
              </div>
              <div
                data-testid="local-editor-video-controls"
                className="relative z-30 grid h-10 min-h-0 flex-none grid-cols-[1fr_auto_1fr] items-center border-t border-border bg-card px-2 py-1 text-muted-foreground"
              >
                <div className="flex min-w-0 items-center gap-1">
                  <span
                    data-testid="local-editor-timecode"
                    className="whitespace-nowrap font-mono text-xs text-muted-foreground"
                  >
                    <span className="text-foreground">
                      {formatClock(playheadMs, remotionFps)}
                    </span>{" "}
                    / {formatClock(durationMs, remotionFps)}
                  </span>
                </div>
                <div className="flex items-center justify-self-center gap-0.5">
                  <Button
                    variant="ghost"
                    type="button"
                    aria-label="Go to beginning"
                    title="Go to beginning"
                    onClick={() => handleSeek(0)}
                    size="icon"
                    className="size-8"
                  >
                    <SkipBack size={15} />
                  </Button>
                  <Button
                    variant="ghost"
                    type="button"
                    aria-label="Rewind 5 seconds"
                    title="Rewind 5 seconds"
                    onClick={() => seekBy(-5000)}
                    size="icon"
                    className="size-8"
                  >
                    <Rewind size={15} />
                  </Button>
                  <Button
                    variant="ghost"
                    type="button"
                    aria-label={isPlaying ? "Pause video" : "Play video"}
                    title={isPlaying ? "Pause video" : "Play video"}
                    onClick={togglePlayback}
                    size="icon"
                    className="size-8"
                  >
                    {isPlaying ? <Pause size={15} /> : <Play size={15} />}
                  </Button>
                  <Button
                    variant="ghost"
                    type="button"
                    aria-label="Stop video"
                    title="Stop video"
                    onClick={stopVideo}
                    size="icon"
                    className="size-8"
                  >
                    <Square size={14} />
                  </Button>
                  <Button
                    variant="ghost"
                    type="button"
                    aria-label="Fast forward 5 seconds"
                    title="Fast forward 5 seconds"
                    onClick={() => seekBy(5000)}
                    size="icon"
                    className="size-8"
                  >
                    <FastForward size={15} />
                  </Button>
                  <Button
                    variant="ghost"
                    type="button"
                    aria-label="Go to end"
                    title="Go to end"
                    onClick={() => handleSeek(durationMs)}
                    size="icon"
                    className="size-8"
                  >
                    <SkipForward size={15} />
                  </Button>
                  <Button
                    variant="ghost"
                    type="button"
                    aria-label={isLooping ? "Disable loop" : "Enable loop"}
                    title={isLooping ? "Disable loop" : "Enable loop"}
                    onClick={toggleLoop}
                    size="icon"
                    className={`size-8 ${isLooping ? "bg-secondary text-secondary-foreground" : ""}`}
                  >
                    <Repeat size={15} />
                  </Button>
                </div>
                <div className="ml-auto flex items-center gap-0.5">
                  <div className="relative">
                    <Button
                      variant="outline"
                      type="button"
                      aria-label="Playback speed"
                      aria-haspopup="listbox"
                      aria-expanded={playbackRateMenuOpen}
                      onClick={() =>
                        setPlaybackRateMenuOpen((current) => !current)
                      }
                      onKeyDown={(event) => {
                        if (event.key === "Escape")
                          setPlaybackRateMenuOpen(false);
                      }}
                      className="h-8 min-h-8 shrink-0 bg-transparent px-2 text-xs text-foreground shadow-xs hover:bg-accent hover:text-accent-foreground"
                    >
                      <span>Speed</span>
                      <span className="font-medium text-foreground">
                        {playbackRate.toFixed(2)}x
                      </span>
                      <ChevronDown
                        size={13}
                        className={`transition-transform ${playbackRateMenuOpen ? "rotate-180" : ""}`}
                      />
                    </Button>
                    {playbackRateMenuOpen && (
                      <div
                        role="listbox"
                        aria-label="Playback speed options"
                        className="absolute bottom-9 right-0 z-40 min-w-full overflow-hidden rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md"
                      >
                        {EDITOR_PLAYBACK_RATES.map((rate) => (
                          <Button
                            variant="ghost"
                            key={rate}
                            type="button"
                            role="option"
                            aria-selected={playbackRate === rate}
                            onClick={() => {
                              setPlaybackRate(rate);
                              rememberToolbarPreference("playbackRate", rate);
                              setPlaybackRateMenuOpen(false);
                            }}
                            className={`h-8 w-full justify-start px-2 text-xs ${playbackRate === rate ? "bg-accent text-accent-foreground" : ""}`}
                          >
                            {rate.toFixed(2)}x
                          </Button>
                        ))}
                      </div>
                    )}
                  </div>
                  <Button
                    variant="ghost"
                    type="button"
                    aria-label={isMuted ? "Unmute video" : "Mute video"}
                    title={isMuted ? "Unmute video" : "Mute video"}
                    onClick={toggleMute}
                    size="icon"
                    className="size-8"
                  >
                    {isMuted ? <VolumeX size={14} /> : <Volume2 size={14} />}
                  </Button>
                  <Button
                    variant="ghost"
                    type="button"
                    aria-label={videoViewActionLabel}
                    title={videoViewActionLabel}
                    onClick={toggleVideoViewMode}
                    className="h-8 px-2 text-xs"
                  >
                    {shouldCropVideo ? "Fit" : "Fill"}
                  </Button>
                  {isReelsAspectRatio && (
                    <Button
                      variant="ghost"
                      type="button"
                      aria-pressed={safetyGridVisible}
                      title={
                        safetyGridVisible
                          ? "Hide Instagram Reels safe zones"
                          : "Show Instagram Reels safe zones"
                      }
                      onClick={() =>
                        setSafetyGridVisible((visible) => {
                          const next = !visible;
                          rememberToolbarPreference("safetyGridVisible", next);
                          return next;
                        })
                      }
                      className={`h-8 min-h-8 shrink-0 px-2 text-xs ${
                        safetyGridVisible
                          ? "bg-secondary text-secondary-foreground"
                          : ""
                      }`}
                    >
                      Grid
                    </Button>
                  )}
                  <div className="w-[128px] min-w-[128px] shrink-0">
                    <NativeSelect
                      aria-label="Export aspect ratio"
                      title={`Output ratio ${formatAspectRatio(outputDimensions.width, outputDimensions.height)}`}
                      value={aspectRatio}
                      onChange={(event) =>
                        changeAspectRatio(event.target.value)
                      }
                      className="h-8 w-full text-xs"
                    >
                      {LOCAL_EDITOR_ASPECT_RATIOS.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </NativeSelect>
                  </div>
                  <Button
                    variant="ghost"
                    type="button"
                    onClick={toggleFullscreen}
                    aria-label={
                      isFullscreen ? "Exit fullscreen" : "Enter fullscreen"
                    }
                    title={
                      isFullscreen ? "Exit fullscreen" : "Enter fullscreen"
                    }
                    size="icon"
                    className="size-8"
                  >
                    {isFullscreen ? (
                      <Minimize2 size={14} />
                    ) : (
                      <Maximize2 size={14} />
                    )}
                  </Button>
                </div>
              </div>
            </div>
          </div>
          <div
            data-testid="local-editor-subtitle-workspace-shell"
            className="relative min-h-0 min-w-0 xl:col-span-3 xl:col-start-1 xl:row-start-2"
          >
            <div
              data-testid="local-editor-subtitle-workspace"
              tabIndex={0}
              onKeyDown={handleTimelineKeyDown}
              className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-card"
            >
              <div
                data-testid="local-editor-subtitle-toolbar"
                className="flex min-h-10 flex-none flex-wrap items-center justify-between gap-x-2 gap-y-1 border-b border-border px-2 py-1"
              >
                <div
                  data-testid="local-editor-timeline-actions"
                  className="flex h-8 min-w-0 max-w-full shrink items-center gap-0.5 overflow-x-auto text-muted-foreground whitespace-nowrap"
                >
                  <Button
                    variant="ghost"
                    type="button"
                    aria-label="Add cue to timeline"
                    title="Add cue to timeline"
                    onClick={addSubtitleCue}
                    size="icon"
                    className="flex h-7 w-7 items-center justify-center rounded hover:bg-accent hover:text-accent-foreground"
                  >
                    <Plus size={15} />
                  </Button>
                  <Button
                    variant="ghost"
                    type="button"
                    aria-label="Select timeline tool"
                    title="Select timeline tool"
                    size="icon"
                    className="size-7 rounded-md bg-secondary text-secondary-foreground"
                  >
                    <MousePointer2 size={14} />
                  </Button>
                  <Button
                    variant="ghost"
                    type="button"
                    aria-label={
                      activeMarker ? "Remove marker (M)" : "Add marker (M)"
                    }
                    title={
                      activeMarker ? "Remove marker (M)" : "Add marker (M)"
                    }
                    aria-pressed={Boolean(activeMarker)}
                    onClick={toggleMarker}
                    size="icon"
                    className={`flex h-7 w-7 items-center justify-center rounded p-0 text-foreground hover:bg-accent hover:text-accent-foreground ${activeMarker ? "bg-secondary text-primary" : ""}`}
                  >
                    <Bookmark
                      size={16}
                      fill={activeMarker ? "currentColor" : "none"}
                      aria-hidden="true"
                    />
                  </Button>
                  <Button
                    variant="ghost"
                    type="button"
                    aria-label={
                      snapCues ? "Disable cue snapping" : "Enable cue snapping"
                    }
                    title="Snap resized cue edges to the playhead and other cues"
                    aria-pressed={snapCues}
                    onClick={() => {
                      const next = !snapCues;
                      setSnapCues(next);
                      rememberToolbarPreference("snapCues", next);
                    }}
                    size="icon"
                    className={`flex h-7 w-7 items-center justify-center rounded hover:bg-accent hover:text-accent-foreground ${snapCues ? "bg-secondary text-primary" : ""}`}
                  >
                    <Magnet size={14} aria-hidden="true" />
                  </Button>
                  <span
                    className="mx-1 h-5 w-px bg-border"
                    aria-hidden="true"
                  />
                  <Button
                    variant="ghost"
                    type="button"
                    onClick={undo}
                    disabled={busy || editHistory.past.length === 0}
                    aria-label="Timeline undo"
                    title="Timeline undo (Ctrl/Cmd+Z)"
                    size="icon"
                    className="flex h-7 w-7 items-center justify-center rounded hover:bg-accent hover:text-accent-foreground disabled:cursor-not-allowed disabled:opacity-30"
                  >
                    <Undo2 size={15} />
                  </Button>
                  <Button
                    variant="ghost"
                    type="button"
                    onClick={redo}
                    disabled={busy || editHistory.future.length === 0}
                    aria-label="Timeline redo"
                    title="Timeline redo (Ctrl/Cmd+Shift+Z)"
                    size="icon"
                    className="flex h-7 w-7 items-center justify-center rounded hover:bg-accent hover:text-accent-foreground disabled:cursor-not-allowed disabled:opacity-30"
                  >
                    <Redo2 size={15} />
                  </Button>
                  <span
                    className="mx-1 h-5 w-px bg-border"
                    aria-hidden="true"
                  />
                  <Button
                    variant="ghost"
                    type="button"
                    onClick={removeSelectedTimelineItem}
                    disabled={
                      busy || !["hook", "subtitle"].includes(selected?.type)
                    }
                    aria-label="Remove selected cue"
                    title="Remove selected cue"
                    size="icon"
                    className="flex h-7 w-7 items-center justify-center rounded hover:bg-accent hover:text-accent-foreground disabled:cursor-not-allowed disabled:opacity-30"
                  >
                    <Trash2 size={14} />
                  </Button>
                  <span
                    className="mx-1 h-5 w-px bg-border"
                    aria-hidden="true"
                  />
                  <Button
                    variant="ghost"
                    type="button"
                    aria-label={
                      selectedLayoutSegmentId
                        ? "Split layout at playhead"
                        : "Split cue"
                    }
                    title={
                      selectedLayoutSegmentId
                        ? "Split layout at playhead (Ctrl/Cmd+B)"
                        : "Split cue (Ctrl/Cmd+B)"
                    }
                    onClick={() =>
                      selectedLayoutSegmentId
                        ? splitLayoutAtPlayhead()
                        : applyCueAction("split")
                    }
                    disabled={
                      busy ||
                      (selectedLayoutSegmentId
                        ? !canSplitSelectedLayout
                        : !selectedSubtitleCueIsEditable)
                    }
                    size="icon"
                    className="flex h-7 w-7 items-center justify-center rounded hover:bg-accent hover:text-accent-foreground disabled:cursor-not-allowed disabled:opacity-30"
                  >
                    <Split size={14} />
                  </Button>
                  <Button
                    variant="ghost"
                    type="button"
                    aria-label="Delete left of playhead"
                    title="Delete left of playhead (Q)"
                    onClick={() => applyCueAction("delete-left")}
                    disabled={busy || !selectedSubtitleCueIsEditable}
                    size="icon"
                    className="flex h-7 w-7 items-center justify-center rounded hover:bg-accent hover:text-accent-foreground disabled:cursor-not-allowed disabled:opacity-30"
                  >
                    <PanelLeftClose size={14} />
                  </Button>
                  <Button
                    variant="ghost"
                    type="button"
                    aria-label="Delete right of playhead"
                    title="Delete right of playhead (W)"
                    onClick={() => applyCueAction("delete-right")}
                    disabled={busy || !selectedSubtitleCueIsEditable}
                    size="icon"
                    className="flex h-7 w-7 items-center justify-center rounded hover:bg-accent hover:text-accent-foreground disabled:cursor-not-allowed disabled:opacity-30"
                  >
                    <PanelRightClose size={14} />
                  </Button>
                  <span
                    className="mx-1 h-5 w-px bg-border"
                    aria-hidden="true"
                  />
                  {selectedLayoutSegment && (
                    <div
                      role="group"
                      aria-label="Video layout and speaker framing"
                      data-testid="local-editor-layout-type-controls"
                      className="flex h-7 shrink-0 items-center gap-2.5 px-1 text-[11px] text-muted-foreground"
                    >
                      <label
                        htmlFor="local-editor-layout-format"
                        className="shrink-0 font-medium text-muted-foreground"
                      >
                        Layout
                      </label>
                      <div className="w-40 shrink-0">
                        <NativeSelect
                          id="local-editor-layout-format"
                          aria-label="Video layout"
                          title={
                            selectedLayoutSegment.format === "streamer_stack"
                              ? "Stack the webcam above gameplay."
                              : "One source fills the vertical frame."
                          }
                          value={selectedLayoutSegment.format}
                          onChange={(event) =>
                            handleLayoutFormatChange(event.target.value)
                          }
                          disabled={busy}
                          className="h-7 rounded-md border-border/70 bg-background px-2 py-0 pr-7 text-[11px] text-foreground focus-visible:ring-1 focus-visible:ring-ring/40"
                        >
                          <option value="standard">Single video</option>
                          <option value="streamer_stack">
                            Webcam + gameplay
                          </option>
                        </NativeSelect>
                      </div>
                      <span
                        className="mx-0.5 h-4 w-px shrink-0 bg-border"
                        aria-hidden="true"
                      />
                      {selectedLayoutSegment.format === "standard" && (
                        <Button
                          variant="ghost"
                          type="button"
                          aria-label={`Follow speaker: ${faceTrackingStatusLabel}`}
                          title={
                            faceTrackingReady === false &&
                            selectedLayoutSegment.face_tracking_enabled !== true
                              ? "Waiting for video information before speaker tracking is available."
                              : "Keep the main speaker in view."
                          }
                          aria-pressed={
                            selectedLayoutSegment.face_tracking_enabled === true
                          }
                          onClick={() =>
                            void toggleFaceTracking(
                              selectedLayoutSegment.face_tracking_enabled !==
                                true,
                            )
                          }
                          disabled={
                            busy ||
                            faceTrackingIsAnalyzing ||
                            (selectedLayoutSegment.face_tracking_enabled !==
                              true &&
                              faceTrackingReady === false)
                          }
                          className={`inline-flex h-7 items-center gap-2 rounded-md px-2.5 transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 disabled:cursor-not-allowed disabled:opacity-40 ${selectedLayoutSegment.face_tracking_enabled === true ? "bg-muted/70 text-foreground" : "text-muted-foreground"}`}
                        >
                          <span>
                            {faceTrackingIsAnalyzing
                              ? "Analyzing…"
                              : "Follow speaker"}
                          </span>
                          <span
                            aria-hidden="true"
                            className={`inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors ${faceTrackingIsAnalyzing ? "opacity-60" : selectedLayoutSegment.face_tracking_enabled === true ? "bg-emerald-500/80" : "bg-muted-foreground/30"}`}
                          >
                            <span
                              className={`size-3 rounded-full bg-background shadow-sm transition-transform ${selectedLayoutSegment.face_tracking_enabled === true ? "translate-x-3" : "translate-x-0.5"}`}
                            />
                          </span>
                        </Button>
                      )}
                      {selectedLayoutSegment.format === "streamer_stack" && (
                        <Button
                          variant="ghost"
                          type="button"
                          aria-label="Edit gameplay framing"
                          title="Edit gameplay framing in preview"
                          onClick={beginGameplayFraming}
                          disabled={busy || !remotionPreviewProps}
                          className="ml-1 inline-flex h-6 items-center gap-1 rounded border border-input px-1.5 text-primary transition-colors hover:bg-accent hover:text-primary-foreground disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <Crop size={12} aria-hidden="true" />
                          Frame
                        </Button>
                      )}
                    </div>
                  )}
                  {selectedLayoutSegment && (
                    <span
                      className="mx-1 h-5 w-px bg-border"
                      aria-hidden="true"
                    />
                  )}
                  <div
                    role="group"
                    aria-label="Transition effects"
                    data-testid="local-editor-transition-controls"
                    className="flex h-7 shrink-0 items-center gap-0.5 rounded-md border border-input bg-muted px-1 text-[10px] text-muted-foreground"
                  >
                    <Button
                      variant="ghost"
                      type="button"
                      aria-label="Cut transition"
                      title="Cut transition"
                      aria-pressed={selectedLayoutSegment?.transition === "cut"}
                      onClick={() =>
                        updateSelectedLayout({ transition: "cut" })
                      }
                      disabled={busy || !selectedLayoutSegment}
                      className={`inline-flex h-6 items-center gap-1 rounded px-1.5 transition-colors hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40 ${selectedLayoutSegment?.transition === "cut" ? "bg-secondary text-primary-foreground" : "text-muted-foreground"}`}
                    >
                      <Scissors
                        size={12}
                        aria-hidden="true"
                        data-testid="local-editor-cut-icon"
                      />
                      Cut
                    </Button>
                    <Button
                      variant="ghost"
                      type="button"
                      aria-label="Crossfade transition"
                      title="Crossfade transition"
                      aria-pressed={
                        selectedLayoutSegment?.transition === "crossfade"
                      }
                      onClick={() =>
                        updateSelectedLayout({ transition: "crossfade" })
                      }
                      disabled={busy || !selectedLayoutSegment}
                      className={`inline-flex h-6 items-center gap-1 rounded px-1.5 transition-colors hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40 ${selectedLayoutSegment?.transition === "crossfade" ? "bg-secondary text-primary-foreground" : "text-muted-foreground"}`}
                    >
                      <Blend
                        size={12}
                        aria-hidden="true"
                        data-testid="local-editor-crossfade-icon"
                      />
                      Crossfade
                    </Button>
                    {selectedLayoutSegment?.transition === "crossfade" && (
                      <Input
                        type="number"
                        min="1"
                        max="2000"
                        step="10"
                        aria-label="Crossfade duration (ms)"
                        title="Crossfade duration (ms)"
                        value={
                          selectedLayoutSegment.transitionDurationMs ?? 250
                        }
                        onChange={(event) =>
                          updateSelectedLayout({
                            transitionDurationMs:
                              Number(event.target.value) || 0,
                          })
                        }
                        disabled={busy}
                        className="h-6 w-14 rounded border border-border bg-background px-1 text-[10px] text-foreground outline-none focus:border-cyan-300/60"
                      />
                    )}
                  </div>
                </div>
                <div className="ml-auto flex min-w-0 max-w-full flex-wrap items-center justify-end gap-2">
                  {subtitleView === "timeline" && (
                    <div
                      data-testid="local-editor-timeline-zoom-controls"
                      className="flex h-7 shrink-0 items-center gap-0.5 rounded-md border border-border bg-background px-0.5 text-muted-foreground"
                    >
                      <Button
                        variant="ghost"
                        type="button"
                        aria-label="Fit timeline to window"
                        title="Fit timeline to window"
                        onClick={() => timelineApiRef.current?.zoomToFit()}
                        size="icon"
                        className="flex h-6 w-6 items-center justify-center rounded hover:bg-accent hover:text-accent-foreground"
                      >
                        <FileScan size={14} />
                      </Button>
                      <Button
                        variant="ghost"
                        type="button"
                        aria-label="Reset timeline zoom"
                        title="Reset timeline zoom"
                        onClick={() => setTimelineZoom(1)}
                        size="icon"
                        className="flex h-6 w-6 items-center justify-center rounded hover:bg-accent hover:text-accent-foreground"
                      >
                        <FileScan size={14} className="opacity-70" />
                      </Button>
                      <Button
                        variant="ghost"
                        type="button"
                        aria-label="Zoom out"
                        title="Zoom out"
                        onClick={() =>
                          setTimelineZoom((current) =>
                            Number(
                              Math.max(
                                MIN_TIMELINE_ZOOM,
                                (current ?? 1) / 2,
                              ).toPrecision(6),
                            ),
                          )
                        }
                        disabled={timelineZoom <= MIN_TIMELINE_ZOOM}
                        size="icon"
                        className="flex h-6 w-6 items-center justify-center rounded hover:bg-accent hover:text-accent-foreground disabled:cursor-not-allowed disabled:opacity-35"
                      >
                        <ZoomOut size={14} />
                      </Button>
                      <Input
                        type="range"
                        aria-label="Timeline zoom"
                        aria-valuetext={`${(timelineZoom * 100).toPrecision(3)}%`}
                        min={0}
                        max={TIMELINE_ZOOM_SLIDER_STEPS}
                        step={1}
                        value={timelineZoomToSliderValue(timelineZoom)}
                        onChange={(event) =>
                          setTimelineZoom(
                            timelineZoomFromSliderValue(event.target.value),
                          )
                        }
                        className="h-4 w-20 accent-zinc-200"
                      />
                      <Button
                        variant="ghost"
                        type="button"
                        aria-label="Zoom in"
                        title="Zoom in"
                        onClick={() =>
                          setTimelineZoom((current) =>
                            Number(
                              Math.min(
                                MAX_TIMELINE_ZOOM,
                                (current ?? 1) * 2,
                              ).toPrecision(6),
                            ),
                          )
                        }
                        disabled={timelineZoom >= MAX_TIMELINE_ZOOM}
                        size="icon"
                        className="flex h-6 w-6 items-center justify-center rounded hover:bg-accent hover:text-accent-foreground disabled:cursor-not-allowed disabled:opacity-35"
                      >
                        <ZoomIn size={14} />
                      </Button>
                    </div>
                  )}
                  {subtitleView === "table" && (
                    <div
                      data-testid="local-editor-playback-controls"
                      className="flex h-7 shrink-0 items-center gap-1"
                    >
                      <label className="group inline-flex h-7 shrink-0 cursor-pointer items-center">
                        <Input
                          aria-label="Loop segment"
                          type="checkbox"
                          checked={loopSegment}
                          onChange={(event) =>
                            setLoopSegment(event.target.checked)
                          }
                          className="peer sr-only"
                        />
                        <span className="flex h-7 items-center rounded-md border border-border px-2 text-[10px] text-muted-foreground transition-colors group-hover:border-input group-hover:text-foreground peer-checked:border-primary peer-checked:bg-secondary peer-checked:text-primary">
                          Loop
                        </span>
                      </label>
                      <label className="group inline-flex h-7 shrink-0 cursor-pointer items-center">
                        <Input
                          aria-label="Follow audio"
                          type="checkbox"
                          checked={followAudio}
                          onChange={(event) =>
                            setFollowAudio(event.target.checked)
                          }
                          className="peer sr-only"
                        />
                        <span className="flex h-7 items-center rounded-md border border-border px-2 text-[10px] text-muted-foreground transition-colors group-hover:border-input group-hover:text-foreground peer-checked:border-primary peer-checked:bg-secondary peer-checked:text-primary">
                          Follow
                        </span>
                      </label>
                      <Button
                        variant="ghost"
                        type="button"
                        aria-label="Scroll to current subtitle"
                        title="Scroll to current subtitle"
                        onClick={scrollToCurrentSubtitle}
                        disabled={!subtitleCues.length}
                        className="flex h-7 shrink-0 items-center rounded-md border border-border px-2 text-[10px] text-muted-foreground transition-colors hover:border-input hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        Current
                      </Button>
                    </div>
                  )}
                  <div
                    role="tablist"
                    aria-label="Subtitle editing view"
                    className="flex h-8 shrink-0 items-center rounded border border-border bg-background p-0.5"
                  >
                    <Button
                      type="button"
                      role="tab"
                      aria-label="Timeline view"
                      aria-selected={subtitleView === "timeline"}
                      onClick={() => setSubtitleView("timeline")}
                      variant={
                        subtitleView === "timeline" ? "secondary" : "ghost"
                      }
                      className="h-6 px-2 text-xs"
                    >
                      Timeline
                    </Button>
                    <Button
                      type="button"
                      role="tab"
                      aria-label="Subtitle table view"
                      aria-selected={subtitleView === "table"}
                      onClick={() => setSubtitleView("table")}
                      variant={subtitleView === "table" ? "secondary" : "ghost"}
                      className="h-6 px-2 text-xs"
                    >
                      Cue table
                    </Button>
                  </div>
                </div>
              </div>
              <div className="min-h-0 flex-1 overflow-hidden">
                {subtitleView === "table" ? (
                  <SubtitleCueTable
                    cues={subtitleCues}
                    selectedId={selected?.id}
                    playheadMs={playheadMs}
                    onSelect={handleTimelineSelect}
                    onChange={(cue) => updateSubtitle(cue)}
                    onDelete={removeSubtitleCue}
                    followAudio={followAudio}
                    scrollToCurrentRef={scrollToCurrentRef}
                  />
                ) : (
                  <LocalEditorTimeline
                    videoUrl={videoUrl}
                    durationMs={durationMs}
                    fps={remotionFps}
                    subtitleCues={subtitleCues}
                    wordLevelTiming={useSubtitleWordTimings}
                    waveformStartMs={
                      resolveProjectExportStartSeconds(
                        videoUrl,
                        playbackStartMs / 1000,
                        playbackStartMs / 1000,
                      ) * 1000
                    }
                    soundEvents={soundEvents}
                    selectedSoundEventId={selectedSoundEventId}
                    showSoundEventsInPreview={showSoundEventsInPreview}
                    onSoundEventSelect={(event) => {
                      setSelectedSoundEventId(event.id);
                      setSelectedCueIds([]);
                      subtitleSelectionAnchorRef.current = null;
                      handleSeek(event.startMs);
                    }}
                    onSoundEventsPreviewChange={setShowSoundEventsInPreview}
                    hook={hook}
                    layoutSegments={effectiveLayoutSegments}
                    selectedLayoutSegmentId={selectedLayoutSegmentId}
                    onLayoutSelect={handleLayoutSelect}
                    onLayoutDeselect={() => {
                      finishGameplayFraming();
                      setSelectedLayoutSegmentId(null);
                    }}
                    selectedId={selected?.id}
                    selectedCueIds={selectedCueIds.filter((id) =>
                      subtitleCues.some((cue) => cue.id === id),
                    )}
                    onSelect={(cue, type, event) =>
                      handleTimelineSelect(cue, type, {
                        openEditor: false,
                        event,
                      })
                    }
                    onDoubleClick={handleTimelineSelect}
                    onChange={handleTimelineChange}
                    onGroupChange={handleTimelineGroupChange}
                    onChangeStart={beginTimelineEdit}
                    onChangeEnd={endTimelineEdit}
                    playheadMs={playheadMs}
                    onSeek={handleSeek}
                    ref={timelineApiRef}
                    timelineZoom={timelineZoom}
                    frameOpeningCues={chosenZoom === null}
                    onTimelineZoomChange={setTimelineZoom}
                    snapCues={snapCues}
                    markers={markers}
                    selectedMarkerId={selectedMarkerId}
                    onMarkerSelect={selectMarker}
                    onMarkerMove={moveMarker}
                  />
                )}
              </div>
            </div>
            <Button
              variant="ghost"
              type="button"
              role="separator"
              aria-label="Resize preview and timeline"
              aria-orientation="horizontal"
              aria-valuemin={MIN_TIMELINE_HEIGHT}
              aria-valuemax={2000}
              aria-valuenow={Math.round(timelineHeight ?? 320)}
              title="Resize preview and timeline"
              onPointerDown={handleLayoutResizeStart}
              onPointerMove={handleLayoutResizeMove}
              onPointerUp={handleLayoutResizeEnd}
              onPointerCancel={handleLayoutResizeEnd}
              onKeyDown={handleLayoutResizeKeyDown}
              className="group absolute left-0 right-0 top-0 z-40 flex h-2 -translate-y-1/2 cursor-row-resize items-center justify-center border-y border-transparent bg-transparent hover:border-cyan-300/50 focus:border-cyan-300/70 focus:outline-none"
            >
              <span className="h-px w-12 bg-zinc-600/70 transition-colors group-hover:bg-cyan-300" />
            </Button>
          </div>
        </main>
        <aside className="contents" aria-label="Inspector">
          <LocalEditorFeaturePanel
            title={activeFeatureLabel}
            className="relative xl:col-start-2 xl:row-start-1"
            overlay={
              <Button
                variant="ghost"
                type="button"
                role="separator"
                aria-label="Resize details panel"
                aria-orientation="vertical"
                aria-valuemin={MIN_INSPECTOR_WIDTH}
                aria-valuemax={MAX_INSPECTOR_WIDTH}
                aria-valuenow={Math.round(
                  inspectorWidth ?? DEFAULT_INSPECTOR_WIDTH,
                )}
                title="Resize details panel"
                onPointerDown={handleInspectorResizeStart}
                onPointerMove={handleInspectorResizeMove}
                onPointerUp={handleInspectorResizeEnd}
                onPointerCancel={handleInspectorResizeEnd}
                onKeyDown={handleInspectorResizeKeyDown}
                className="group absolute right-0 top-0 z-40 flex h-full w-2 translate-x-1/2 cursor-col-resize items-center justify-center border-x border-transparent bg-transparent hover:border-cyan-300/50 focus:border-cyan-300/70 focus:outline-none"
              >
                <span className="h-12 w-px bg-zinc-600/70 transition-colors group-hover:bg-cyan-300" />
              </Button>
            }
          >
            <div className={activeFeature === "details" ? "" : "sr-only"}>
              <ClipMetadataPanel
                clip={clipMetadata}
                subtitleCues={subtitleCues}
                videoName={videoFile?.name || initialVideoName}
                fps={remotionFps}
                width={outputDimensions.width}
                height={outputDimensions.height}
                sourceWidth={sourceWidth}
                sourceHeight={sourceHeight}
                hashtags={clipMetadata?.hashtags}
                onHashtagsChange={onHashtagsChange}
                sourceMetadata={clipMetadata?.source_metadata}
                masterDuration={masterDuration ?? clipMetadata?.master_duration}
                trimStartSeconds={playbackStartMs / 1000}
                trimEndSeconds={(playbackStartMs + durationMs) / 1000}
                onClipInfoChange={onClipInfoChange}
              />
            </div>
            <section
              className={`overflow-hidden rounded-xl border border-border bg-card ${activeFeature === "subtitles" ? "" : "sr-only"}`}
            >
              <div className="flex items-center justify-between gap-3 px-4 py-3.5">
                <Button
                  variant="ghost"
                  type="button"
                  aria-label="Toggle Subtitles settings"
                  aria-expanded="true"
                  aria-controls="subtitle-settings-panel"
                  onClick={() => setSubtitleView("table")}
                  className="flex min-w-0 items-center gap-2 text-left"
                >
                  <span className="truncate text-sm font-semibold text-foreground">
                    Subtitles
                  </span>
                  <span className="shrink-0 rounded-full border border-border bg-background px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                    {subtitleCues.length}{" "}
                    {subtitleCues.length === 1 ? "cue" : "cues"}
                  </span>
                </Button>
                <div className="flex items-center gap-2">
                  {subtitleCues.length > 0 && (
                    <Button
                      variant="ghost"
                      type="button"
                      aria-label="Export Subtitles"
                      onClick={exportSubtitles}
                      disabled={busy}
                      className="flex h-7 items-center gap-1 rounded-md border border-input px-2 text-[11px] font-semibold text-primary transition-colors hover:border-input hover:bg-accent disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <Download size={14} aria-hidden="true" />
                      Export
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    type="button"
                    aria-label="Open subtitle table"
                    title="Open subtitle table"
                    onClick={() => setSubtitleView("table")}
                    size="icon"
                    className="flex h-7 w-7 items-center justify-center rounded-md text-primary transition-colors hover:bg-accent hover:text-primary"
                  >
                    <FileText size={16} aria-hidden="true" />
                  </Button>
                </div>
              </div>
              <div
                id="subtitle-settings-panel"
                className="border-t border-border px-4 pb-4"
              >
                <section className="border-b border-border pb-3">
                  <Button
                    variant="ghost"
                    type="button"
                    aria-label="Toggle Track actions"
                    aria-expanded={subtitleTrackActionsOpen}
                    aria-controls="subtitle-track-actions-panel"
                    onClick={() => setSubtitleTrackActionsOpen((open) => !open)}
                    className="flex w-full items-center gap-2 py-2 text-left"
                  >
                    <ChevronDown
                      size={15}
                      className={`shrink-0 text-primary transition-transform ${subtitleTrackActionsOpen ? "" : "-rotate-90"}`}
                    />
                    <span className="text-xs font-semibold text-foreground">
                      Track
                    </span>
                  </Button>
                  {subtitleTrackActionsOpen && (
                    <div id="subtitle-track-actions-panel" className="pt-2">
                      <Input
                        ref={subtitleInputRef}
                        type="file"
                        accept=".srt,.vtt,.ass,text/vtt,application/x-subrip"
                        aria-label="Subtitle file"
                        className="hidden"
                        onChange={(event) => {
                          const file = event.target.files?.[0] || null;
                          setPendingSubtitle(file);
                          importSubtitleFile(file);
                        }}
                      />
                      {!subtitleCues.length &&
                        (hasFullProjectSource || hasProjectClipSource) && (
                          <div className="mb-3 rounded-lg border border-border bg-muted/40 p-3 text-xs leading-relaxed">
                            <p className="font-semibold">
                              {hasFullProjectSource
                                ? "No subtitles on this master"
                                : "No subtitles in this clip"}
                            </p>
                            <p className="mt-1 text-muted-foreground">
                              {hasFullProjectSource
                                ? "Choose the spoken language and generate subtitles. Use Save subtitle tracks to update the original captions on all clips."
                                : "Generate subtitles for this clip, or open Edit full video in Projects to transcribe the whole master."}
                            </p>
                          </div>
                        )}
                      <label className="mb-3 block text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                        Audio language
                        <div className="relative mt-1.5">
                          <NativeSelect
                            aria-label="Audio language"
                            value={transcriptionLanguage}
                            onChange={handleTranscriptionLanguageChange}
                            disabled={generatingSubtitles}
                            style={{ colorScheme: "dark" }}
                            className="w-full"
                          >
                            <option
                              value="auto"
                              style={{
                                backgroundColor: "#171e21",
                                color: "#f4f4f5",
                              }}
                            >
                              Auto-detect
                            </option>
                            {Object.entries(SUBTITLE_LANGUAGES).map(
                              ([code, name]) => (
                                <option
                                  key={code}
                                  value={code}
                                  style={{
                                    backgroundColor: "#171e21",
                                    color: "#f4f4f5",
                                  }}
                                >
                                  {name}
                                </option>
                              ),
                            )}
                          </NativeSelect>
                        </div>
                      </label>
                      <div className="grid grid-cols-2 gap-2">
                        <Button
                          variant="ghost"
                          type="button"
                          onClick={handleImport}
                          className="flex w-full items-center justify-center gap-2 rounded-md border border-border bg-transparent px-3 py-2 text-xs font-medium text-foreground transition-colors hover:border-input hover:bg-accent hover:text-primary"
                        >
                          <Upload size={14} />
                          Import subtitles
                        </Button>
                        <Button
                          variant="ghost"
                          type="button"
                          onClick={generateSubtitles}
                          disabled={
                            generatingSubtitles ||
                            (!videoFile &&
                              !hasProjectClipSource &&
                              !hasFullProjectSource)
                          }
                          className="flex w-full items-center justify-center gap-2 rounded-md border border-border bg-transparent px-3 py-2 text-xs font-medium text-foreground transition-colors hover:border-fuchsia-300/30 hover:bg-accent hover:text-primary disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {generatingSubtitles ? (
                            <Loader2 size={14} className="animate-spin" />
                          ) : (
                            <FileText size={14} />
                          )}
                          {generatingSubtitles
                            ? "Transcribing…"
                            : "Generate subtitles"}
                        </Button>
                      </div>
                      <div className="mt-3">
                        <CensorSoundCatalog
                          value={censorSoundId}
                          onChange={setCensorSoundId}
                        />
                      </div>
                      <Button
                        variant="ghost"
                        type="button"
                        aria-label="Make safe to work"
                        onClick={detectAndCensorSubtitles}
                        disabled={
                          busy || generatingCensors || !subtitleCues.length
                        }
                        className="mt-2 flex w-full items-center justify-center gap-2 rounded-md border border-amber-300/20 bg-amber-300/[.06] px-3 py-2 text-xs font-medium text-amber-100 transition-colors hover:bg-amber-300/10 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {generatingCensors ? (
                          <Loader2 size={14} className="animate-spin" />
                        ) : (
                          <ShieldCheck size={14} />
                        )}
                        {generatingCensors
                          ? "Checking subtitles..."
                          : "Make safe to work"}
                      </Button>
                      <p className="mt-1 text-[10px] leading-relaxed text-muted-foreground">
                        Analyzes subtitle text and word timing only. Unclear
                        matches wait for your review.
                      </p>
                      {censorError && (
                        <p
                          className="mt-2 text-xs text-amber-100"
                          role="status"
                        >
                          {censorError}
                        </p>
                      )}
                      <Button
                        variant="ghost"
                        type="button"
                        aria-label="Suggest reactions"
                        onClick={suggestReactions}
                        disabled={
                          busy ||
                          generatingReactions ||
                          !reactionRequestCues(subtitleCues).length
                        }
                        className="mt-2 flex w-full items-center justify-center gap-2 rounded-md border border-violet-300/20 bg-accent px-3 py-2 text-xs font-medium text-primary transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {generatingReactions ? (
                          <Loader2 size={14} className="animate-spin" />
                        ) : (
                          <Blend size={14} />
                        )}
                        {generatingReactions
                          ? "Suggesting…"
                          : "Suggest reactions"}
                      </Button>
                      {!!subtitleReactions.length && (
                        <Button
                          variant="ghost"
                          type="button"
                          aria-label="Edit applied reactions"
                          onClick={editAppliedReactions}
                          disabled={busy || generatingReactions}
                          className="mt-2 flex w-full items-center justify-center gap-2 rounded-md border border-border bg-transparent px-3 py-2 text-xs font-medium text-foreground transition-colors hover:border-input hover:bg-accent hover:text-primary disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          Edit applied reactions
                        </Button>
                      )}
                      {reactionError && (
                        <p
                          className="mt-2 text-xs text-destructive"
                          role="alert"
                        >
                          {reactionError}
                        </p>
                      )}
                      <div className="mt-2">
                        <Button
                          variant="ghost"
                          type="button"
                          aria-label="Clean subtitle dots"
                          onClick={cleanSubtitleDots}
                          disabled={busy || !subtitleCues.length}
                          className="flex w-full items-center justify-center gap-2 rounded-md border border-border bg-transparent px-3 py-2 text-xs font-medium text-foreground transition-colors hover:border-amber-300/30 hover:bg-accent hover:text-primary disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          Clean subtitle dots
                        </Button>
                      </div>
                      {pendingSubtitle && (
                        <p className="mt-2 truncate text-xs text-primary">
                          Ready: {pendingSubtitle.name}
                        </p>
                      )}
                      <div className="mt-3 border-t border-border pt-3">
                        <div className="mb-2 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                          <Languages size={14} className="text-primary" />
                          Translate
                        </div>
                        <div className="space-y-3">
                          <div className="grid grid-cols-2 gap-2">
                            <label className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                              {subtitleTracks?.length && onSubtitleTrackChange
                                ? "Track"
                                : "Source"}
                              <div className="relative mt-1.5">
                                {subtitleTracks?.length &&
                                onSubtitleTrackChange ? (
                                  <NativeSelect
                                    aria-label="Active subtitle track"
                                    value={activeSubtitleTrackId}
                                    onChange={(event) =>
                                      onSubtitleTrackChange(event.target.value)
                                    }
                                    disabled={translatingSubtitles}
                                    style={{ colorScheme: "dark" }}
                                    className="w-full"
                                  >
                                    {subtitleTracks.map((track) => {
                                      const language = String(
                                        track?.language || "und",
                                      ).toLowerCase();
                                      const languageName =
                                        SUBTITLE_LANGUAGES[language] ||
                                        language;
                                      const trackName =
                                        track?.id === "original"
                                          ? "Original"
                                          : track?.label || "Subtitles";
                                      return (
                                        <option
                                          key={track.id}
                                          value={track.id}
                                          style={{
                                            backgroundColor: "#171e21",
                                            color: "#f4f4f5",
                                          }}
                                        >
                                          {languageName} · {trackName}
                                        </option>
                                      );
                                    })}
                                  </NativeSelect>
                                ) : (
                                  <NativeSelect
                                    aria-label="Subtitle source language"
                                    value={subtitleLanguage}
                                    onChange={(event) =>
                                      updateSubtitleLanguage(event.target.value)
                                    }
                                    disabled={translatingSubtitles}
                                    style={{ colorScheme: "dark" }}
                                    className="w-full"
                                  >
                                    {Object.entries(SUBTITLE_LANGUAGES).map(
                                      ([code, name]) => (
                                        <option
                                          key={code}
                                          value={code}
                                          style={{
                                            backgroundColor: "#171e21",
                                            color: "#f4f4f5",
                                          }}
                                        >
                                          {name}
                                        </option>
                                      ),
                                    )}
                                  </NativeSelect>
                                )}
                              </div>
                            </label>
                            <label className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                              Translate to
                              <div className="relative mt-1.5">
                                <NativeSelect
                                  aria-label="Translation target language"
                                  value={translationTarget}
                                  onChange={(event) =>
                                    setTranslationTarget(event.target.value)
                                  }
                                  disabled={translatingSubtitles}
                                  style={{ colorScheme: "dark" }}
                                  className="w-full"
                                >
                                  <option value="" disabled>
                                    Choose a language
                                  </option>
                                  {Object.entries(SUBTITLE_LANGUAGES).map(
                                    ([code, name]) => (
                                      <option
                                        key={code}
                                        value={code}
                                        disabled={code === subtitleLanguage}
                                        style={{
                                          backgroundColor: "#171e21",
                                          color:
                                            code === subtitleLanguage
                                              ? "#a1a1aa"
                                              : "#f4f4f5",
                                        }}
                                      >
                                        {name}
                                        {code === subtitleLanguage
                                          ? " (source)"
                                          : ""}
                                      </option>
                                    ),
                                  )}
                                </NativeSelect>
                              </div>
                            </label>
                          </div>
                          <TranslationModelPicker
                            selection={translation}
                            disabled={translatingSubtitles}
                          />
                          <Button
                            variant="ghost"
                            type="button"
                            aria-label="Translate subtitles"
                            onClick={translateSubtitles}
                            disabled={
                              !!translation.issue ||
                              translatingSubtitles ||
                              !subtitleCues.length ||
                              !translationTarget ||
                              translationTarget === subtitleLanguage
                            }
                            className="flex w-full items-center justify-center gap-2 rounded-md border border-input bg-accent px-3 py-2 text-xs font-medium text-primary transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-45"
                          >
                            {translatingSubtitles ? (
                              <Loader2 size={14} className="animate-spin" />
                            ) : (
                              <Languages size={14} />
                            )}
                            {translatingSubtitles
                              ? "Translating…"
                              : "Translate subtitles"}
                          </Button>
                        </div>
                      </div>
                    </div>
                  )}
                </section>
                {censorReview?.pending?.length > 0 && (
                  <div className="border-b border-border py-3">
                    <SubtitleCensorReviewPanel
                      candidates={censorReview.pending}
                      onCensor={resolveCensorReview}
                      onSkip={skipCensorReview}
                    />
                  </div>
                )}
                {reactionReview && (
                  <div className="border-b border-border py-3">
                    <SubtitleReactionReviewPanel
                      suggestions={reactionReview}
                      style={reactionReviewStyle}
                      loading={generatingReactions}
                      error={reactionError}
                      onChange={setReactionReview}
                      onStyleChange={setReactionReviewStyle}
                      onRetry={suggestReactions}
                      onClose={() => {
                        setReactionReview(null);
                        setEditingAppliedReactions(false);
                        setReactionError("");
                      }}
                      title={
                        editingAppliedReactions
                          ? "Edit applied reactions"
                          : "Review reactions"
                      }
                      description={
                        editingAppliedReactions
                          ? "Adjust the emoji layer already applied to this subtitle track."
                          : undefined
                      }
                      onApply={applyReactionReview}
                    />
                  </div>
                )}
                <section className="pt-3">
                  <Button
                    variant="ghost"
                    type="button"
                    aria-label="Toggle Cue editing"
                    aria-expanded={cueEditingOpen}
                    aria-controls="subtitle-cue-editing-panel"
                    onClick={() => setSubtitleCueEditingOpen((open) => !open)}
                    className="flex w-full items-center gap-2 py-2 text-left"
                  >
                    <ChevronDown
                      size={15}
                      className={`shrink-0 text-primary transition-transform ${cueEditingOpen ? "" : "-rotate-90"}`}
                    />
                    <span className="text-xs font-semibold text-foreground">
                      Style
                    </span>
                  </Button>
                  {cueEditingOpen && (
                    <div id="subtitle-cue-editing-panel" className="pt-2">
                      <LocalEditorSubtitleStyleInspector
                        style={subtitleStyle}
                        renderWidth={outputDimensions.width}
                        renderHeight={outputDimensions.height}
                        onChange={updateSubtitleStyle}
                        onRemove={removeSubtitles}
                        hasCues={subtitleCues.length > 0}
                        subtitleTimingMode={subtitleTimingMode}
                        onSubtitleTimingModeChange={applySubtitleTimingMode}
                      />
                    </div>
                  )}
                </section>
              </div>
            </section>
            <section
              className={`overflow-hidden rounded-xl border border-border bg-card ${activeFeature === "viral-hook" ? "" : "sr-only"}`}
            >
              <div className="flex items-center justify-between gap-3 px-4 py-3.5">
                <Button
                  variant="ghost"
                  type="button"
                  aria-label="Toggle Viral Hook settings"
                  aria-expanded={hookOpen}
                  aria-controls="viral-hook-settings-panel"
                  onClick={() => setHookOpen((open) => !open)}
                  className="flex min-w-0 items-center gap-2 text-left"
                >
                  <ChevronDown
                    size={15}
                    className={`text-primary transition-transform ${hookOpen ? "" : "-rotate-90"}`}
                  />
                  <span className="truncate text-sm font-semibold text-foreground">
                    Viral Hook
                  </span>
                  <span className="shrink-0 rounded-full border border-border bg-background px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                    {hook ? "Set" : "Not set"}
                  </span>
                </Button>
                <Button
                  variant="ghost"
                  type="button"
                  onClick={addHook}
                  className="flex h-7 shrink-0 items-center gap-1 rounded-md border border-input px-2 text-[11px] font-semibold text-primary transition-colors hover:border-input hover:bg-amber-500/10"
                >
                  {hook ? <RotateCcw size={12} /> : <Plus size={12} />}
                  {hook ? "Reset hook" : "Add Viral Hook"}
                </Button>
              </div>
              {hookOpen && (
                <div
                  id="viral-hook-settings-panel"
                  className="border-t border-border px-4 pb-4 pt-3"
                >
                  <LocalEditorHookInspector
                    hook={selected?.type === "hook" ? selectedCue : hook}
                    onChange={updateHook}
                    onRemove={removeHook}
                    renderWidth={hookRenderWidth}
                    renderHeight={hookRenderHeight}
                  />
                </div>
              )}
            </section>
            <div
              role="region"
              aria-label="Project context"
              className={`space-y-4 ${activeFeature === "project" ? "" : "sr-only"}`}
            >
              {sidePanel || (
                <p className="border-b border-border pb-3 text-xs leading-5 text-muted-foreground">
                  Open the editor from a project to see project actions.
                </p>
              )}
            </div>
            <div
              role="region"
              aria-label="Version History context"
              className={`space-y-4 ${activeFeature === "versions" ? "" : "sr-only"}`}
            >
              {renderedVersionHistoryPanel || (
                <p className="rounded-xl border border-border bg-card p-4 text-xs leading-5 text-muted-foreground">
                  Version history is available for saved project versions.
                </p>
              )}
            </div>
          </LocalEditorFeaturePanel>
        </aside>
      </div>
      {footer && (
        <div className="border-t border-border px-6 py-3">{footer}</div>
      )}
      {projectsDialog}
      {editingSubtitle && (
        <SubtitleCueModal
          cue={
            selected?.type === "subtitle"
              ? selectedCue || editingSubtitle
              : editingSubtitle
          }
          onClose={() => setEditingSubtitle(null)}
          showWordTimings={
            (hasProjectClipSource ||
              subtitleTracks?.some(
                (track) => track?.id === activeSubtitleTrackId,
              )) &&
            useSubtitleWordTimings
          }
          onDelete={removeSubtitleCue}
          onSave={(cue) => {
            updateSubtitle(cue);
            setEditingSubtitle(null);
          }}
        />
      )}
    </div>
  );
}
