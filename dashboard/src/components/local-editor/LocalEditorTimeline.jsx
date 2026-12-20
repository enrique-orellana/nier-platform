import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Bookmark } from "lucide-react";
import { moveCue, resizeCue } from "../../editor/timelineModel";
import AudioWaveform from "./AudioWaveform";
import SoundEventTrack from "./SoundEventTrack";
import { formatClock } from "./localEditorExport";
import { cueCaptionsForRender } from "./localEditorRender";
import { Button } from "../ui";

const TRACK_LABEL_WIDTH = 144;
const BASE_PIXELS_PER_SECOND = 80;
const MIN_LANE_WIDTH = 760;
const MIN_TIMELINE_ZOOM = 0.0001;
const MAX_TIMELINE_ZOOM = 4;
const CUE_SNAP_THRESHOLD_PX = 10;
const CUE_TRACK_MIN_HEIGHT = 48;
const CUE_BLOCK_HEIGHT = 40;
const CUE_LANE_PITCH = 44;
const CUE_TRACK_INSET = 4;
const TRACK_LABEL_CLASSES =
  "flex w-36 shrink-0 items-center gap-2 border-r border-border bg-muted/40 px-3 text-[11px] font-medium tracking-wide text-muted-foreground";

const getCueBackground = (color) =>
  `color-mix(in srgb, ${color} 60%, hsl(var(--background)))`;

const clampPercent = (value) => Math.max(0, Math.min(100, value));

const getSubtitleCueBounds = (captions, fallbackCue) => {
  const timedCaptions = (Array.isArray(captions) ? captions : []).filter(
    (caption) =>
      Number.isFinite(Number(caption?.startMs)) &&
      Number.isFinite(Number(caption?.endMs)) &&
      Number(caption.endMs) > Number(caption.startMs),
  );
  if (!timedCaptions.length) {
    return {
      startMs: Number(fallbackCue?.startMs) || 0,
      endMs: Number(fallbackCue?.endMs) || 0,
    };
  }
  return {
    startMs: Math.min(
      ...timedCaptions.map((caption) => Number(caption.startMs)),
    ),
    endMs: Math.max(...timedCaptions.map((caption) => Number(caption.endMs))),
  };
};

const getCueLaneLayout = (cues) => {
  const laneEndTimes = [];
  const laneByCueId = new Map();
  const orderedCues = cues
    .map((cue, index) => ({
      cue,
      index,
      startMs: Number(cue?.startMs) || 0,
      endMs: Number(cue?.endMs) || 0,
    }))
    .sort(
      (left, right) =>
        left.startMs - right.startMs ||
        left.endMs - right.endMs ||
        left.index - right.index,
    );

  for (const { cue, startMs, endMs } of orderedCues) {
    let laneIndex = laneEndTimes.findIndex((laneEndMs) => laneEndMs <= startMs);
    if (laneIndex === -1) laneIndex = laneEndTimes.length;
    laneEndTimes[laneIndex] = endMs;
    laneByCueId.set(cue.id, laneIndex);
  }

  return {
    laneByCueId,
    laneCount: Math.max(1, laneEndTimes.length),
  };
};

const findNearestCueEdge = (
  timeMs,
  cues,
  excludedCueIds,
  thresholdMs,
  targetEdgeKey,
  playheadMs,
) => {
  const playheadPosition = Number(playheadMs);
  if (Number.isFinite(playheadPosition)) {
    const snappedPlayheadPosition = Math.round(playheadPosition);
    if (Math.abs(snappedPlayheadPosition - timeMs) <= thresholdMs)
      return snappedPlayheadPosition;
  }

  let nearestEdge = null;
  let nearestDistance = thresholdMs + 1;

  for (const item of cues) {
    if (excludedCueIds.has(item.parentCueId || item.id)) continue;
    const edge = item[targetEdgeKey];
    const distance = Math.abs(edge - timeMs);
    if (distance <= thresholdMs && distance < nearestDistance) {
      nearestEdge = edge;
      nearestDistance = distance;
    }
  }
  return nearestEdge;
};

const snapCueRangeDelta = (
  startMs,
  endMs,
  deltaMs,
  cues,
  excludedCueIds,
  thresholdMs,
  minDeltaMs,
  maxDeltaMs,
) => {
  let snappedDelta = deltaMs;
  let nearestDistance = thresholdMs + 1;
  for (const item of cues) {
    if (excludedCueIds.has(item.parentCueId || item.id)) continue;
    for (const [movingEdge, targetEdge] of [
      [startMs, item.endMs],
      [endMs, item.startMs],
    ]) {
      const candidateDelta = targetEdge - movingEdge;
      const distance = Math.abs(candidateDelta - deltaMs);
      if (
        distance <= thresholdMs &&
        distance < nearestDistance &&
        candidateDelta >= minDeltaMs &&
        candidateDelta <= maxDeltaMs
      ) {
        snappedDelta = candidateDelta;
        nearestDistance = distance;
      }
    }
  }
  return snappedDelta;
};

