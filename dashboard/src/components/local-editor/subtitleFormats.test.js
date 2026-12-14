import { describe, expect, it } from "vitest";
import {
  parseSubtitleFile,
  parseSrt,
  parseVtt,
  serializeSrt,
} from "./subtitleFormats";

describe("subtitle formats", () => {
  it("preserves imported short words and the source offset", () => {
    const cues = parseSubtitleFile(
      "words.srt",
      "1\n00:04:52,250 --> 00:04:52,300\nHi\n\n2\n00:04:52,300 --> 00:04:53,450\nthere",
      { playbackStartMs: 292250, durationMs: 27120 },
    );
    expect(cues.map((c) => c.captions[0])).toEqual([
      { text: "Hi", startMs: 0, endMs: 50 },
      { text: "there", startMs: 50, endMs: 1200 },
    ]);
  });
  it("keeps clip timing when source time overlaps", () => {
    expect(
      parseSubtitleFile("a.srt", "1\n00:00:02,000 --> 00:00:03,000\nHere", {
        playbackStartMs: 1000,
        durationMs: 5000,
      })[0].startMs,
    ).toBe(2000);
  });
  it("extracts word times from successive ASS color events", () => {
    const cues = parseSubtitleFile(
      "a.ass",
      "[Events]\nFormat: Start, End, Text\nDialogue: 0:00:00.00,0:00:00.35,{\\1c&HFF&}Hi,{\\1c&H00&} you\nDialogue: 0:00:00.35,0:00:01.20,Hi, {\\1c&HFF&}you{\\1c&H00&}",
      { durationMs: 1200 },
    );
    expect(cues).toHaveLength(1);
    expect(cues[0].captions).toEqual([
      { text: "Hi,", startMs: 0, endMs: 350 },
      { text: "you", startMs: 350, endMs: 1200 },
    ]);
  });
  it("parses SRT multiline text", () => {
    expect(parseSrt("1\n00:00:01,200 --> 00:00:03,400\nFirst\nSecond")).toEqual(
      [{ id: "subtitle-1", text: "First\nSecond", startMs: 1200, endMs: 3400 }],
    );
  });

  it("parses VTT headers and settings", () => {
    expect(
      parseVtt(
        "WEBVTT\n\nintro\n00:00:00.500 --> 00:00:02.000 align:center\nHello",
      ),
    ).toEqual([{ id: "intro", text: "Hello", startMs: 500, endMs: 2000 }]);
  });

  it("normalizes zero-duration VTT word cues", () => {
    expect(parseVtt("WEBVTT\n\n00:00:01.360 --> 00:00:01.360\npuke")).toEqual([
      { id: "subtitle-1", text: "puke", startMs: 1360, endMs: 1361 },
    ]);
  });

  it("skips empty SRT cues and normalizes zero-duration SRT cues", () => {
    expect(
      parseSrt(
        "1\n00:00:00,340 --> 00:00:00,720\nNow\n\n2\n00:00:07,860 --> 00:00:07,860\ncome\n\n3\n00:00:07,860 --> 00:00:07,860\n",
      ),
    ).toEqual([
      { id: "subtitle-1", text: "Now", startMs: 340, endMs: 720 },
      { id: "subtitle-2", text: "come", startMs: 7860, endMs: 7861 },
    ]);
  });

  it("rejects TXT and malformed input", () => {
    expect(() => parseSubtitleFile("a.txt", "Hi")).toThrow(
      "Only .srt, .vtt and .ass",
    );
    expect(() => parseSrt("")).toThrow("No subtitle cues found");
  });

  it("serializes milliseconds to SRT timestamps", () => {
    expect(serializeSrt([{ text: "Hello", startMs: 1200, endMs: 3400 }])).toBe(
      "1\n00:00:01,200 --> 00:00:03,400\nHello\n",
    );
  });

  it("serializes cues in chronological order", () => {
    expect(
      serializeSrt([
        { text: "Later", startMs: 949129, endMs: 950040 },
        { text: "Earlier", startMs: 35105, endMs: 36621 },
      ]),
    ).toBe(
      "1\n00:00:35,105 --> 00:00:36,621\nEarlier\n\n2\n00:15:49,129 --> 00:15:50,040\nLater\n",
    );
  });

  it("adds an invisible zero-time anchor for timeline-based SRT imports", () => {
    expect(
      serializeSrt(
        [
          { text: "Later", startMs: 949129, endMs: 950040 },
          { text: "Earlier", startMs: 35105, endMs: 36621 },
        ],
        { includeTimelineAnchor: true },
      ),
    ).toBe(
      "1\n00:00:00,000 --> 00:00:35,105\n\u200B\n\n2\n00:00:35,105 --> 00:00:36,621\nEarlier\n\n3\n00:15:49,129 --> 00:15:50,040\nLater\n",
    );
  });

  it("ignores the invisible timeline anchor when importing an exported SRT", () => {
    expect(
      parseSrt(
        "1\n00:00:00,000 --> 00:00:35,105\n\u200B\n\n2\n00:00:35,105 --> 00:00:36,621\nEarlier\n",
      ),
    ).toEqual([
      {
        id: "subtitle-2",
        text: "Earlier",
        startMs: 35105,
        endMs: 36621,
      },
    ]);
  });
});
