import { useEffect, useMemo, useState } from "react";
import { formatClock } from "../local-editor/localEditorExport";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Separator,
} from "../ui";

const MINIMUM_RANGE_SECONDS = 1;

function numericValue(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function normalizedFps(value) {
  return Math.max(1, Number(value) || 30);
}

function formatTime(value, fps) {
  return formatClock(Math.max(0, Number(value) || 0) * 1000, fps);
}

function parseTime(value, fps) {
  const text = String(value ?? "").trim();
  if (!text) return null;
  const parts = text.split(":");
  if (parts.some((part) => part === "") || parts.length > 4) return null;

  if (parts.length === 4) {
    if (parts.some((part) => !/^\d+$/.test(part))) return null;
    const [hours, minutes, seconds, frames] = parts.map(Number);
    const frameRate = normalizedFps(fps);
    const nominalFps = Math.max(1, Math.round(frameRate));
    if (minutes >= 60 || seconds >= 60 || frames >= nominalFps) return null;
    const totalFrames =
      ((hours * 60 + minutes) * 60 + seconds) * nominalFps + frames;
    return totalFrames / frameRate;
  }

  const numbers = parts.map((part) => Number(part));
  if (
    numbers.some((part) => !Number.isFinite(part) || part < 0) ||
    numbers.slice(1).some((part) => part >= 60)
  ) {
    return null;
  }
  if (parts.length === 3) {
    return numbers[0] * 3600 + numbers[1] * 60 + numbers[2];
  }
  if (parts.length === 2) return numbers[0] * 60 + numbers[1];
  return numbers[0];
}

export default function ClipSourceRangeEditor({
  isOpen,
  clip,
  masterDuration,
  onSave,
  onClose,
}) {
  const initialStart = numericValue(clip?.start, 0);
  const initialEnd = numericValue(
    clip?.end,
    initialStart + MINIMUM_RANGE_SECONDS,
  );
  const fps = normalizedFps(clip?.output_fps || clip?.fps);
  const maximum = Math.max(
    numericValue(masterDuration, 0),
    initialEnd,
    initialStart + MINIMUM_RANGE_SECONDS,
  );
  const [start, setStart] = useState(initialStart);
  const [end, setEnd] = useState(
    Math.min(
      maximum,
      Math.max(initialEnd, initialStart + MINIMUM_RANGE_SECONDS),
    ),
  );
  const [startInput, setStartInput] = useState(formatTime(initialStart, fps));
  const [endInput, setEndInput] = useState(formatTime(initialEnd, fps));
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!isOpen) return;
    setStart(initialStart);
    setEnd(
      Math.min(
        maximum,
        Math.max(initialEnd, initialStart + MINIMUM_RANGE_SECONDS),
      ),
    );
    setStartInput(formatTime(initialStart, fps));
    setEndInput(
      formatTime(
        Math.min(
          maximum,
          Math.max(initialEnd, initialStart + MINIMUM_RANGE_SECONDS),
        ),
        fps,
      ),
    );
    setError("");
  }, [isOpen, initialStart, initialEnd, maximum, fps]);

  const duration = useMemo(
    () => Math.max(MINIMUM_RANGE_SECONDS, end - start),
    [end, start],
  );

  if (!isOpen) return null;

  const handleStartChange = (value) => {
    const frameAlignedValue = Math.round(Number(value) * fps) / fps;
    const next = Math.max(
      0,
      Math.min(frameAlignedValue, end - MINIMUM_RANGE_SECONDS),
    );
    setStart(next);
    setStartInput(formatTime(next, fps));
    setError("");
  };

  const handleEndChange = (value) => {
    const frameAlignedValue = Math.round(Number(value) * fps) / fps;
    const next = Math.min(
      maximum,
      Math.max(frameAlignedValue, start + MINIMUM_RANGE_SECONDS),
    );
    setEnd(next);
    setEndInput(formatTime(next, fps));
    setError("");
  };

  const handleTimeInput = (kind, value) => {
    if (kind === "start") setStartInput(value);
    else setEndInput(value);

    const parsed = parseTime(value, fps);
    if (parsed === null) return;
    if (kind === "start") {
      setStart(Math.max(0, Math.min(parsed, end - MINIMUM_RANGE_SECONDS)));
    } else {
      setEnd(
        Math.min(maximum, Math.max(parsed, start + MINIMUM_RANGE_SECONDS)),
      );
    }
    setError("");
  };

  const handleTimeBlur = (kind) => {
    const input = kind === "start" ? startInput : endInput;
    const parsed = parseTime(input, fps);
    if (parsed === null) {
      setError("Use MM:SS, HH:MM:SS, or HH:MM:SS:FF.");
      return;
    }
    if (kind === "start") {
      const next = Math.max(0, Math.min(parsed, end - MINIMUM_RANGE_SECONDS));
      setStart(next);
      setStartInput(formatTime(next, fps));
    } else {
      const next = Math.min(
        maximum,
        Math.max(parsed, start + MINIMUM_RANGE_SECONDS),
      );
      setEnd(next);
      setEndInput(formatTime(next, fps));
    }
    setError("");
  };

  const handleSave = async () => {
    setIsSaving(true);
    setError("");
    try {
      const parsedStart = parseTime(startInput, fps);
      const parsedEnd = parseTime(endInput, fps);
      if (parsedStart === null || parsedEnd === null) {
        throw new Error("Use MM:SS, HH:MM:SS, or HH:MM:SS:FF.");
      }
      const boundedEnd = Math.min(
        maximum,
        Math.max(MINIMUM_RANGE_SECONDS, parsedEnd),
      );
      const nextStart = Math.max(
        0,
        Math.min(parsedStart, boundedEnd - MINIMUM_RANGE_SECONDS),
      );
      const nextEnd = Math.max(nextStart + MINIMUM_RANGE_SECONDS, boundedEnd);
      setStart(nextStart);
      setEnd(nextEnd);
      setStartInput(formatTime(nextStart, fps));
      setEndInput(formatTime(nextEnd, fps));
      const saved = await onSave({ start: nextStart, end: nextEnd });
      if (saved === false) throw new Error("Could not save clip range.");
      onClose();
    } catch (saveError) {
      setError(saveError.message || "Could not save clip range.");
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        showClose={false}
        closeOnEscape={false}
        closeOnInteractOutside={false}
        className="w-[calc(100%-2rem)] max-w-xl"
      >
        <DialogHeader className="text-left">
          <div>
            <DialogTitle className="text-lg">Adjust clip range</DialogTitle>
            <DialogDescription>
              Extend or compact the clip before rendering. Use HH:MM:SS:FF for
              frame-accurate timecode at {fps} fps, or enter MM:SS.
            </DialogDescription>
          </div>
        </DialogHeader>

        <div className="space-y-5 py-4">
          <label className="block text-sm">
            <span className="flex items-center justify-between gap-3">
              <span>Start</span>
              <Input
                type="text"
                value={startInput}
                onChange={(event) =>
                  handleTimeInput("start", event.target.value)
                }
                onBlur={() => handleTimeBlur("start")}
                aria-label="Start time"
                placeholder="HH:MM:SS:FF"
                inputMode="numeric"
                className="w-32 text-right font-mono"
              />
            </span>
            <Input
              type="range"
              min="0"
              max={maximum}
              step={1 / fps}
              value={start}
              onChange={(event) =>
                handleStartChange(Number(event.target.value))
              }
              data-testid="clip-range-start"
              className="mt-3 h-2 w-full cursor-pointer accent-primary"
            />
          </label>

          <label className="block text-sm">
            <span className="flex items-center justify-between gap-3">
              <span>End</span>
              <Input
                type="text"
                value={endInput}
                onChange={(event) => handleTimeInput("end", event.target.value)}
                onBlur={() => handleTimeBlur("end")}
                aria-label="End time"
                placeholder="HH:MM:SS:FF"
                inputMode="numeric"
                className="w-32 text-right font-mono"
              />
            </span>
            <Input
              type="range"
              min="0"
              max={maximum}
              step={1 / fps}
              value={end}
              onChange={(event) => handleEndChange(Number(event.target.value))}
              data-testid="clip-range-end"
              className="mt-3 h-2 w-full cursor-pointer accent-primary"
            />
          </label>
        </div>

        <div className="rounded-md border bg-muted/50 px-3 py-2 text-sm font-mono text-muted-foreground">
          Start {formatTime(start, fps)} · End {formatTime(end, fps)} · Duration{" "}
          {formatTime(duration, fps)} · Master {formatTime(maximum, fps)}
        </div>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}

        <Separator className="my-4" />
        <DialogFooter>
          <Button variant="outline" type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="default"
            type="button"
            onClick={handleSave}
            disabled={isSaving}
            aria-label="Save clip range"
          >
            {isSaving ? "Saving…" : "Save clip range"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