function CueBlock({
  cue,
  laneIndex = 0,
  allCues = [],
  snapEnabled = false,
  durationMs,
  playheadMs,
  color,
  current,
  selected,
  selectedCueGroup = [],
  onSelect,
  onDoubleClick,
  onChange,
  onGroupChange,
  onChangeStart,
  onChangeEnd,
}) {
  const blockRef = useRef(null);
  const suppressClickRef = useRef(false);

  const beginDrag = (event, mode) => {
    event.preventDefault();
    event.stopPropagation();
    onChangeStart?.();
    const originX = event.clientX;
    const group =
      mode === "move" && selected && selectedCueGroup.length > 1
        ? selectedCueGroup.map((item) => ({ ...item }))
        : [{ ...cue }];
    const preserveSelectionOnDrag = selected && selectedCueGroup.length > 1;
    const groupStart = Math.min(...group.map((item) => item.startMs));
    const groupEnd = Math.max(...group.map((item) => item.endMs));
    const groupIds = new Set(
      group.flatMap((item) => [item.id, item.parentCueId].filter(Boolean)),
    );
    const width =
      blockRef.current?.parentElement?.getBoundingClientRect().width || 1;
    const snapThresholdMs = (CUE_SNAP_THRESHOLD_PX / width) * durationMs;
    let moved = false;
    const update = (moveEvent) => {
      const delta = ((moveEvent.clientX - originX) / width) * durationMs;
      if (Math.abs(moveEvent.clientX - originX) > 1) moved = true;
      if (mode !== "move") {
        const resizedCue = resizeCue(group[0], mode, delta, durationMs);
        if (!snapEnabled) {
          onChange(resizedCue);
          return;
        }
        const edgeMs = mode === "start" ? resizedCue.startMs : resizedCue.endMs;
        const snapEdge = findNearestCueEdge(
          edgeMs,
          allCues,
          groupIds,
          snapThresholdMs,
          mode === "start" ? "endMs" : "startMs",
          playheadMs,
        );
        if (snapEdge === null) {
          onChange(resizedCue);
          return;
        }
        const snapDelta = delta + snapEdge - edgeMs;
        const snappedCue = resizeCue(group[0], mode, snapDelta, durationMs);
        const snappedEdge =
          mode === "start" ? snappedCue.startMs : snappedCue.endMs;
        onChange(snappedEdge === snapEdge ? snappedCue : resizedCue);
        return;
      }

      const minDelta = -groupStart;
      const maxDelta = durationMs - groupEnd;
      const boundedDelta = Math.max(minDelta, Math.min(maxDelta, delta));
      const nextDelta = snapEnabled
        ? snapCueRangeDelta(
            groupStart,
            groupEnd,
            boundedDelta,
            allCues,
            groupIds,
            snapThresholdMs,
            minDelta,
            maxDelta,
          )
        : boundedDelta;
      const updates = group.map((item) => moveCue(item, nextDelta, durationMs));
      if (updates.length > 1) onGroupChange?.(updates);
      else onChange(updates[0]);
    };
    const stop = () => {
      if (moved && preserveSelectionOnDrag) {
        suppressClickRef.current = true;
        window.setTimeout(() => {
          suppressClickRef.current = false;
        }, 0);
      }
      window.removeEventListener("pointermove", update);
      onChangeEnd?.();
      window.removeEventListener("pointerup", stop);
    };
    window.addEventListener("pointermove", update);
    window.addEventListener("pointerup", stop, { once: true });
  };

  const left = clampPercent((cue.startMs / durationMs) * 100);
  const width = Math.max(
    0,
    Math.min(100 - left, ((cue.endMs - cue.startMs) / durationMs) * 100),
  );

  return (
    <div
      ref={blockRef}
      role="button"
      tabIndex={0}
      aria-label={cue.text || "Timeline cue"}
      aria-pressed={selected}
      data-cue-lane={laneIndex}
      data-current-cue={current ? "true" : "false"}
      data-cue-state={
        current && selected
          ? "selected-current"
          : current
            ? "current"
            : selected
              ? "selected"
              : "normal"
      }
      onClick={(event) => {
        if (suppressClickRef.current) {
          suppressClickRef.current = false;
          return;
        }
        onSelect(cue, event);
      }}
      onDoubleClick={() => onDoubleClick?.(cue)}
      onPointerDown={(event) => beginDrag(event, "move")}
      onKeyDown={(event) => event.key === "Enter" && onSelect(cue, event)}
      className={`group/cue absolute rounded-md border px-2 py-1 text-left text-[11px] font-medium text-white shadow-sm transition-[filter,box-shadow,border-color] hover:brightness-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${selected ? (current ? "border-primary border-dashed" : "border-white/70 border-dashed") : current ? "border-primary border-solid" : "border-white/20 border-solid hover:border-white/40"}`}
      style={{
        left: `${left}%`,
        width: `${width}%`,
        top: `${CUE_TRACK_INSET + laneIndex * CUE_LANE_PITCH}px`,
        height: `${CUE_BLOCK_HEIGHT}px`,
        background: getCueBackground(color),
        zIndex: selected ? 10 : 1,
      }}
    >
      {!current && !selected && (
        <>
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-1.5 z-0 w-0 border-l border-dashed border-white/55 opacity-0 transition-opacity group-hover/cue:opacity-100"
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 right-1.5 z-0 w-0 border-r border-dashed border-white/55 opacity-0 transition-opacity group-hover/cue:opacity-100"
          />
        </>
      )}
      <span className="pointer-events-none relative z-10 block truncate">
        {cue.text || "Untitled cue"}
      </span>
      <Button
        variant="ghost"
        size="icon"
        type="button"
        aria-label="Resize cue start"
        className="absolute inset-y-0 left-0 z-20 h-full min-h-0 min-w-0 cursor-ew-resize rounded-none border-0 bg-transparent p-0 opacity-0 transition-colors group-hover/cue:opacity-100 hover:bg-transparent focus-visible:opacity-100 focus-visible:ring-1 focus-visible:ring-white/70"
        onPointerDown={(event) => beginDrag(event, "start")}
        style={{ width: "min(12px, 25%)" }}
      />
      <Button
        variant="ghost"
        size="icon"
        type="button"
        aria-label="Resize cue end"
        className="absolute inset-y-0 right-0 z-20 h-full min-h-0 min-w-0 cursor-ew-resize rounded-none border-0 bg-transparent p-0 opacity-0 transition-colors group-hover/cue:opacity-100 hover:bg-transparent focus-visible:opacity-100 focus-visible:ring-1 focus-visible:ring-white/70"
        onPointerDown={(event) => beginDrag(event, "end")}
        style={{ width: "min(12px, 25%)" }}
      />
    </div>
  );
}

