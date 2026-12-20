import { describe, expect, it } from "vitest";
import { splitCue } from "../../editor/timelineModel";
import {
  applySourceEditorCues,
  transcriptToSourceEditorState,
} from "./sourceTranscriptEditorState";

describe("saving original transcript edits", () => {
  const transcript = {
    language: "it",
    segments: [
      {
        start: 0,
        end: 1,
        text: "Intro",
        words: [{ word: "Intro", start: 0, end: 1 }],
      },
      { start: 2, end: 8, text: "One two three four five six" },
      { start: 9, end: 12, text: "Seven eight nine" },
    ],
  };
  const [intro, first, second] =
    transcriptToSourceEditorState(transcript).subtitleCues;

  it("keeps every split through save, reload and a second save", () => {
    const splitWords = (cue) => {
      let tail = cue;
      return cue.text.split(" ").map((text) => {
        const [piece, rest] = splitCue(tail, tail.startMs + 1000) || [tail];
        tail = rest;
        return { ...piece, text };
      });
    };
    const cues = [intro, ...splitWords(first), ...splitWords(second)];
    const saved = applySourceEditorCues(transcript, cues);
    expect(saved.segments).toEqual(
      cues.map((cue) =>
        expect.objectContaining({
          start: cue.startMs / 1000,
          end: cue.endMs / 1000,
          text: cue.text,
        }),
      ),
    );
    expect(saved.segments[0]).toEqual(transcript.segments[0]);
    const reopened = transcriptToSourceEditorState(saved).subtitleCues;
    expect(applySourceEditorCues(saved, reopened)).toEqual(saved);
  });

  it("uses each split's word times instead of rescaling the whole parent into the first piece", () => {
    const words = [
      { word: "One", start: 0.1, end: 0.9 },
      { word: "two", start: 1.2, end: 1.8 },
    ];
    const source = { segments: [{ start: 0, end: 2, text: "One two", words }] };
    const [parent] = transcriptToSourceEditorState(source).subtitleCues;
    const pieces = splitCue(parent, 1000).map((cue, index) => ({
      ...cue,
      text: words[index].word,
      captions: [
        {
          text: words[index].word,
          startMs: words[index].start * 1000,
          endMs: words[index].end * 1000,
        },
      ],
    }));
    const saved = applySourceEditorCues(source, pieces, {
      useWordLevelTiming: true,
    });
    expect(saved.segments.map((s) => s.words)).toEqual([
      [words[0]],
      [words[1]],
    ]);
  });

  it("keeps remaining siblings after deletion and treats unlinked cues as new", () => {
    const [, tail] = splitCue(first, 4000);
    const [middle, last] = splitCue(tail, 6000);
    const added = {
      sourceSegmentIndex: null,
      startMs: 1000,
      endMs: 2000,
      text: "New",
    };
    const saved = applySourceEditorCues(transcript, [
      intro,
      added,
      { ...middle, text: "Middle" },
      { ...last, text: "End" },
    ]);
    expect(saved.segments).toEqual([
      transcript.segments[0],
      { start: 1, end: 2, text: "New" },
      { start: 4, end: 6, text: "Middle" },
      { start: 6, end: 8, text: "End" },
    ]);
  });
});
