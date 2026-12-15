import type { CSSProperties } from "react";

export const HOOK_PREVIEW_WIDTH = 360;
export const HOOK_OUTPUT_WIDTH = 1080;
export const HOOK_OUTPUT_HEIGHT = 1920;
export const HOOK_FONT_FAMILY = "Arial, Helvetica, sans-serif";
export const HOOK_SIZE_SCALE: Record<string, number> = { S: 0.8, M: 1, L: 1.3 };
export const FACECAM_HEIGHT_RATIOS: Record<string, number> = {
  small: 0.3,
  medium: 0.38,
  large: 0.46,
};

export const normalizeHookBoxStyle = (
  boxStyle?: string,
): "rounded" | "headline_cards" =>
  boxStyle === "headline_cards" ? "headline_cards" : "rounded";

export const getHookTextLines = (
  text: string | null | undefined,
  boxStyle: string = "rounded",
) => {
  const value = String(text ?? "");
  if (normalizeHookBoxStyle(boxStyle) !== "headline_cards") return [value];
  return value.split(/\r?\n/).filter((line) => line.trim().length > 0);
};

const widthScale = (renderWidth = HOOK_PREVIEW_WIDTH) => {
  const width = Number(renderWidth);
  return Number.isFinite(width) && width > 0 ? width / HOOK_PREVIEW_WIDTH : 1;
};

export const getHookFontSize = (
  fontSize = 48,
  size = "M",
  renderWidth = HOOK_PREVIEW_WIDTH,
) =>
  Math.max(
    14,
    ((Number(fontSize) || 48) / 2.6) *
      (HOOK_SIZE_SCALE[size] || HOOK_SIZE_SCALE.M),
  ) * widthScale(renderWidth);

export const getStreamerBoundaryRatio = (facecamSize = "medium") =>
  FACECAM_HEIGHT_RATIOS[facecamSize] || FACECAM_HEIGHT_RATIOS.medium;

export const clampHookCoordinate = (
  value: number,
  maximum: number,
  fallback: number,
) => {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return Math.round(fallback);
  return Math.round(Math.max(0, Math.min(maximum, numeric)));
};

export const getHookPositionCoordinates = (
  hook: {
    position?: string;
    positionX?: number;
    positionY?: number;
    layoutFormat?: string;
    facecamSize?: string;
  } = {},
  renderWidth = HOOK_OUTPUT_WIDTH,
  renderHeight = HOOK_OUTPUT_HEIGHT,
) => {
  const width = Math.max(1, Number(renderWidth) || HOOK_OUTPUT_WIDTH);
  const height = Math.max(1, Number(renderHeight) || HOOK_OUTPUT_HEIGHT);
  if (hook.position === "custom") {
    return {
      x: clampHookCoordinate(hook.positionX ?? NaN, width, width / 2),
      y: clampHookCoordinate(hook.positionY ?? NaN, height, height / 2),
    };
  }
  const x = Math.round(width / 2);
  const y =
    hook.position === "center"
      ? height * 0.5
      : hook.position === "bottom"
        ? height * 0.82
        : hook.layoutFormat === "streamer_stack"
          ? height * getStreamerBoundaryRatio(hook.facecamSize)
          : height * 0.08;
  return { x, y: Math.round(y) };
};

export const getHookPositionStyle = (
  positionOrHook:
    | string
    | {
        position?: string;
        positionX?: number;
        positionY?: number;
        layoutFormat?: string;
        facecamSize?: string;
      } = "top",
  layoutFormat = "standard",
  facecamSize = "medium",
  renderWidth = HOOK_OUTPUT_WIDTH,
  renderHeight = HOOK_OUTPUT_HEIGHT,
): CSSProperties => {
  const hook =
    typeof positionOrHook === "string"
      ? { position: positionOrHook, layoutFormat, facecamSize }
      : {
          ...positionOrHook,
          layoutFormat: positionOrHook.layoutFormat || layoutFormat,
          facecamSize: positionOrHook.facecamSize || facecamSize,
        };
  const width = Math.max(1, Number(renderWidth) || HOOK_OUTPUT_WIDTH);
  const height = Math.max(1, Number(renderHeight) || HOOK_OUTPUT_HEIGHT);
  const { x, y } = getHookPositionCoordinates(hook, width, height);
  return {
    left: `${(x / width) * 100}%`,
    top: `${(y / height) * 100}%`,
    bottom: "auto",
    transform: "translate(-50%, -50%)",
  };
};

