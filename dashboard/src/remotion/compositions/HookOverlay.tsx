import { HookText } from "./HookText";
import React from "react";
import {
  AbsoluteFill,
  Sequence,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import type { HookConfig } from "../lib/types";
import {
  getHookFontStack,
  notoSerifFontFace,
  subtitleFontFace,
} from "../lib/fonts";
import {
  getHookAnimationStyle,
  getHookBoxStyle,
  getHookCardBorderRadius,
  getHookCardOverlap,
  getHookCardStackStyle,
  getHookPositionStyle,
  getHookTextLines,
  normalizeHookBoxStyle,
} from "../lib/hookVisual";

interface HookOverlayProps {
  config: HookConfig;
  previewTimeMs?: number | null;
}

export const HookOverlay: React.FC<HookOverlayProps> = ({
  config,
  previewTimeMs = null,
}) => {
  const { fps, width, height } = useVideoConfig();
  const frame = useCurrentFrame();
  const startMs = Math.max(0, Number(config.startMs) || 0);
  const configuredEndMs =
    config.endMs === null || config.endMs === undefined
      ? Number.NaN
      : Number(config.endMs);
  const endMs = Number.isFinite(configuredEndMs)
    ? Math.max(startMs, configuredEndMs)
    : startMs + Math.max(0, Number(config.displayDurationSec) || 0) * 1000;
  const fromFrames = Math.round((startMs / 1000) * fps);
  const endFrame = Math.max(fromFrames + 1, Math.round((endMs / 1000) * fps));
  const displayFrames = endFrame - fromFrames;
  const hasPreviewClock =
    previewTimeMs !== null &&
    previewTimeMs !== undefined &&
    Number.isFinite(Number(previewTimeMs));
  const resolvedPreviewTimeMs = hasPreviewClock
    ? Math.max(0, Number(previewTimeMs))
    : null;

  if (
    resolvedPreviewTimeMs !== null
      ? resolvedPreviewTimeMs < startMs || resolvedPreviewTimeMs >= endMs
      : frame < fromFrames || frame >= endFrame
  )
    return null;

  const content = (
    <HookBox
      config={config}
      width={width}
      height={height}
      elapsedMsOverride={
        resolvedPreviewTimeMs === null
          ? null
          : Math.max(0, resolvedPreviewTimeMs - startMs)
      }
    />
  );

  return (
    <AbsoluteFill style={{ pointerEvents: "none" }}>
      <style>{notoSerifFontFace + subtitleFontFace}</style>
      {resolvedPreviewTimeMs === null ? (
        <Sequence
          from={fromFrames}
          durationInFrames={displayFrames}
          layout="none"
        >
          {content}
        </Sequence>
      ) : (
        content
      )}
    </AbsoluteFill>
  );
};

interface HookBoxProps {
  config: HookConfig;
  width: number;
  height: number;
  elapsedMsOverride?: number | null;
}

const HookBox: React.FC<HookBoxProps> = ({
  config,
  width,
  height,
  elapsedMsOverride = null,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const elapsedMs = elapsedMsOverride ?? (frame / fps) * 1000;
  const positionStyle = getHookPositionStyle(
    config,
    config.layoutFormat,
    config.facecamSize,
    width,
    height,
  );
  const boxStyle = getHookBoxStyle(
    {
      ...config,
      color: config.color || "#000000",
      background: config.background || "rgba(255, 255, 255, 0.94)",
      fontFamily: getHookFontStack(config.fontFamily),
      fontSize: config.fontSize || 46.8,
    },
    width,
  );
  const animationStyle = getHookAnimationStyle(
    config.entranceAnimation,
    elapsedMs,
    width,
  );
  const isHeadlineCards =
    normalizeHookBoxStyle(config.boxStyle) === "headline_cards";
  const textLines = getHookTextLines(config.text, config.boxStyle);

  return (
    <div
      style={{
        position: "absolute",
        left: "50%",
        width: "100%",
        display: "flex",
        justifyContent: "center",
        ...positionStyle,
      }}
    >
      {isHeadlineCards ? (
        <div
          style={{
            maxWidth: "88%",
            ...getHookCardStackStyle(config.boxStyle, width),
            ...animationStyle,
          }}
        >
          {textLines.map((line, index) => (
            <div
              key={`${index}-${line}`}
              style={{
                maxWidth: "100%",
                ...boxStyle,
                borderRadius: getHookCardBorderRadius(
                  config.boxStyle,
                  index,
                  textLines.length,
                  width,
                ),
                marginTop:
                  index === 0
                    ? "0px"
                    : `-${getHookCardOverlap(config.boxStyle, width)}px`,
              }}
            >
              <span style={{ overflowWrap: "break-word" }}>
                <HookText text={line} />
              </span>
            </div>
          ))}
        </div>
      ) : (
        <div
          style={{
            maxWidth: "88%",
            ...boxStyle,
            ...animationStyle,
          }}
        >
          <span style={{ overflowWrap: "break-word" }}>
            <HookText text={config.text} />
          </span>
        </div>
      )}
    </div>
  );
};
