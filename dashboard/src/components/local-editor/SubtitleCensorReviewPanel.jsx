import React from "react";
import { Button } from "../ui";

const formatCueTime = (milliseconds) => {
  const seconds = Math.max(0, Number(milliseconds) || 0) / 1000;
  return seconds.toFixed(1) + "s";
};

const formatCategory = (category) =>
  String(category || "other_nsfw")
    .replaceAll("_", " ")
    .replace(/^./, (letter) => letter.toUpperCase());

export default function SubtitleCensorReviewPanel({
  candidates = [],
  onCensor,
  onSkip,
}) {
  if (!candidates.length) return null;

  return (
    <section
      data-testid="subtitle-censor-review-panel"
      className="mt-3 space-y-3 rounded-lg border border-amber-300/20 bg-amber-300/[.04] p-3"
      aria-label="Review possible unsafe subtitle words"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-xs font-semibold text-zinc-100">
            Review possible NSFW subtitles
          </h3>
          <p className="mt-1 text-[10px] text-zinc-500">
            Confirm uncertain matches. Cue-level items can censor the full cue.
          </p>
        </div>
        <span className="rounded-full bg-amber-200/10 px-2 py-1 text-[10px] text-amber-100">
          {candidates.length}
        </span>
      </div>

      <div className="space-y-2">
        {candidates.map((candidate) => (
          <article
            key={candidate.id}
            className="rounded-md border border-white/10 bg-black/10 px-3 py-2.5"
          >
            <div className="min-w-0">
              <p className="truncate text-xs font-semibold text-zinc-100">
                {candidate.text || "Possible NSFW subtitle"}
              </p>
              <p className="mt-1 text-[10px] text-zinc-400">
                {formatCategory(candidate.category)} ·{" "}
                {Math.round(candidate.confidence * 100)}% confidence
              </p>
              <p className="mt-1 text-[10px] text-zinc-500">
                {formatCueTime(candidate.startMs)} –{" "}
                {formatCueTime(candidate.endMs)}
                {!candidate.hasWordTiming ? " · cue timing only" : ""}
              </p>
            </div>
            <div className="mt-2 flex flex-wrap gap-2">
              {candidate.hasWordTiming ? (
                <Button
                  variant="ghost"
                  type="button"
                  onClick={() => onCensor?.(candidate, false)}
                  className="rounded-md border border-amber-200/20 px-2.5 py-1.5 text-[10px] font-semibold text-amber-100 hover:bg-amber-200/10"
                >
                  Censor word
                </Button>
              ) : (
                <Button
                  variant="ghost"
                  type="button"
                  onClick={() => onCensor?.(candidate, true)}
                  className="rounded-md border border-amber-200/20 px-2.5 py-1.5 text-[10px] font-semibold text-amber-100 hover:bg-amber-200/10"
                >
                  Censor whole cue
                </Button>
              )}
              <Button
                variant="ghost"
                type="button"
                onClick={() => onSkip?.(candidate.id)}
                className="rounded-md border border-white/10 px-2.5 py-1.5 text-[10px] font-semibold text-zinc-300 hover:bg-white/5"
              >
                Skip
              </Button>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
