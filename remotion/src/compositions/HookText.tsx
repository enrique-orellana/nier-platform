import React from "react";
import { COLOR_EMOJI_FONT_STACK } from "../lib/fonts";

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const emoji = /\p{Emoji_Presentation}|\uFE0F|\u20E3/u;

// Keep joined emoji intact without letting the bold text font draw their glyphs.
export function HookText({ text }: { text: string }) {
  const runs: React.ReactNode[] = [];
  let start = 0;
  for (const { index, segment } of graphemes.segment(text)) {
    if (!emoji.test(segment) || segment.includes("\uFE0E")) continue;
    if (start < index) runs.push(text.slice(start, index));
    runs.push(
      <span
        key={index}
        style={{
          fontFamily: COLOR_EMOJI_FONT_STACK,
          fontWeight: 400,
          fontStyle: "normal",
        }}
      >
        {segment}
      </span>,
    );
    start = index + segment.length;
  }
  return (
    <>
      {runs}
      {text.slice(start)}
    </>
  );
}
