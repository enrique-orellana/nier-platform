import { describe, expect, it } from "vitest";
import { getHyperFramesImport } from "./hyperframesMedia";

describe("getHyperFramesImport", () => {
  const origin = "http://localhost:18575";

  it("uses the object key filename for Nextcloud storage URLs", () => {
    expect(
      getHyperFramesImport(
        {
          video_url:
            "/api/storage/content?bucket=artifacts&key=job-1%2Fclip-2.mp4",
          title: "A nice title",
        },
        origin,
      ),
    ).toEqual({
      source: "/api/storage/content?bucket=artifacts&key=job-1%2Fclip-2.mp4",
      filename: "clip-2.mp4",
    });
  });

  it("prefers a download filename for object URLs with an opaque path", () => {
    expect(
      getHyperFramesImport(
        {
          video_url:
            "/api/storage/content?bucket=artifacts&key=job-1%2Fsource.mp4&download=edited.mov",
        },
        origin,
      )?.filename,
    ).toBe("edited.mov");
  });

  it("imports a deferred candidate's clean clip range instead of its source", () => {
    expect(
      getHyperFramesImport(
        {
          video_url: "/api/storage/content?key=job-1%2Fsource.mp4",
          source_preview: true,
          job_id: "job-1",
          index: 3,
          start: 5.2,
          end: 14.8,
        },
        origin,
      ),
    ).toEqual({
      source: "/api/projects/job-1/clips/3/clean.mp4",
      filename: "clean.mp4",
    });
  });

  it("rejects deferred candidates without a valid selected range", () => {
    expect(
      getHyperFramesImport(
        {
          video_url: "/api/storage/content?key=job-1%2Fsource.mp4",
          source_preview: true,
          job_id: "job-1",
          index: 3,
          start: 8,
          end: 8,
        },
        origin,
      ),
    ).toBeNull();
  });

  it("gives opaque blobs a supported extension based on their title", () => {
    expect(
      getHyperFramesImport(
        { video_url: "blob:http://localhost/video-id", title: "Clip 2" },
        origin,
      ),
    ).toEqual({
      source: "blob:http://localhost/video-id",
      filename: "Clip 2.mp4",
    });
  });
});
