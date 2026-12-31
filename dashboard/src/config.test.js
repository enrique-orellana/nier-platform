import { afterEach, describe, expect, it, vi } from "vitest";
import { getApiUrl, localModelUrl } from "./config";

describe("local model URLs", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("only maps the container gateway on desktop", () => {
    const saved = "http://host.docker.internal:1234/v1";
    vi.stubEnv("VITE_OPENSHORTS_DESKTOP", "0");
    expect(localModelUrl(saved)).toBe(saved);
    vi.stubEnv("VITE_OPENSHORTS_DESKTOP", "1");
    expect(localModelUrl(saved)).toBe("http://127.0.0.1:1234/v1");
    expect(localModelUrl(null)).toBeNull();
    const external = "http://host.docker.internal.example.org:1234";
    expect(localModelUrl(external)).toBe(external);
  });
});

describe("getApiUrl", () => {
  it("returns an empty URL when the path is missing", () => {
    expect(getApiUrl()).toBe("");
    expect(getApiUrl(null)).toBe("");
  });

  it("normalizes relative paths and preserves absolute URLs", () => {
    expect(getApiUrl("api/health")).toBe("/api/health");
    expect(getApiUrl("/api/health")).toBe("/api/health");
    expect(getApiUrl("https://example.com/video.mp4")).toBe(
      "https://example.com/video.mp4",
    );
  });
});