export const getHookAnimationStyle = (
  entranceAnimation = "spring",
  elapsedMs = 0,
  renderWidth = HOOK_PREVIEW_WIDTH,
): CSSProperties => {
  const elapsed = Math.max(0, Number(elapsedMs) || 0);
  const scale = widthScale(renderWidth);
  if (entranceAnimation === "fade") {
    return { opacity: Math.min(1, elapsed / 500) };
  }
  if (entranceAnimation === "slide-up") {
    return {
      opacity: Math.min(1, elapsed / 500),
      transform: `translateY(${Math.max(0, 24 - elapsed / 20) * scale}px)`,
    };
  }
  if (entranceAnimation === "spring") {
    return {
      opacity: Math.min(1, elapsed / 250),
      transform: `scale(${0.82 + Math.min(1, elapsed / 350) * 0.18})`,
    };
  }
  return {};
};

export const getHookBoxStyle = (
  hook: {
    color?: string;
    background?: string;
    fontFamily?: string;
    fontSize?: number;
    size?: string;
    layoutFormat?: string;
    boxStyle?: string;
  } = {},
  renderWidth = HOOK_PREVIEW_WIDTH,
): CSSProperties => {
  const scale = widthScale(renderWidth);
  const isStreamer = hook.layoutFormat === "streamer_stack";
  const isHeadlineCards =
    normalizeHookBoxStyle(hook.boxStyle) === "headline_cards";
  return {
    color: isStreamer ? "#FFE840" : hook.color || "#FFFFFF",
    backgroundColor: isStreamer ? "transparent" : hook.background || "#111111",
    fontFamily: hook.fontFamily || HOOK_FONT_FAMILY,
    fontSize: getHookFontSize(hook.fontSize, hook.size, renderWidth),
    fontWeight: 700,
    lineHeight: 1.5,
    whiteSpace: "pre-wrap",
    textWrap: "balance",
    padding: `${(isHeadlineCards ? 4 : 8) * scale}px ${
      (isHeadlineCards ? 8 : 12) * scale
    }px`,
    borderRadius: isStreamer
      ? "0px"
      : `${(isHeadlineCards ? 4 : 8) * scale}px`,
    boxShadow: isStreamer || isHeadlineCards
      ? "none"
      : "0 10px 15px -3px rgba(0, 0, 0, 0.1), 0 4px 6px -4px rgba(0, 0, 0, 0.1)",
    WebkitTextStroke: isStreamer
      ? `${Math.max(2, Math.round(2 * scale))}px #000000`
      : undefined,
    textShadow: isStreamer
      ? "1px 1px 0 #000000, -1px -1px 0 #000000, 1px -1px 0 #000000, -1px 1px 0 #000000"
      : undefined,
    textAlign: "center",
  };
};

export const getHookCardStackStyle = (
  boxStyle: string = "rounded",
  renderWidth = HOOK_PREVIEW_WIDTH,
): CSSProperties => {
  if (normalizeHookBoxStyle(boxStyle) !== "headline_cards") return {};
  return {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    gap: "0px",
  };
};

export const getHookCardBorderRadius = (
  boxStyle: string = "rounded",
  index = 0,
  lineCount = 1,
  renderWidth = HOOK_PREVIEW_WIDTH,
) => {
  if (normalizeHookBoxStyle(boxStyle) !== "headline_cards") return undefined;
  const radius = `${4 * widthScale(renderWidth)}px`;
  if (lineCount <= 1) return radius;
  if (index <= 0) return `${radius} ${radius} 0px 0px`;
  if (index >= lineCount - 1) return `0px 0px ${radius} ${radius}`;
  return "0px";
};

export const getHookCardOverlap = (
  boxStyle: string = "rounded",
  renderWidth = HOOK_PREVIEW_WIDTH,
) =>
  normalizeHookBoxStyle(boxStyle) === "headline_cards"
    ? 4 * widthScale(renderWidth)
    : 0;