const layoutLabel = (format) =>
  format === "streamer_stack" ? "Streamer" : "Standard";

const layoutColor = (format) =>
  format === "streamer_stack" ? "#0e7490" : "#2563eb";

function LayoutSegmentBlock({
  segment,
  durationMs,
  playheadMs,
  selected,
  onSelect,
}) {
  const left = clampPercent((segment.startMs / durationMs) * 100);
  const width = Math.max(
    0,
    Math.min(
      100 - left,
      ((segment.endMs - segment.startMs) / durationMs) * 100,
    ),
  );
  const current = playheadMs >= segment.startMs && playheadMs < segment.endMs;
  const label = layoutLabel(segment.format);
  return (
    <Button
      variant="ghost"
      type="button"
      role="button"
      data-testid="local-editor-layout-segment"
      data-layout-segment-id={segment.id}
      data-layout-format={segment.format}
      data-current-layout={current ? "true" : "false"}
      aria-label={`${label} layout segment`}
      aria-pressed={selected}
      title={`${label} layout · ${segment.startMs}–${segment.endMs} ms`}
      onClick={() => onSelect?.(segment)}
      className={`absolute inset-y-1 overflow-hidden rounded-md border px-2 py-1 text-left text-[11px] font-medium text-white shadow-sm transition-[filter,box-shadow,border-color] hover:border-primary/80 hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${current ? "border-primary shadow-[inset_0_2px_0_hsl(var(--primary))]" : "border-white/20"} ${selected ? "ring-2 ring-primary" : ""}`}
      style={{
        left: `${left}%`,
        width: `${width}%`,
        background: getCueBackground(layoutColor(segment.format)),
        zIndex: selected ? 10 : 1,
      }}
    >
      <span className="pointer-events-none block truncate">{label}</span>
    </Button>
  );
}

