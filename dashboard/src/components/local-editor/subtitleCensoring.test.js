import { describe, expect, it } from "vitest";
import {
  applyCensorCandidates,
  normalizeCensorDetections,
  wordsForCue,
} from "./subtitleCensoring";

const timedCue = {
  id: "cue-1",
  text: "Safe text 🍆",
  startMs: 1000,
  endMs: 2000,
  captionTimingSource: "transcription",
  captions: [
    { text: "Safe", startMs: 1000, endMs: 1200 },
    { text: "text", startMs: 1200, endMs: 1500 },
    { text: "🍆", startMs: 1500, endMs: 1700 },
  ],
};

describe("subtitle censoring adversarial cases", () => {
  it("does not promote boolean indexes or confidence into a high-confidence detection", () => {
    const malformedIndexes = normalizeCensorDetections(
      [timedCue],
      [
        {
          cueIndex: false,
          wordStartIndex: false,
          wordEndIndex: false,
          category: "sexual_content",
          confidence: 0.99,
        },
      ],
    );
    const malformedConfidence = normalizeCensorDetections(
      [timedCue],
      [
        {
          cueIndex: 0,
          wordStartIndex: 2,
          wordEndIndex: 2,
          category: "sexual_content",
          confidence: true,
        },
      ],
    );

    expect(malformedIndexes).toEqual([]);
    expect(malformedConfidence).toHaveLength(1);
    expect(malformedConfidence[0].confidence).toBe(0);
  });

  it("sends word timings outside their cue bounds to review using cue timing", () => {
    const cue = {
      ...timedCue,
      captions: [
        { text: "Safe", startMs: 900, endMs: 1200 },
        { text: "text", startMs: 1200, endMs: 1500 },
        { text: "🍆", startMs: 1500, endMs: 2100 },
      ],
    };
    const words = wordsForCue(cue);
    const [candidate] = normalizeCensorDetections(
      [cue],
      [
        {
          cueIndex: 0,
          wordStartIndex: 2,
          wordEndIndex: 2,
          category: "sexual_content",
          confidence: 0.99,
        },
      ],
    );

    expect(words[0].hasWordTiming).toBe(false);
    expect(words[2].hasWordTiming).toBe(false);
    expect(candidate).toMatchObject({
      hasWordTiming: false,
      startMs: 1000,
      endMs: 2000,
    });
  });

  it("masks emoji tokens and adds only one audio effect for duplicate detections", () => {
    const [candidate] = normalizeCensorDetections(
      [timedCue],
      [
        {
          cueIndex: 0,
          wordStartIndex: 2,
          wordEndIndex: 2,
          category: "sexual_content",
          confidence: 0.99,
        },
      ],
    );
    const { subtitleCues, subtitleCensors } = applyCensorCandidates(
      [timedCue],
      [],
      [candidate, candidate],
      { soundId: "rizz" },
    );

    expect(subtitleCues[0].text).toBe("Safe text [censored]");
    expect(subtitleCues[0].captions[2].text).toBe("[censored]");
    expect(subtitleCensors).toHaveLength(1);
    expect(subtitleCensors[0]).toMatchObject({
      startMs: 1440,
      endMs: 1760,
      soundId: "rizz",
    });
  });
});
