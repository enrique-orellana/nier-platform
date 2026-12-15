import { describe, expect, it, vi } from "vitest";
import { renderInBrowser } from "../../lib/renderInBrowser";
import {
  buildRemotionRenderProps,
  burnLocalEditorSubtitles,
  cleanSubtitleCue,
  cueCaptionsForRender,
  renderLocalVideoOnBackend,
  renderLocalVideoOnBrowser,
  regenerateWordTimedCues,
  resolveProjectExportStartSeconds,
  subtitleCuesForExport,
  syncSubtitleCue,
} from "./localEditorRender";

vi.mock("../../lib/renderInBrowser", () => ({ renderInBrowser: vi.fn() }));

describe("local editor Remotion rendering", () => {
  it("uses the master clip offset but not for an already-trimmed source clip", () => {
    expect(
      resolveProjectExportStartSeconds(
        "https://storage.example/openshorts-media/job-1/master/source.mp4",
        1686,
      ),
    ).toBe(1686);
    expect(
      resolveProjectExportStartSeconds(
        "https://storage.example/openshorts-media/job-1/clips/render-1/source_clip_4.mp4",
        1686,
      ),
    ).toBe(0);
  });

  it("prefers the active editor trim over stale clip metadata", () => {
    expect(
      resolveProjectExportStartSeconds(
        "https://storage.example/openshorts-media/job-1/master/source.mp4",
        1686,
        962,
      ),
    ).toBe(962);
  });

  it("removes terminal periods without changing cue or word timings", () => {
    expect(
      cleanSubtitleCue({
        id: "cue-1",
        text: 'Lo sé..."',
        startMs: 120,
        endMs: 980,
        captions: [
          { text: "Lo", startMs: 120, endMs: 400 },
          { text: 'sé..."', startMs: 400, endMs: 980 },
        ],
      }),
    ).toEqual({
      id: "cue-1",
      text: 'Lo sé"',
      startMs: 120,
      endMs: 980,
      captions: [
        { text: "Lo", startMs: 120, endMs: 400 },
        { text: 'sé"', startMs: 400, endMs: 980 },
      ],
    });
  });

  it("preserves local editor subtitle styles in the render contract", () => {
    const props = buildRemotionRenderProps({
      durationSeconds: 6,
      fps: 25,
      width: 608,
      height: 1080,
      subtitleCues: [{ id: "cue-1", text: "Hello", startMs: 500, endMs: 1500 }],
      subtitleStyle: {
        position: "custom",
        positionX: 700,
        positionY: 420,
        fontFamily: "Verdana",
        fontSize: 24,
      },
      subtitleReactions: [
        {
          id: "reaction-1",
          cueId: "cue-1",
          cueIndex: 0,
          startMs: 0,
          endMs: 900,
          emojis: ["😱"],
        },
      ],
      subtitleReactionStyle: {
        position: "left",
        animation: "shake",
        scale: 2,
        spacing: 16,
      },
      hook: {
        text: "Hook",
        startMs: 0,
        endMs: 2000,
        size: "M",
        entranceAnimation: "fade",
        color: "#FFFFFF",
        background: "#111111",
        fontFamily: "Arial, Helvetica, sans-serif",
        fontSize: 48,
        layoutFormat: "standard",
        facecamSize: "medium",
        position: "custom",
        positionX: 600.6,
        positionY: -20,
      },
    });

    expect(props).toMatchObject({
      durationInFrames: 150,
      fps: 25,
      width: 608,
      height: 1080,
    });
    expect(props.subtitles.captions).toEqual([
      { text: "Hello", startMs: 500, endMs: 1500 },
    ]);
    expect(props.subtitles.blocks).toBeUndefined();
    expect(props.subtitles.reactions).toEqual([
      expect.objectContaining({
        id: "reaction-1",
        cueId: "cue-1",
        cueIndex: 0,
        startMs: 500,
        endMs: 1500,
        emojis: ["😱"],
      }),
    ]);
    expect(props.subtitles.reactionStyle).toEqual({
      position: "left",
      animation: "shake",
      scale: 2,
      spacing: 16,
    });
    expect(props.subtitles.style).toMatchObject({
      fontFamily: "Verdana",
      fontSize: 24,
      borderWidth: 2,
      position: "custom",
      positionX: 700,
      positionY: 420,
    });
    expect(props.hook).toMatchObject({
      text: "Hook",
      displayDurationSec: 2,
      position: "custom",
      color: "#FFFFFF",
      background: "#111111",
      fontFamily: "Arial, Helvetica, sans-serif",
      fontSize: 48,
      layoutFormat: "standard",
      facecamSize: "medium",
      positionX: 601,
      positionY: 0,
    });
  });

  it("preserves layout segments in local render props", () => {
    const segments = [
      {
        id: "layout-1",
        startMs: 0,
        endMs: 1000,
        format: "standard",
        transition: "cut",
        transitionDurationMs: 250,
      },
      {
        id: "layout-2",
        startMs: 1000,
        endMs: 2000,
        format: "streamer_stack",
        transition: "crossfade",
        transitionDurationMs: 250,
      },
    ];
    expect(
      buildRemotionRenderProps({
        durationSeconds: 2,
        width: 608,
        height: 1080,
        layout: { format: "standard", segments },
      }).layout,
    ).toEqual({ format: "standard", segments });
  });

  it("preserves the hook box style in local render props", () => {
    const props = buildRemotionRenderProps({
      durationSeconds: 2,
      fps: 30,
      width: 1080,
      height: 1920,
      hook: {
        text: "First\nSecond",
        position: "top",
        size: "M",
        entranceAnimation: "none",
        displayDurationSec: 2,
        boxStyle: "headline_cards",
      },
    });

    expect(props.hook).toMatchObject({ boxStyle: "headline_cards" });
  });

  it("leaves subtitle block grouping to the renderer for word-level cues", () => {
    const props = buildRemotionRenderProps({
      durationSeconds: 2,
      fps: 25,
      width: 608,
      height: 1080,
      subtitleCues: [
        { text: "Hello", startMs: 0, endMs: 400 },
        { text: "world", startMs: 400, endMs: 800 },
      ],
      subtitleStyle: { displayMode: "phrase" },
    });

    expect(props.subtitles.blocks).toBeUndefined();
  });

  it("preserves Clip Generator word timings when generated cues are rendered", () => {
    const props = buildRemotionRenderProps({
      durationSeconds: 2,
      fps: 25,
      width: 608,
      height: 1080,
      subtitleCues: [
        {
          text: "Do I",
          startMs: 200,
          endMs: 550,
          captions: [
            { text: "Do", startMs: 200, endMs: 400 },
            { text: "I", startMs: 400, endMs: 550 },
          ],
        },
      ],
      useWordLevelSubtitleTiming: true,
    });

    expect(props.subtitles.captions).toEqual([
      { text: "Do", startMs: 200, endMs: 400 },
      { text: "I", startMs: 400, endMs: 550 },
    ]);
    expect(props.subtitles.blocks).toBeUndefined();
  });

  it("preserves phrase word timings and uses one-word display when enabled", () => {
    const cue = {
      text: "Do I",
      startMs: 200,
      endMs: 550,
      captions: [
        { text: "Do", startMs: 200, endMs: 400 },
        { text: "I", startMs: 400, endMs: 550 },
      ],
    };
    const sharedProps = {
      durationSeconds: 2,
      fps: 25,
      width: 608,
      height: 1080,
      subtitleCues: [cue],
    };

    expect(buildRemotionRenderProps(sharedProps).subtitles.captions).toEqual(
      cue.captions,
    );
    expect(
      buildRemotionRenderProps(sharedProps).subtitles.style.displayMode,
    ).toBe("phrase");
    expect(
      buildRemotionRenderProps({
        ...sharedProps,
        subtitleCues: [
          {
            ...cue,
            captions: [
              { text: "Something", startMs: 200, endMs: 400 },
              { text: "I", startMs: 400, endMs: 550 },
            ],
          },
        ],
      }).subtitles.captions,
    ).toEqual([{ text: "Do I", startMs: 200, endMs: 550 }]);
    expect(
      buildRemotionRenderProps({
        ...sharedProps,
        useWordLevelSubtitleTiming: true,
        subtitleStyle: { displayMode: "phrase" },
      }).subtitles.captions,
    ).toEqual(cue.captions);
    expect(
      buildRemotionRenderProps({
        ...sharedProps,
        useWordLevelSubtitleTiming: true,
        subtitleStyle: { displayMode: "phrase" },
      }).subtitles.style.displayMode,
    ).toBe("single-word");
    expect(
      buildRemotionRenderProps({
        ...sharedProps,
        subtitleStyle: { displayMode: "single-word" },
      }).subtitles.style.displayMode,
    ).toBe("phrase");
  });

  it("renders each subtitle timing mode with matching caption shape and display", () => {
    const cue = {
      text: "Wait here please",
      startMs: 100,
      endMs: 1000,
      captions: [
        { text: "Wait", startMs: 100, endMs: 350 },
        { text: "here", startMs: 450, endMs: 700 },
        { text: "please", startMs: 800, endMs: 1000 },
      ],
    };
    const shared = {
      durationSeconds: 2,
      width: 1080,
      height: 1920,
      subtitleCues: [cue],
      subtitleStyle: { animation: "karaoke" },
    };

    const singleWord = buildRemotionRenderProps({
      ...shared,
      subtitleTimingMode: "single-word",
    }).subtitles;
    expect(singleWord.style.displayMode).toBe("single-word");
    expect(singleWord.captions).toEqual(cue.captions);

    const timedPhrase = buildRemotionRenderProps({
      ...shared,
      subtitleTimingMode: "timed-phrase",
    }).subtitles;
    expect(timedPhrase.style.displayMode).toBe("phrase");
    expect(timedPhrase.captions).toEqual(cue.captions);

    const phrase = buildRemotionRenderProps({
      ...shared,
      subtitleTimingMode: "phrase",
    }).subtitles;
    expect(phrase.style.displayMode).toBe("phrase");
    expect(phrase.captions).toEqual([
      { text: cue.text, startMs: cue.startMs, endMs: cue.endMs },
    ]);
  });

  it("uses edited cue text instead of stale generated words", () => {
    const props = buildRemotionRenderProps({
      durationSeconds: 2,
      fps: 25,
      width: 608,
      height: 1080,
      subtitleCues: [
        {
          text: "Updated subtitle text",
          startMs: 200,
          endMs: 800,
          captions: [
            { text: "Original", startMs: 200, endMs: 500 },
            { text: "subtitle", startMs: 500, endMs: 800 },
          ],
        },
      ],
      useWordLevelSubtitleTiming: true,
    });

    expect(props.subtitles.captions).toEqual([
      { text: "Updated", startMs: 200, endMs: 400 },
      { text: "subtitle", startMs: 400, endMs: 600 },
      { text: "text", startMs: 600, endMs: 800 },
    ]);
  });

  it("creates word timings when an imported cue is edited", () => {
    const nextCue = syncSubtitleCue(
      { text: "Original text", startMs: 100, endMs: 900 },
      { text: "Edited cue text", startMs: 100, endMs: 900 },
      { useWordLevelTiming: true },
    );

    expect(nextCue.captions).toEqual([
      { text: "Edited", startMs: 100, endMs: 367 },
      { text: "cue", startMs: 367, endMs: 633 },
      { text: "text", startMs: 633, endMs: 900 },
    ]);
  });

  it("converts a sentence caption into one timing per word", () => {
    const nextCue = syncSubtitleCue(
      {
        text: "One two three",
        startMs: 100,
        endMs: 1000,
        captions: [{ text: "One two three", startMs: 100, endMs: 1000 }],
      },
      {
        text: "One two three",
        startMs: 100,
        endMs: 1000,
        captions: [{ text: "One two three", startMs: 100, endMs: 1000 }],
      },
      { useWordLevelTiming: true },
    );

    expect(nextCue.captions).toEqual([
      { text: "One", startMs: 100, endMs: 400 },
      { text: "two", startMs: 400, endMs: 700 },
      { text: "three", startMs: 700, endMs: 1000 },
    ]);
    expect(nextCue.captionTimingSource).toBe("estimated");
  });

  it("preserves existing word gaps whenever the mode is enabled", () => {
    const cue = {
      id: "cue-1",
      text: "Hi. Do you need anything?",
      startMs: 100,
      endMs: 4000,
      captions: [
        { text: "Hi.", startMs: 100, endMs: 300 },
        { text: "Do", startMs: 2300, endMs: 2500 },
        { text: "you", startMs: 2500, endMs: 2700 },
        { text: "need", startMs: 2700, endMs: 3000 },
        { text: "anything?", startMs: 3000, endMs: 3600 },
      ],
      captionTimingSource: "estimated",
    };

    const firstEnable = regenerateWordTimedCues([cue]);
    const nextEnable = regenerateWordTimedCues(firstEnable);

    expect(firstEnable[0].captions).toEqual(cue.captions);
    expect(nextEnable[0].captions).toEqual(cue.captions);
    expect(nextEnable[0].captionTimingSource).toBe("estimated");
  });

  it("keeps valid word timings supplied with a phrase-wide previous caption", () => {
    const nextCue = syncSubtitleCue(
      {
        text: "One two",
        startMs: 100,
        endMs: 1000,
        captions: [{ text: "One two", startMs: 100, endMs: 1000 }],
      },
      {
        text: "One two",
        startMs: 100,
        endMs: 1000,
        captions: [
          { text: "One", startMs: 100, endMs: 350 },
          { text: "two", startMs: 350, endMs: 1000 },
        ],
      },
      { useWordLevelTiming: true },
    );

    expect(nextCue.captions).toEqual([
      { text: "One", startMs: 100, endMs: 350 },
      { text: "two", startMs: 350, endMs: 1000 },
    ]);
  });

  it("preserves supplied word timings when the previous cue has none", () => {
    const nextCue = syncSubtitleCue(
      { text: "One two", startMs: 100, endMs: 1000 },
      {
        text: "One two",
        startMs: 100,
        endMs: 1000,
        captions: [
          { text: "One", startMs: 100, endMs: 250 },
          { text: "two", startMs: 250, endMs: 1000 },
        ],
      },
      { useWordLevelTiming: true },
    );

    expect(nextCue.captions).toEqual([
      { text: "One", startMs: 100, endMs: 250 },
      { text: "two", startMs: 250, endMs: 1000 },
    ]);
  });

  it("exports per-word subtitle timings when enabled and full cues when disabled", () => {
    const cue = {
      text: "One two three",
      startMs: 100,
      endMs: 1000,
      captions: [{ text: "One two three", startMs: 100, endMs: 1000 }],
    };

    expect(
      subtitleCuesForExport([cue], {
        useWordLevelTiming: true,
        timeOffsetMs: 500,
      }).map(({ text, startMs, endMs }) => ({ text, startMs, endMs })),
    ).toEqual([
      { text: "One", startMs: 600, endMs: 900 },
      { text: "two", startMs: 900, endMs: 1200 },
      { text: "three", startMs: 1200, endMs: 1500 },
    ]);
    expect(
      subtitleCuesForExport([cue], {
        useWordLevelTiming: false,
        timeOffsetMs: 500,
      }).map(({ text, startMs, endMs }) => ({ text, startMs, endMs })),
    ).toEqual([{ text: "One two three", startMs: 600, endMs: 1500 }]);
  });

  it("omits cues with invalid time ranges from word-level exports", () => {
    expect(
      subtitleCuesForExport(
        [
          { text: "Bad timing", startMs: 500, endMs: 400 },
          { text: "Good timing", startMs: 100, endMs: 600 },
        ],
        { useWordLevelTiming: true },
      ).map(({ text, startMs, endMs }) => ({ text, startMs, endMs })),
    ).toEqual([
      { text: "Good", startMs: 100, endMs: 350 },
      { text: "timing", startMs: 350, endMs: 600 },
    ]);
  });

  it("rebuilds malformed nested word timings from the cue range", () => {
    expect(
      subtitleCuesForExport(
        [
          {
            text: "One two",
            startMs: 100,
            endMs: 900,
            captions: [
              { text: "One", startMs: 500, endMs: 400 },
              { text: "two", startMs: 400, endMs: 900 },
            ],
          },
        ],
        { useWordLevelTiming: true },
      ).map(({ text, startMs, endMs }) => ({ text, startMs, endMs })),
    ).toEqual([
      { text: "One", startMs: 100, endMs: 500 },
      { text: "two", startMs: 500, endMs: 900 },
    ]);
  });

  it("keeps word-level export bounded when a cue is too short to split", () => {
    expect(
      subtitleCuesForExport([{ text: "One two three", startMs: 0, endMs: 1 }], {
        useWordLevelTiming: true,
      }).map(({ text, startMs, endMs }) => ({ text, startMs, endMs })),
    ).toEqual([{ text: "One two three", startMs: 0, endMs: 1 }]);
  });

  it("moves generated word timings with the cue", () => {
    const nextCue = syncSubtitleCue(
      {
        text: "Move this",
        startMs: 100,
        endMs: 500,
        captions: [
          { text: "Move", startMs: 100, endMs: 300 },
          { text: "this", startMs: 300, endMs: 500 },
        ],
      },
      { text: "Move this", startMs: 600, endMs: 1000 },
      { useWordLevelTiming: true },
    );

    expect(nextCue.captions).toEqual([
      { text: "Move", startMs: 600, endMs: 800 },
      { text: "this", startMs: 800, endMs: 1000 },
    ]);
  });

  it("moves stale nested caption timings into the edited cue range", () => {
    expect(
      cueCaptionsForRender({
        text: "Oh,",
        startMs: 16678,
        endMs: 17078,
        captions: [{ text: "Oh,", startMs: 17500, endMs: 17900 }],
      }),
    ).toEqual([{ text: "Oh,", startMs: 16678, endMs: 17078 }]);
  });

  it("preserves real word intervals that leave silence inside the cue", () => {
    const cue = {
      text: "Wait here",
      startMs: 0,
      endMs: 1000,
      captions: [
        { text: "Wait", startMs: 100, endMs: 300 },
        { text: "here", startMs: 400, endMs: 800 },
      ],
    };

    expect(
      subtitleCuesForExport([cue], {
        useWordLevelTiming: true,
        timeOffsetMs: 500,
      }).map(({ text, startMs, endMs }) => ({ text, startMs, endMs })),
    ).toEqual([
      { text: "Wait", startMs: 600, endMs: 800 },
      { text: "here", startMs: 900, endMs: 1300 },
    ]);
  });

  it("keeps manually edited word timings when the cue text matches them", () => {
    const nextCue = syncSubtitleCue(
      {
        text: "Keep timing",
        startMs: 0,
        endMs: 1000,
        captions: [
          { text: "Keep", startMs: 0, endMs: 300 },
          { text: "timing", startMs: 300, endMs: 1000 },
        ],
      },
      {
        text: "Keep timing",
        startMs: 0,
        endMs: 1000,
        captions: [
          { text: "Keep", startMs: 0, endMs: 700 },
          { text: "timing", startMs: 700, endMs: 1000 },
        ],
      },
      { useWordLevelTiming: true },
    );

    expect(nextCue.captions[0].endMs).toBe(700);
  });

  it("renders locally with the same Remotion/WebCodecs composition", async () => {
    renderInBrowser.mockResolvedValue("blob:rendered-mp4");

    const outputUrl = await renderLocalVideoOnBrowser({
      videoUrl: "blob:source",
      durationSeconds: 2,
      fps: 25,
      width: 608,
      height: 1080,
      subtitleCues: [{ text: "Hello", startMs: 0, endMs: 1000 }],
      subtitleStyle: { position: "bottom" },
      onProgress: vi.fn(),
    });

    expect(outputUrl).toBe("blob:rendered-mp4");
    expect(renderInBrowser).toHaveBeenCalledWith(
      expect.objectContaining({
        videoUrl: "blob:source",
        durationInSeconds: 2,
        fps: 25,
        width: 608,
        height: 1080,
        subtitles: expect.objectContaining({
          captions: [{ text: "Hello", startMs: 0, endMs: 1000 }],
        }),
      }),
    );
  });

  it("falls back to the native backend renderer for unsupported browser codecs", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ renderId: "render-1", jobId: "local-editor-1" }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          status: "done",
          progress: 100,
          outputUrl: "/output/local-editor-1/render.mp4",
        }),
      });
    const outputUrl = await renderLocalVideoOnBackend({
      file: new File(["video"], "source.mp4", { type: "video/mp4" }),
      durationSeconds: 2,
      width: 608,
      height: 1080,
      pollMs: 0,
      fetchImpl,
    });

    expect(outputUrl).toBe("/output/local-editor-1/render.mp4");
    expect(fetchImpl.mock.calls[0][1].body).toBeInstanceOf(FormData);
    expect(fetchImpl.mock.calls[1][0]).toBe("/api/render/render-1");
  });

  it("keeps backend export progress below 100 until rendering is done", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ renderId: "render-1", jobId: "local-editor-1" }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ status: "rendering", progress: 100 }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          status: "done",
          progress: 100,
          outputUrl: "/output/local-editor-1/render.mp4",
        }),
      });
    const progress = [];

    await renderLocalVideoOnBackend({
      file: new File(["video"], "source.mp4", { type: "video/mp4" }),
      durationSeconds: 2,
      width: 608,
      height: 1080,
      pollMs: 0,
      fetchImpl,
      onProgress: (value) => progress.push(value),
    });

    expect(progress).toEqual([0.99, 1]);
  });

  it("uses the project backend render path without downloading the source", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ renderId: "render-1", status: "queued" }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          status: "done",
          progress: 100,
          outputUrl: "/output/job-1/render.mp4",
        }),
      });

    const outputUrl = await renderLocalVideoOnBackend({
      sourceUrl:
        "https://storage.example/openshorts-media/job-1/clips/clip.mp4",
      jobId: "job-1",
      clipIndex: 2,
      durationSeconds: 2,
      fps: 60,
      videoStartSeconds: 1686,
      width: 1080,
      height: 1920,
      pollMs: 0,
      fetchImpl,
    });

    expect(outputUrl).toBe("/output/job-1/render.mp4");
    expect(fetchImpl.mock.calls[0][0]).toBe("/api/render");
    expect(fetchImpl.mock.calls[1][0]).toBe("/api/render/render-1");
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toMatchObject({
      jobId: "job-1",
      clipIndex: 2,
      props: {
        videoUrl:
          "https://storage.example/openshorts-media/job-1/clips/clip.mp4",
        fps: 60,
        videoStartSeconds: 1686,
      },
    });
  });

  it("keeps the published object storage URL returned by the backend", async () => {
    const publishedUrl =
      "http://storage.example/openshorts-media/job-1/clips/render-1/remotion.mp4";
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ renderId: "render-1", jobId: "local-editor-1" }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          status: "done",
          progress: 100,
          outputUrl: publishedUrl,
        }),
      });

    const outputUrl = await renderLocalVideoOnBackend({
      file: new File(["video"], "source.mp4", { type: "video/mp4" }),
      durationSeconds: 2,
      pollMs: 0,
      fetchImpl,
    });

    expect(outputUrl).toBe(publishedUrl);
  });

  it("renders imported and edited cues through the native Remotion path once", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ renderId: "render-1", jobId: "local-editor-1" }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          status: "done",
          progress: 100,
          outputUrl: "/output/local-editor-1/render.mp4",
        }),
      });

    const outputUrl = await burnLocalEditorSubtitles({
      file: new File(["video"], "source.mp4", { type: "video/mp4" }),
      durationSeconds: 2,
      videoStartSeconds: 962,
      width: 608,
      height: 1080,
      subtitleCues: [
        { text: "Do I need to undress?", startMs: 0, endMs: 1000 },
      ],
      subtitleStyle: {
        position: "bottom",
        fontFamily: "Verdana",
        fontSize: 24,
      },
      pollMs: 0,
      fetchImpl,
    });

    expect(outputUrl).toBe("/output/local-editor-1/render.mp4");
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(
      JSON.parse(fetchImpl.mock.calls[0][1].body.get("props")),
    ).toMatchObject({ videoStartSeconds: 962 });
    expect(
      JSON.parse(fetchImpl.mock.calls[0][1].body.get("props")).subtitles.blocks,
    ).toBeUndefined();
  });

  it("uses the Clip Generator Remotion path for word-timed generated cues", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ renderId: "render-1", jobId: "local-editor-1" }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          status: "done",
          progress: 100,
          outputUrl: "/output/local-editor-1/render.mp4",
        }),
      });

    const outputUrl = await burnLocalEditorSubtitles({
      file: new File(["video"], "source.mp4", { type: "video/mp4" }),
      durationSeconds: 2,
      width: 608,
      height: 1080,
      subtitleCues: [
        {
          text: "Do I",
          startMs: 0,
          endMs: 800,
          captions: [
            { text: "Do", startMs: 0, endMs: 400 },
            { text: "I", startMs: 400, endMs: 800 },
          ],
        },
      ],
      useWordLevelSubtitleTiming: true,
      pollMs: 0,
      fetchImpl,
    });

    expect(outputUrl).toBe("/output/local-editor-1/render.mp4");
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(
      JSON.parse(fetchImpl.mock.calls[0][1].body.get("props")).subtitles
        .captions,
    ).toEqual([
      { text: "Do", startMs: 0, endMs: 400 },
      { text: "I", startMs: 400, endMs: 800 },
    ]);
  });
});

