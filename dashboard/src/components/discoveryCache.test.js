import { expect, it, vi } from "vitest";
import { frameKey, memoryCache, requestFrame } from "./discoveryCache";

it("shares preview loads, drops queued work and backs off after a failed decode", () => {
  const videos = [];
  const create = vi.spyOn(document, "createElement").mockImplementation(() => {
    const video = { load: vi.fn(), removeAttribute: vi.fn() };
    videos.push(video);
    return video;
  });
  const clock = vi.spyOn(Date, "now").mockReturnValue(0);
  try {
    const notify = vi.fn();
    const cancel = requestFrame("A", "/a", notify);
    requestFrame("A", "/a", notify.bind(null));
    cancel();
    requestFrame("B", "/b", vi.fn());
    requestFrame("C", "/c", vi.fn());
    requestFrame("D", "/d", vi.fn())();
    expect(videos).toHaveLength(3);
    for (const video of videos) video.onerror();
    expect(notify).toHaveBeenCalledTimes(1);
    requestFrame("A", "/a", notify);
    expect(videos).toHaveLength(3);
    clock.mockReturnValue(31000);
    requestFrame("A", "/a", notify);
    expect(videos).toHaveLength(4);
    videos[3].onerror();
  } finally {
    create.mockRestore();
    clock.mockRestore();
  }
});

it("expires from insertion, evicts the least recently used entry, and clears on request", () => {
  const cache = memoryCache(2, 100);
  const clock = vi.spyOn(Date, "now").mockReturnValue(0);
  try {
    cache.put("a", 1);
    cache.put("b", 2);
    clock.mockReturnValue(99);
    expect(cache.get("a")).toBe(1);
    cache.put("c", 3);
    expect(cache.get("b")).toBeUndefined();
    clock.mockReturnValue(100);
    expect(cache.get("a")).toBeUndefined();
    expect(cache.get("c")).toBe(3);
    cache.clear();
    expect(cache.get("c")).toBeUndefined();
  } finally {
    clock.mockRestore();
  }
});

it("isolates frames by storage URL and object version", () => {
  const item = { size: 10, modified: "today", etag: "v1" };
  const first = frameKey("/preview?bucket=one&key=a", item);
  expect(frameKey("/preview?bucket=two&key=a", item)).not.toBe(first);
  for (const change of [
    { size: 11 },
    { modified: "tomorrow" },
    { etag: "v2" },
  ]) {
    expect(
      frameKey("/preview?bucket=one&key=a", { ...item, ...change }),
    ).not.toBe(first);
  }
});