function Track({
  label,
  cues,
  sourceCues = cues,
  wordLevelTiming = false,
  selectedWordCueIds = [],
  durationMs,
  timelineWidth,
  gridStyle,
  color,
  playheadMs,
  selectedId,
  selectedCueIds = [],
  onSelect,
  onWordCueSelect,
  onDoubleClick,
  onChange,
  onGroupChange,
  onChangeStart,
  onChangeEnd,
  snapEnabled,
  testId,
}) {
  const layoutCues = wordLevelTiming ? sourceCues : cues;
  const { laneByCueId, laneCount } = getCueLaneLayout(layoutCues);
  const sourceCueById = new Map(sourceCues.map((cue) => [cue.id, cue]));
  const sourceCueForDisplay = (cue) =>
    cue.parentCueId ? sourceCueById.get(cue.parentCueId) || cue : cue;
  const updateDisplayCue = (cue) => {
    if (!cue.parentCueId) {
      onChange?.(cue);
      return;
    }
    const parentCue = sourceCueById.get(cue.parentCueId);
    const wordIndex = Number(cue.wordCaptionIndex);
    if (!parentCue || !Number.isInteger(wordIndex)) return;

    const captions = cueCaptionsForRender(parentCue);
    const previous = captions[wordIndex];
    if (!previous) return;
    const lowerBound =
      wordIndex > 0 ? Number(captions[wordIndex - 1].endMs) : 0;
    const upperBound =
      wordIndex + 1 < captions.length
        ? Number(captions[wordIndex + 1].startMs)
        : durationMs;
    const requestedStart = Number(cue.startMs);
    const requestedEnd = Number(cue.endMs);
    let startMs = Number(previous.startMs);
    let endMs = Number(previous.endMs);
    const isMove = requestedStart !== startMs && requestedEnd !== endMs;
    if (isMove && captions.length === 1) {
      const delta = Math.max(
        -startMs,
        Math.min(durationMs - endMs, requestedStart - startMs),
      );
      const nextCaption = {
        ...previous,
        startMs: startMs + delta,
        endMs: endMs + delta,
      };
      const bounds = getSubtitleCueBounds([nextCaption], parentCue);
      onChange?.({
        ...parentCue,
        ...bounds,
        captions: [nextCaption],
      });
      return;
    }
    if (
      !Number.isFinite(lowerBound) ||
      !Number.isFinite(upperBound) ||
      upperBound <= lowerBound ||
      lowerBound >= endMs ||
      upperBound <= startMs
    )
      return;

    if (requestedStart !== startMs && requestedEnd === endMs) {
      startMs = Math.max(lowerBound, Math.min(endMs - 1, requestedStart));
    } else if (requestedStart === startMs && requestedEnd !== endMs) {
      endMs = Math.min(upperBound, Math.max(startMs + 1, requestedEnd));
    } else {
      const wordDuration = Math.min(
        Math.max(1, endMs - startMs),
        upperBound - lowerBound,
      );
      const maxStart = upperBound - wordDuration;
      startMs = Math.max(lowerBound, Math.min(maxStart, requestedStart));
      endMs = startMs + wordDuration;
    }

    const nextCaptions = captions.map((caption, index) =>
      index === wordIndex
        ? { ...caption, text: cue.text, startMs, endMs }
        : caption,
    );
    const bounds = getSubtitleCueBounds(nextCaptions, parentCue);
    onChange?.({
      ...parentCue,
      ...bounds,
      captions: nextCaptions,
      captionTimingSource: parentCue.captionTimingSource || "estimated",
    });
  };
  const updateDisplayCueGroup = (updatedCues) => {
    if (!wordLevelTiming) {
      onGroupChange?.(updatedCues);
      return;
    }

    const updatesByParent = new Map();
    for (const cue of updatedCues) {
      const parentCue = sourceCueById.get(cue.parentCueId);
      const wordIndex = Number(cue.wordCaptionIndex);
      if (!parentCue || !Number.isInteger(wordIndex)) continue;
      const captions = cueCaptionsForRender(parentCue);
      const previous = captions[wordIndex];
      if (!previous) continue;
      if (!updatesByParent.has(parentCue.id)) {
        updatesByParent.set(parentCue.id, {
          parentCue,
          captions,
          selectedIndices: new Set(),
        });
      }
      updatesByParent.get(parentCue.id).selectedIndices.add(wordIndex);
    }
    if (!updatesByParent.size) return;

    const firstUpdate = updatedCues[0];
    const firstParent = sourceCueById.get(firstUpdate?.parentCueId);
    const firstCaption = firstParent
      ? cueCaptionsForRender(firstParent)[Number(firstUpdate.wordCaptionIndex)]
      : null;
    if (!firstCaption) return;
    const requestedDelta =
      Number(firstUpdate.startMs) - Number(firstCaption.startMs);
    let minDelta = -Infinity;
    let maxDelta = Infinity;

    for (const {
      parentCue,
      captions,
      selectedIndices,
    } of updatesByParent.values()) {
      const allIndicesSelected = selectedIndices.size === captions.length;
      if (allIndicesSelected) {
        const bounds = getSubtitleCueBounds(captions, parentCue);
        minDelta = Math.max(minDelta, -bounds.startMs);
        maxDelta = Math.min(maxDelta, durationMs - bounds.endMs);
        continue;
      }
      for (const index of selectedIndices) {
        const caption = captions[index];
        const previousSelected = selectedIndices.has(index - 1);
        const nextSelected = selectedIndices.has(index + 1);
        const lowerBound =
          index > 0 && !previousSelected
            ? Number(captions[index - 1].endMs)
            : 0;
        const upperBound =
          index + 1 < captions.length && !nextSelected
            ? Number(captions[index + 1].startMs)
            : durationMs;
        minDelta = Math.max(minDelta, lowerBound - Number(caption.startMs));
        maxDelta = Math.min(maxDelta, upperBound - Number(caption.endMs));
      }
    }
    if (minDelta > maxDelta) return;
    const delta = Math.max(minDelta, Math.min(maxDelta, requestedDelta));
    const parentUpdates = [];

    for (const {
      parentCue,
      captions,
      selectedIndices,
    } of updatesByParent.values()) {
      const nextCaptions = captions.map((caption, index) =>
        selectedIndices.has(index)
          ? {
              ...caption,
              startMs: Number(caption.startMs) + delta,
              endMs: Number(caption.endMs) + delta,
            }
          : caption,
      );
      const { startMs, endMs } = getSubtitleCueBounds(nextCaptions, parentCue);
      parentUpdates.push({
        ...parentCue,
        startMs,
        endMs,
        captions: nextCaptions,
        captionTimingSource: parentCue.captionTimingSource || "estimated",
      });
    }
    onGroupChange?.(parentUpdates);
  };
  const trackHeight = Math.max(
    CUE_TRACK_MIN_HEIGHT,
    CUE_TRACK_INSET * 2 +
      laneCount * CUE_BLOCK_HEIGHT +
      (laneCount - 1) * (CUE_LANE_PITCH - CUE_BLOCK_HEIGHT),
  );

  return (
    <div
      data-testid={testId}
      className="flex min-h-12 w-full items-stretch border-b border-border last:border-b-0"
      style={{ minHeight: `${trackHeight}px` }}
    >
      <div
        className={TRACK_LABEL_CLASSES}
        title={
          testId === "local-editor-subtitles-track"
            ? "Shift-click to select a cue range. Ctrl/Cmd-click to add or remove cues. Drag a selected cue to move the group."
            : undefined
        }
      >
        {testId === "local-editor-subtitles-track" ? (
          <div className="min-w-0">
            <div>{label}</div>
            {(wordLevelTiming
              ? selectedWordCueIds.length
              : selectedCueIds.length) > 1 && (
              <div className="mt-0.5 text-[9px] leading-tight text-muted-foreground">
                {wordLevelTiming
                  ? selectedWordCueIds.length
                  : selectedCueIds.length}{" "}
                selected · drag to move
              </div>
            )}
          </div>
        ) : (
          label
        )}
      </div>
      <div
        className="relative shrink-0 bg-background/60"
        style={{ width: `${timelineWidth}px`, ...gridStyle }}
      >
        {wordLevelTiming &&
          sourceCues.map((cue) => {
            const { startMs, endMs } = getSubtitleCueBounds(
              cueCaptionsForRender(cue),
              cue,
            );
            const left = clampPercent((startMs / durationMs) * 100);
            const width = Math.max(
              0,
              Math.min(100 - left, ((endMs - startMs) / durationMs) * 100),
            );
            const laneIndex = laneByCueId.get(cue.id) || 0;
            return (
              <div
                key={`range-${cue.id}`}
                aria-hidden="true"
                data-testid="local-editor-parent-cue-range"
                data-parent-cue-id={cue.id}
                className="pointer-events-none absolute rounded-md border border-dashed border-violet-300/70"
                style={{
                  left: `${left}%`,
                  width: `${width}%`,
                  top: `${CUE_TRACK_INSET + laneIndex * CUE_LANE_PITCH - 3}px`,
                  height: `${CUE_BLOCK_HEIGHT + 6}px`,
                  zIndex: 0,
                }}
              />
            );
          })}
        {cues.map((cue) => {
          const sourceCueId = cue.parentCueId || cue.id;
          return (
            <CueBlock
              key={cue.id}
              cue={cue}
              laneIndex={laneByCueId.get(sourceCueId) || 0}
              allCues={cues}
              snapEnabled={snapEnabled}
              durationMs={durationMs}
              playheadMs={playheadMs}
              color={color}
              current={playheadMs >= cue.startMs && playheadMs < cue.endMs}
              selected={
                wordLevelTiming
                  ? selectedWordCueIds.includes(cue.id)
                  : selectedId === cue.id || selectedCueIds.includes(cue.id)
              }
              selectedCueIds={selectedCueIds}
              selectedCueGroup={
                wordLevelTiming
                  ? cues.filter((item) => selectedWordCueIds.includes(item.id))
                  : sourceCues.filter((item) =>
                      selectedCueIds.includes(item.id),
                    )
              }
              onSelect={(item, event) => {
                if (item.parentCueId) onWordCueSelect?.(item, event);
                onSelect?.(sourceCueForDisplay(item), event);
              }}
              onDoubleClick={(item) =>
                onDoubleClick?.(sourceCueForDisplay(item))
              }
              onChange={updateDisplayCue}
              onGroupChange={updateDisplayCueGroup}
              onChangeStart={onChangeStart}
              onChangeEnd={onChangeEnd}
            />
          );
        })}
      </div>
    </div>
  );
}

