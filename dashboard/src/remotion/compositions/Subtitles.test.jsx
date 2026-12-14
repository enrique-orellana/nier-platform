import React from "react";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("remotion", () => ({
  AbsoluteFill: ({ children, ...props }) => (
    <div data-testid="subtitle-overlay-root" {...props}>
      {children}
    </div>
  ),
  Sequence: ({ children }) => <>{children}</>,
  staticFile: (file) => `/${file}`,
  interpolate: (value, inputRange, outputRange) => {
    const progress =
      (value - inputRange[0]) /
      (inputRange[inputRange.length - 1] - inputRange[0]);
    return (
      outputRange[0] +
      progress * (outputRange[outputRange.length - 1] - outputRange[0])
    );
  },
  spring: () => 1,
  useCurrentFrame: () => 0,
  useVideoConfig: () => ({ fps: 30, width: 1080, height: 1920 }),
}));

import {
  Subtitles,
  getSubtitleFrameRange,
  getSubtitleTimeMs,
  getSubtitleWordsForDisplay,
  isSubtitleBlockActiveAt,
  normalizeSubtitleConfig,
} from "./Subtitles";

describe("subtitle rendering defaults", () => {
  it("keeps the full-screen subtitle layer from intercepting editor input", () => {
    render(<Subtitles config={{ captions: [] }} />);

    expect(screen.getByTestId("subtitle-overlay-root")).toHaveStyle({
      pointerEvents: "none",
    });
  });

  it("renders custom subtitle coordinates against the video canvas", () => {
    render(
      <Subtitles
        config={{
          position: "custom",
          style: {
            position: "custom",
            positionX: 270,
            positionY: 480,
          },
          captions: [{ text: "Custom", startMs: 0, endMs: 1000 }],
        }}
        mediaTimeMs={500}
      />,
    );

    expect(screen.getByTestId("subtitle-position-layer")).toHaveStyle({
      left: "25%",
      top: "25%",
      transform: "translate(-50%, -50%)",
    });
  });

  it("fills missing style data before rendering legacy subtitle configs", () => {
    const normalized = normalizeSubtitleConfig({
      captions: [{ text: "Ciao", startMs: 0, endMs: 500 }],
    });
    expect(normalized.position).toBe("bottom");
    expect(normalized.style).toMatchObject({
      fontFamily: "Arial",
      fontSize: 52,
      animation: "none",
      displayMode: "phrase",
    });
    expect(normalized.style.fontColor).toBe("#FFFFFF");
  });

  it("selects either the full phrase or the active word for display", () => {
    const words = [
      { text: "Hola", startMs: 0, endMs: 400 },
      { text: "mundo", startMs: 400, endMs: 800 },
    ];

    expect(getSubtitleWordsForDisplay(words, 1, "phrase")).toEqual(words);
    expect(getSubtitleWordsForDisplay(words, 1, "single-word")).toEqual([
      words[1],
    ]);
    expect(getSubtitleWordsForDisplay(words, -1, "single-word")).toEqual([]);
  });

  it("uses one consistent absolute frame range for subtitle sequences", () => {
    expect(getSubtitleFrameRange({ startMs: 340, endMs: 720 }, 30)).toEqual({
      startFrame: 10,
      endFrame: 22,
      durationFrames: 12,
    });
    expect(getSubtitleTimeMs(10, 0, 30)).toBeCloseTo(333.333, 2);
  });

  it("checks subtitle block visibility against the live media clock", () => {
    const block = { startMs: 500, endMs: 1000 };

    expect(isSubtitleBlockActiveAt(block, 750)).toBe(true);
    expect(isSubtitleBlockActiveAt(block, 1000)).toBe(false);
  });

  it("keeps the subtitle overlay empty during a long silent gap", () => {
    render(
      <Subtitles
        config={{
          captions: [
            { text: "before", startMs: 0, endMs: 300 },
            { text: "after", startMs: 1500, endMs: 1800 },
          ],
        }}
        mediaTimeMs={1000}
      />,
    );

    expect(screen.queryByText("before")).not.toBeInTheDocument();
    expect(screen.queryByText("after")).not.toBeInTheDocument();
  });

  it("renders the optional reaction layer alongside a timed subtitle", () => {
    render(
      <Subtitles
        config={{
          captions: [{ text: "Close", startMs: 0, endMs: 1000 }],
          reactions: [
            {
              id: "r0",
              cueIndex: 0,
              startMs: 0,
              endMs: 1000,
              emojis: ["💥"],
              enabled: true,
            },
          ],
          reactionStyle: {
            position: "above",
            animation: "pop",
            scale: 2,
            spacing: 20,
          },
        }}
      />,
    );

    expect(screen.getByText("💥")).toBeInTheDocument();
  });
});

it("moves the active box without adding width to the phrase", () => {
  const config = {
    style: { animation: "karaoke", highlightColor: "#FF69B4" },
    captions: [
      { text: "First", startMs: 0, endMs: 220 },
      { text: "second", startMs: 220, endMs: 900 },
    ],
  };
  const { rerender } = render(<Subtitles config={config} mediaTimeMs={50} />);
  const first = screen.getByText("First");
  expect(first).toHaveStyle({
    padding: "2px 6px",
    margin: "-2px -6px",
    backgroundColor: "rgb(255, 105, 180)",
  });
  rerender(<Subtitles config={config} mediaTimeMs={400} />);
  expect(screen.getByText("First").style.padding).toBe("");
  expect(screen.getByText("second")).toHaveStyle({
    padding: "2px 6px",
    margin: "-2px -6px",
  });
});
