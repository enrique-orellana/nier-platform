import { describe, expect, it } from "vitest";
import { getFontStack, getHookFontStack, subtitleFontFace } from "./fonts";

describe("emoji font fallback", () => {
  it("includes browser-native color emoji fonts for subtitles and hooks", () => {
    for (const stack of [getFontStack("Arial"), getHookFontStack()]) {
      expect(stack).toContain("Apple Color Emoji");
      expect(stack).toContain("Segoe UI Emoji");
      expect(stack).toContain("Noto Color Emoji");
    }
  });

  it("keeps configured hook fonts and adds emoji fonts before a generic fallback", () => {
    expect(getHookFontStack("Arial, Helvetica, sans-serif")).toBe(
      "Arial, Helvetica, OpenShortsSans, 'Apple Color Emoji', 'Segoe UI Emoji', 'Noto Color Emoji', sans-serif",
    );
  });

  it("does not duplicate emoji fonts already present in the configured stack", () => {
    const stack = getHookFontStack("Arial, 'Noto Color Emoji', sans-serif");
    expect(stack.match(/Apple Color Emoji/g)).toHaveLength(1);
    expect(stack.match(/Segoe UI Emoji/g)).toHaveLength(1);
    expect(stack.match(/Noto Color Emoji/g)).toHaveLength(1);
    expect(stack.indexOf("Noto Color Emoji")).toBeLessThan(
      stack.indexOf("sans-serif"),
    );
  });

  it("uses bundled subtitle font families for stable preview and render output", () => {
    expect(getFontStack("Impact")).toContain("OpenShortsImpact");
    expect(getFontStack("Verdana")).toContain("OpenShortsSans");
    expect(getFontStack("Georgia")).toContain("OpenShortsSerif");
    expect(getFontStack("Courier New")).toContain("OpenShortsMono");
    expect(subtitleFontFace).toContain("OpenShortsImpact");
    expect(subtitleFontFace).toContain("/fonts/OpenShortsImpact.ttf");
  });
});