const LocalEditorTimeline = forwardRef(function LocalEditorTimeline(
  {
    videoUrl = "",
    durationMs = 1,
    fps = 30,
    subtitleCues = [],
    wordLevelTiming = false,
    waveformStartMs = 0,
    soundEvents = [],
    selectedSoundEventId = null,
    showSoundEventsInPreview = true,
    onSoundEventSelect,
    onSoundEventsPreviewChange,
    hook = null,
    layoutSegments = [],
    selectedLayoutSegmentId = null,
    onLayoutSelect,
    onLayoutDeselect,
    selectedId,
    selectedCueIds = [],
    onSelect,
    onDoubleClick,
    onChange,
    onGroupChange,
    onChangeStart,
    onChangeEnd,
    playheadMs = 0,
    onSeek,
    timelineZoom = 1,
    frameOpeningCues = false,
    onTimelineZoomChange,
    snapCues = true,
    markers = [],
    selectedMarkerId = null,
    onMarkerSelect,
    onMarkerMove,
  },
  apiRef,
) {
  const timelineRef = useRef(null);
  const seekRulerRef = useRef(null);
  const playheadDragRef = useRef(null);
  const suppressSeekClickRef = useRef(false);
  const markerDragRef = useRef(null);
  const suppressMarkerClickRef = useRef(null);
  const [draggedMarker, setDraggedMarker] = useState(null);
  const [selectedWordCueIds, setSelectedWordCueIds] = useState([]);
  const wordSelectionAnchorRef = useRef(null);
  const safeDuration = Math.max(1, durationMs);
  const timelineWidth = Math.max(
    MIN_LANE_WIDTH,
    Math.ceil((safeDuration / 1000) * BASE_PIXELS_PER_SECOND * timelineZoom),
  );
  const canvasWidth = TRACK_LABEL_WIDTH + timelineWidth;
  const durationSeconds = safeDuration / 1000;
  // Keep the opening subtitles in view without seeking past the introduction.
  useLayoutEffect(() => {
    if (!frameOpeningCues || !subtitleCues.length || playheadMs > 0) return;
    const available = timelineRef.current.clientWidth - TRACK_LABEL_WIDTH - 16;
    if (available <= 0) return;
    const first = subtitleCues.reduce((earliest, cue) =>
      cue.startMs < earliest.startMs ? cue : earliest,
    );
    // The player can still be reporting a placeholder duration before metadata.
    const firstEnd = first.endMs / 1000;
    if (!Number.isFinite(firstEnd) || firstEnd > durationSeconds) return;
    const openingSeconds = Math.min(durationSeconds, firstEnd + 8);
    onTimelineZoomChange?.(
      Math.max(
        MIN_TIMELINE_ZOOM,
        Math.min(1, available / (openingSeconds * BASE_PIXELS_PER_SECOND)),
      ),
    );
  }, [
    frameOpeningCues,
    subtitleCues,
    playheadMs,
    durationSeconds,
    onTimelineZoomChange,
  ]);

  const tickSeconds = Math.max(
    5,
    Math.ceil((120 * durationSeconds) / timelineWidth / 5) * 5,
    Math.ceil(durationSeconds / 500),
  );
  const tickCount = Math.ceil(durationSeconds / tickSeconds);
  const hookCues = hook ? [hook] : [];
  const timelineSubtitleCues = wordLevelTiming
    ? subtitleCues.flatMap((cue) =>
        cueCaptionsForRender(cue).map((caption, wordCaptionIndex) => ({
          ...cue,
          id: `${cue.id}-word-${wordCaptionIndex}`,
          parentCueId: cue.id,
          wordCaptionIndex,
          text: caption.text,
          startMs: caption.startMs,
          endMs: caption.endMs,
        })),
      )
    : subtitleCues;
  useEffect(() => {
    if (!wordLevelTiming) {
      setSelectedWordCueIds([]);
      wordSelectionAnchorRef.current = null;
    }
  }, [wordLevelTiming]);
  const handleWordCueSelect = (cue, event) => {
    if (!wordLevelTiming || !cue.parentCueId) return;
    const orderedCues = [...timelineSubtitleCues].sort(
      (left, right) => left.startMs - right.startMs || left.endMs - right.endMs,
    );
    const anchorIndex = orderedCues.findIndex(
      (item) => item.id === wordSelectionAnchorRef.current,
    );
    const cueIndex = orderedCues.findIndex((item) => item.id === cue.id);
    if (event?.shiftKey && anchorIndex >= 0 && cueIndex >= 0) {
      const first = Math.min(anchorIndex, cueIndex);
      const last = Math.max(anchorIndex, cueIndex);
      setSelectedWordCueIds(
        orderedCues.slice(first, last + 1).map((item) => item.id),
      );
    } else if (event?.ctrlKey || event?.metaKey) {
      setSelectedWordCueIds((current) =>
        current.includes(cue.id)
          ? current.filter((id) => id !== cue.id)
          : [...current, cue.id],
      );
    } else {
      setSelectedWordCueIds([cue.id]);
    }
    wordSelectionAnchorRef.current = cue.id;
  };
  const rulerMarks = Array.from(
    { length: tickCount },
    (_, index) => ((index * tickSeconds) / durationSeconds) * 100,
  );
  if (((100 - rulerMarks.at(-1)) * timelineWidth) / 100 < 100) rulerMarks.pop();
  rulerMarks.push(100);
  const gridStyle = {
    backgroundImage:
      "linear-gradient(to right, hsl(var(--border) / 0.45) 1px, transparent 1px)",
    backgroundSize: `${(timelineWidth * tickSeconds) / durationSeconds}px 100%`,
  };

  const zoomToFit = useCallback(() => {
    const visibleWidth = timelineRef.current?.clientWidth || 0;
    if (!visibleWidth) return;
    const availableTimelineWidth = Math.max(
      1,
      visibleWidth - TRACK_LABEL_WIDTH - 16,
    );
    const baseTimelineWidth = Math.max(
      MIN_LANE_WIDTH,
      Math.ceil(durationSeconds * BASE_PIXELS_PER_SECOND),
    );
    const nextZoom = Math.max(
      MIN_TIMELINE_ZOOM,
      Math.min(MAX_TIMELINE_ZOOM, availableTimelineWidth / baseTimelineWidth),
    );
    onTimelineZoomChange?.(Number(nextZoom.toPrecision(6)));
  }, [durationSeconds, onTimelineZoomChange]);

  useImperativeHandle(apiRef, () => ({ zoomToFit }), [zoomToFit]);

  useEffect(() => {
    const container = timelineRef.current;
    if (!container?.clientWidth) return;
    const playheadX =
      TRACK_LABEL_WIDTH +
      (Math.max(0, Math.min(safeDuration, playheadMs)) / safeDuration) *
        timelineWidth;
    const visibleStart = container.scrollLeft + TRACK_LABEL_WIDTH;
    const visibleEnd = container.scrollLeft + container.clientWidth - 24;
    if (playheadX < visibleStart || playheadX > visibleEnd) {
      container.scrollLeft = Math.max(
        0,
        playheadX - container.clientWidth * 0.5,
      );
    }
  }, [playheadMs, safeDuration, timelineWidth]);

  const seekAtClientX = (clientX, rect) => {
    const timeMs = Math.max(
      0,
      Math.min(
        safeDuration,
        ((clientX - rect.left) / rect.width) * safeDuration,
      ),
    );
    onSeek?.(timeMs);
  };

  const seek = (event) => {
    if (suppressSeekClickRef.current && event.detail > 0) {
      suppressSeekClickRef.current = false;
      return;
    }
    onLayoutDeselect?.();
    seekAtClientX(
      event.clientX,
      (seekRulerRef.current || event.currentTarget).getBoundingClientRect(),
    );
  };

  const beginPlayheadDrag = (event) => {
    if (event.button !== 0) return;
    const ruler = event.currentTarget;
    playheadDragRef.current = event.pointerId;
    suppressSeekClickRef.current = true;
    ruler.setPointerCapture?.(event.pointerId);
    onLayoutDeselect?.();
    seekAtClientX(
      event.clientX,
      (seekRulerRef.current || ruler).getBoundingClientRect(),
    );
  };

  const updatePlayheadDrag = (event) => {
    if (playheadDragRef.current !== event.pointerId) return;
    seekAtClientX(
      event.clientX,
      (seekRulerRef.current || event.currentTarget).getBoundingClientRect(),
    );
  };

  const endPlayheadDrag = (event) => {
    if (playheadDragRef.current !== event.pointerId) return;
    playheadDragRef.current = null;
    window.setTimeout(() => {
      suppressSeekClickRef.current = false;
    }, 0);
  };

  const markerTimeFromClientX = (clientX) => {
    const canvas = timelineRef.current?.querySelector(
      '[data-testid="local-editor-timeline-canvas"]',
    );
    if (!canvas) return 0;
    const rect = canvas.getBoundingClientRect();
    return Math.max(
      0,
      Math.min(
        safeDuration,
        ((clientX - rect.left - TRACK_LABEL_WIDTH) / timelineWidth) *
          safeDuration,
      ),
    );
  };

  const beginMarkerDrag = (event, markerId, markerTimeMs) => {
    if (markerDragRef.current) return;
    event.stopPropagation();
    const drag = {
      markerId,
      originTimeMs: markerTimeMs,
      moved: false,
      eventPrefix: event.type.startsWith("pointer") ? "pointer" : "mouse",
    };
    markerDragRef.current = drag;
    setDraggedMarker({ id: markerId, timeMs: markerTimeMs });

    const update = (moveEvent) => {
      if (markerDragRef.current !== drag) return;
      const nextTimeMs = markerTimeFromClientX(moveEvent.clientX);
      if (Math.abs(nextTimeMs - drag.originTimeMs) > 1) {
        drag.moved = true;
        moveEvent.preventDefault();
      }
      setDraggedMarker({ id: markerId, timeMs: nextTimeMs });
    };
    const stop = (upEvent) => {
      if (markerDragRef.current !== drag) return;
      const nextTimeMs = markerTimeFromClientX(upEvent.clientX);
      if (Math.abs(nextTimeMs - drag.originTimeMs) > 1) drag.moved = true;
      if (drag.moved) {
        suppressMarkerClickRef.current = markerId;
        onMarkerMove?.(markerId, nextTimeMs);
        window.setTimeout(() => {
          if (suppressMarkerClickRef.current === markerId)
            suppressMarkerClickRef.current = null;
        }, 0);
      }
      markerDragRef.current = null;
      setDraggedMarker(null);
      window.removeEventListener(`${drag.eventPrefix}move`, update);
      window.removeEventListener(`${drag.eventPrefix}up`, stop);
      if (drag.eventPrefix === "pointer")
        window.removeEventListener("pointercancel", cancel);
    };
    const cancel = () => {
      if (markerDragRef.current !== drag) return;
      markerDragRef.current = null;
      setDraggedMarker(null);
      window.removeEventListener(`${drag.eventPrefix}move`, update);
      window.removeEventListener(`${drag.eventPrefix}up`, stop);
      if (drag.eventPrefix === "pointer")
        window.removeEventListener("pointercancel", cancel);
    };
    window.addEventListener(`${drag.eventPrefix}move`, update);
    window.addEventListener(`${drag.eventPrefix}up`, stop);
    if (drag.eventPrefix === "pointer")
      window.addEventListener("pointercancel", cancel);
  };

  return (
    <div
      data-testid="local-editor-timeline"
      className="flex h-full min-h-0 flex-col overflow-hidden rounded-lg border border-border bg-card shadow-sm"
    >
      <div
        ref={timelineRef}
        data-testid="local-editor-timeline-scroll"
        className="editor-scrollbar min-h-0 flex-1 max-w-full overflow-x-auto overflow-y-auto"
      >
        <div
          data-testid="local-editor-timeline-canvas"
          className="relative"
          style={{ width: `${canvasWidth}px` }}
        >
          <div className="flex h-9 border-b border-border bg-muted/20">
            <div className="flex w-36 shrink-0 items-center border-r border-border bg-muted/60 px-3 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
              Time
            </div>
            <div
              ref={seekRulerRef}
              className="relative h-full shrink-0 cursor-ew-resize select-none touch-none bg-muted/20"
              style={{ width: `${timelineWidth}px`, ...gridStyle }}
              onClick={seek}
              onPointerDown={beginPlayheadDrag}
              onPointerMove={updatePlayheadDrag}
              onPointerUp={endPlayheadDrag}
              onPointerCancel={endPlayheadDrag}
              title="Drag playhead to seek"
              role="slider"
              aria-label="Timeline seek"
              aria-valuemin={0}
              aria-valuemax={safeDuration}
              aria-valuenow={playheadMs}
              tabIndex={0}
            >
              {rulerMarks.map((mark) => (
                <span
                  key={mark}
                  className="absolute top-5 -translate-x-1/2 text-[10px] tabular-nums text-muted-foreground"
                  style={{ left: `${mark}%` }}
                >
                  {formatClock((safeDuration * mark) / 100, fps)}
                </span>
              ))}
              <div
                className="absolute bottom-0 top-0 w-px bg-primary"
                style={{ left: `${(playheadMs / safeDuration) * 100}%` }}
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute top-0 z-20 h-2.5 w-3 -translate-x-1/2 rounded-b-sm bg-primary"
                style={{ left: `${(playheadMs / safeDuration) * 100}%` }}
              />
            </div>
          </div>
          <Track
            testId="local-editor-hook-track"
            label="Viral Hook"
            cues={hookCues}
            durationMs={safeDuration}
            timelineWidth={timelineWidth}
            gridStyle={gridStyle}
            color="#f59e0b"
            playheadMs={playheadMs}
            selectedId={selectedId}
            snapEnabled={false}
            onSelect={(cue) => onSelect?.(cue, "hook")}
            onDoubleClick={(cue) => onDoubleClick?.(cue, "hook")}
            onChange={(cue) => onChange?.(cue, "hook")}
            onChangeStart={onChangeStart}
            onChangeEnd={onChangeEnd}
          />
          <Track
            testId="local-editor-subtitles-track"
            label="Subtitles"
            cues={timelineSubtitleCues}
            sourceCues={subtitleCues}
            wordLevelTiming={wordLevelTiming}
            selectedWordCueIds={selectedWordCueIds}
            onWordCueSelect={handleWordCueSelect}
            durationMs={safeDuration}
            timelineWidth={timelineWidth}
            gridStyle={gridStyle}
            color="#8b5cf6"
            playheadMs={playheadMs}
            selectedId={selectedId}
            selectedCueIds={selectedCueIds}
            snapEnabled={snapCues}
            onSelect={(cue, event) => onSelect?.(cue, "subtitle", event)}
            onDoubleClick={(cue) => onDoubleClick?.(cue, "subtitle")}
            onChange={(cue) => onChange?.(cue, "subtitle")}
            onGroupChange={(cues) => onGroupChange?.(cues, "subtitle")}
            onChangeStart={onChangeStart}
            onChangeEnd={onChangeEnd}
          />
          <SoundEventTrack
            events={soundEvents}
            durationMs={safeDuration}
            timelineWidth={timelineWidth}
            gridStyle={gridStyle}
            playheadMs={playheadMs}
            selectedId={selectedSoundEventId}
            showInPreview={showSoundEventsInPreview}
            onSelect={onSoundEventSelect}
            onTogglePreview={onSoundEventsPreviewChange}
          />
          <div
            data-testid="local-editor-audio-track"
            className="flex min-h-12 w-full items-stretch border-b border-border last:border-b-0"
          >
            <div className={TRACK_LABEL_CLASSES}>Audio</div>
            <div
              className="relative shrink-0 bg-background/60"
              style={{ width: `${timelineWidth}px`, ...gridStyle }}
            >
              <AudioWaveform
                videoUrl={videoUrl}
                durationMs={safeDuration}
                startTimeMs={waveformStartMs}
                sampleCount={Math.max(
                  512,
                  Math.min(4_096, Math.ceil((safeDuration / 1000) * 12)),
                )}
              />
            </div>
          </div>
          <div
            data-testid="local-editor-layout-track"
            className="flex min-h-12 w-full items-stretch border-b border-border last:border-b-0"
          >
            <div
              data-testid="local-editor-layout-track-label"
              className={TRACK_LABEL_CLASSES}
              onClick={() => onLayoutDeselect?.()}
            >
              Layout
            </div>
            <div
              className="relative shrink-0 bg-background/60"
              style={{ width: `${timelineWidth}px`, ...gridStyle }}
              onClick={(event) => {
                if (event.target === event.currentTarget) onLayoutDeselect?.();
              }}
            >
              {layoutSegments.map((segment) => (
                <LayoutSegmentBlock
                  key={segment.id}
                  segment={segment}
                  durationMs={safeDuration}
                  playheadMs={playheadMs}
                  selected={selectedLayoutSegmentId === segment.id}
                  onSelect={onLayoutSelect}
                />
              ))}
            </div>
          </div>
          <div
            className="pointer-events-none absolute bottom-0 top-0 ml-36"
            style={{ width: `${timelineWidth}px` }}
          >
            {markers.map((marker, index) => {
              const markerId = marker.id || `marker-${index}`;
              const markerTimeMs = Math.max(
                0,
                Math.min(safeDuration, Number(marker.timeMs) || 0),
              );
              const displayTimeMs =
                draggedMarker?.id === markerId
                  ? draggedMarker.timeMs
                  : markerTimeMs;
              return (
                <div
                  key={markerId}
                  className="absolute bottom-0 top-0 z-20 w-px bg-amber-300/90"
                  style={{ left: `${(displayTimeMs / safeDuration) * 100}%` }}
                >
                  <Button
                    variant="ghost"
                    type="button"
                    data-testid="local-editor-marker"
                    aria-label={marker.label || "Timeline marker"}
                    aria-pressed={selectedMarkerId === markerId}
                    aria-grabbed={draggedMarker?.id === markerId}
                    title={
                      selectedMarkerId === markerId
                        ? "Selected marker. Drag to move or press Delete to remove"
                        : "Select or drag marker"
                    }
                    onMouseDown={(event) =>
                      beginMarkerDrag(event, markerId, markerTimeMs)
                    }
                    onPointerDown={(event) =>
                      beginMarkerDrag(event, markerId, markerTimeMs)
                    }
                    onClick={(event) => {
                      event.stopPropagation();
                      if (suppressMarkerClickRef.current === markerId) {
                        suppressMarkerClickRef.current = null;
                        return;
                      }
                      onMarkerSelect?.(markerId, markerTimeMs);
                    }}
                    className={`pointer-events-auto absolute -left-2 top-0 flex h-4 w-4 items-start justify-center rounded-full bg-transparent p-0 text-amber-300 hover:bg-transparent hover:text-amber-300 ${draggedMarker?.id === markerId ? "cursor-grabbing" : "cursor-grab"}`}
                  >
                    <Bookmark
                      aria-hidden="true"
                      data-testid="local-editor-marker-bookmark"
                      className="size-3 -translate-y-px text-amber-300"
                      fill="none"
                      style={{ width: 12, height: 10 }}
                    />
                  </Button>
                </div>
              );
            })}
            <div
              className="absolute bottom-0 top-0 z-10 w-px bg-primary/80"
              style={{ left: `${(playheadMs / safeDuration) * 100}%` }}
            />
            <div
              aria-hidden="true"
              data-testid="local-editor-playhead-drag-handle"
              title="Drag playhead to seek"
              onPointerDown={beginPlayheadDrag}
              onPointerMove={updatePlayheadDrag}
              onPointerUp={endPlayheadDrag}
              onPointerCancel={endPlayheadDrag}
              className="pointer-events-auto absolute bottom-0 top-0 z-0 w-3 -translate-x-1/2 cursor-ew-resize touch-none bg-transparent"
              style={{ left: `${(playheadMs / safeDuration) * 100}%` }}
            />
          </div>
        </div>
      </div>
    </div>
  );
});

export default LocalEditorTimeline;