it("keeps uneven imported word timings across line breaks in Clean Karaoke", () => {
  const captions = [
    { text: "Hi", startMs: 0, endMs: 140 },
    { text: "there", startMs: 140, endMs: 1000 },
  ];
  const cue = { text: "Hi\nthere", startMs: 0, endMs: 1000, captions };
  expect(regenerateWordTimedCues([cue])[0].captions).toEqual(captions);
  const props = buildRemotionRenderProps({
    durationSeconds: 1,
    width: 1080,
    height: 1920,
    subtitleCues: [cue],
    subtitleStyle: { animation: "clean-karaoke" },
  });
  expect(props.subtitles.captions).toEqual(captions);
  expect(props.subtitles.style.displayMode).toBe("phrase");
});

it("splits untimed boxed Karaoke phrases into wrappable words", () => {
  const render = (animation) =>
    buildRemotionRenderProps({
      durationSeconds: 2,
      width: 1080,
      height: 1920,
      subtitleCues: [{ text: "Hi there", startMs: 0, endMs: 1000 }],
      subtitleStyle: { animation },
    }).subtitles;
  expect(render("karaoke").captions).toEqual(render("clean-karaoke").captions);
  expect(render("karaoke").captions).toHaveLength(2);
  expect(render("none").captions).toHaveLength(1);
});
