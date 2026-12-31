import { staticFile } from "remotion";

/**
 * CSS @font-face declaration for NotoSerif-Bold (bundled locally).
 * Use in components via: <style>{notoSerifFontFace}</style>
 */
export const NOTO_SERIF_FONT_FAMILY = "NotoSerif-Bold";
export const COLOR_EMOJI_FONT_FAMILY = "Noto Color Emoji";
export const COLOR_EMOJI_FONT_STACK = `'Apple Color Emoji', 'Segoe UI Emoji', '${COLOR_EMOJI_FONT_FAMILY}'`;

const addColorEmojiFallback = (fontStack: string): string => {
  const missingEmojiFonts = [
    "Apple Color Emoji",
    "Segoe UI Emoji",
    COLOR_EMOJI_FONT_FAMILY,
  ].filter((family) => !fontStack.includes(family));
  if (!missingEmojiFonts.length) return fontStack;

  const emojiFallback = missingEmojiFonts
    .map((family) => `'${family}'`)
    .join(", ");
  const genericFallback = /,\s*(sans-serif|serif|monospace)\s*$/;
  if (genericFallback.test(fontStack)) {
    return fontStack.replace(genericFallback, `, ${emojiFallback}, $1`);
  }
  return `${fontStack}, ${emojiFallback}`;
};

/**
 * Preserve configured hook fonts and add color emoji fallbacks before a
 * generic family, where the browser would otherwise resolve the glyph first.
 */
export function getHookFontStack(fontFamily = ""): string {
  // Keep spaces in the text font even when the host lacks Arial.
  if (/^['"]?(Arial|Helvetica|Verdana)['"]?(?:,|$)/i.test(fontFamily.trim())) {
    const families = fontFamily.split(",").map((family) => family.trim());
    const fallback = families.findIndex((family) =>
      /emoji|^sans-serif$/i.test(family),
    );
    if (!fontFamily.includes("OpenShortsSans")) {
      families.splice(
        fallback < 0 ? families.length : fallback,
        0,
        "OpenShortsSans",
      );
    }
    if (fallback < 0) families.push("sans-serif");
    return addColorEmojiFallback(families.join(", "));
  }
  const baseStack = fontFamily.trim()
    ? fontFamily
    : `'${NOTO_SERIF_FONT_FAMILY}', 'Noto Serif', ${COLOR_EMOJI_FONT_STACK}, Georgia, serif`;
  return addColorEmojiFallback(baseStack);
}

export const notoSerifFontFace = `
@font-face {
  font-family: '${NOTO_SERIF_FONT_FAMILY}';
  src: url('${staticFile("fonts/NotoSerif-Bold.ttf")}') format('truetype');
  font-weight: 700;
  font-style: normal;
}
`;

export const subtitleFontFace = `
@font-face {
  font-family: 'OpenShortsSans';
  src: url('${staticFile("fonts/OpenShortsSans.ttf")}') format('truetype');
  font-weight: 400;
  font-style: normal;
}
@font-face {
  font-family: 'OpenShortsSans';
  src: url('${staticFile("fonts/OpenShortsSans-Bold.ttf")}') format('truetype');
  font-weight: 700;
  font-style: normal;
}
@font-face {
  font-family: 'OpenShortsImpact';
  src: url('${staticFile("fonts/OpenShortsImpact.ttf")}') format('truetype');
  font-weight: 700;
  font-style: normal;
}
@font-face {
  font-family: 'OpenShortsSerif';
  src: url('${staticFile("fonts/OpenShortsSerif.ttf")}') format('truetype');
  font-weight: 400;
  font-style: normal;
}
@font-face {
  font-family: 'OpenShortsSerif';
  src: url('${staticFile("fonts/OpenShortsSerif-Bold.ttf")}') format('truetype');
  font-weight: 700;
  font-style: normal;
}
@font-face {
  font-family: 'OpenShortsMono';
  src: url('${staticFile("fonts/OpenShortsMono.ttf")}') format('truetype');
  font-weight: 400;
  font-style: normal;
}
@font-face {
  font-family: 'OpenShortsMono';
  src: url('${staticFile("fonts/OpenShortsMono-Bold.ttf")}') format('truetype');
  font-weight: 700;
  font-style: normal;
}
`;

/**
 * Map of subtitle font families to their CSS-safe names.
 * These match the options available in SubtitleModal.jsx.
 */
export const SUBTITLE_FONTS: Record<string, string> = {
  Verdana: "OpenShortsSans, sans-serif",
  Arial: "OpenShortsSans, sans-serif",
  Impact: "OpenShortsImpact, sans-serif",
  Helvetica: "OpenShortsSans, sans-serif",
  Georgia: "OpenShortsSerif, serif",
  "Courier New": "OpenShortsMono, monospace",
};

export function getFontStack(fontFamily: string): string {
  const stack = SUBTITLE_FONTS[fontFamily] ?? fontFamily;
  return stack.replace(
    /,\s*(sans-serif|serif)\s*$/,
    `, ${COLOR_EMOJI_FONT_STACK}, $1`,
  );
}
