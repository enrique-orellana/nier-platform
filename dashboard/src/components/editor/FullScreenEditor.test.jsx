import React from "react";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import FullScreenEditor, {
  localEditorStateToManifest,
  mergeSavedSubtitleReactionFields,
  manifestToLocalEditorState,
  manifestWithClipLayout,
} from "./FullScreenEditor";
import { manifestWithInheritedTranslationTracks } from "./subtitleTrackInheritance";
import { resolveLocalEditorSourceUrl } from "./fullScreenEditorSource";
import { SUBTITLE_STYLE_TEMPLATES } from "../local-editor/localEditorStyles";
import { EDITOR_PREFERENCES_STORAGE_KEY } from "../local-editor/localEditorPreferences";

const renderVersionMocks = vi.hoisted(() => ({
  saveDraftVersion: vi.fn(),
  saveAndRenderVersion: vi.fn(),
}));
vi.mock("../../editor/renderVersion", () => renderVersionMocks);
vi.mock("../../components/RemotionPreview", () => ({
  default: ({
    currentFrame = 0,
    durationInSeconds,
    videoUrl,
    videoStartSeconds = 0,
    layout = null,
    onSourceDimensionsChange,
  }) => (
    <div
      data-testid="remotion-player-frame"
      data-duration={durationInSeconds}
      data-video-url={videoUrl}
      data-video-start-seconds={videoStartSeconds}
      data-layout-format={layout?.format || ""}
    >
      {currentFrame}
      <button
        type="button"
        data-testid="mock-report-source-dimensions"
        onClick={() =>
          onSourceDimensionsChange?.({ width: 1920, height: 1080 })
        }
      >
        report source dimensions
      </button>
    </div>
  ),
}));

const manifest = {
  timeline: {
    source_video_url: "https://example.test/video.mp4",
    trim: { start_sec: 0, end_sec: 10 },
  },
  layers: {
    hook: { text: "Original hook", startMs: 1000, endMs: 3000 },
    subtitles: null,
    effects: null,
  },
  subtitle_tracks: [
    {
      id: "original",
      label: "Original",
      language: "es",
      cues: [{ text: "Hola", startMs: 1000, endMs: 2000 }],
    },
  ],
};

describe("FullScreenEditor", () => {
  it("does not rebuild imported words from matching transcript text", () => {
    const cues = [
      { text: "Hi", startMs: 120, endMs: 190 },
      { text: "there", startMs: 250, endMs: 880 },
    ].map((c) => ({ ...c, captionTimingSource: "imported" }));
    const state = manifestToLocalEditorState(
      {
        timeline: {
          transcript: {
            segments: [
              {
                text: "Hi there",
                start: 0,
                end: 1,
                words: [
                  { word: "Hi", start: 0, end: 0.5 },
                  { word: "there", start: 0.5, end: 1 },
                ],
              },
            ],
          },
        },
        subtitle_tracks: [{ id: "original", origin: "original", cues }],
      },
      "original",
    );
    expect(state.subtitleCues).toMatchObject(cues);
  });
  it("inherits missing master translation tracks clipped to the clip range", () => {
    const clipManifest = {
      timeline: { trim: { start_sec: 5, end_sec: 8 } },
      subtitle_tracks: [
        { id: "original", language: "it", origin: "original", cues: [] },
      ],
    };
    const sourceTracks = [
      {
        id: "original-source",
        language: "it",
        origin: "original",
        cues: [{ text: "Original", startMs: 5000, endMs: 6000 }],
      },
      {
        id: "translation-en",
        language: "en",
        origin: "translation",
        cues: [
          { text: "Before", startMs: 3000, endMs: 4500 },
          {
            text: "Inside",
            startMs: 4500,
            endMs: 6000,
            captions: [{ text: "Inside", startMs: 5200, endMs: 5400 }],
          },
          {
            text: "At the end",
            startMs: 7500,
            endMs: 8500,
            captions: [{ text: "end", startMs: 7800, endMs: 8200 }],
          },
        ],
      },
    ];

    const nextManifest = manifestWithInheritedTranslationTracks(
      clipManifest,
      sourceTracks,
    );

    expect(nextManifest.subtitle_tracks).toHaveLength(2);
    expect(nextManifest.subtitle_tracks[1]).toMatchObject({
      id: "translation-en",
      language: "en",
      cues: [
        {
          text: "Inside",
          startMs: 0,
          endMs: 1000,
          captions: [{ text: "Inside", startMs: 200, endMs: 400 }],
        },
        {
          text: "At the end",
          startMs: 2500,
          endMs: 3000,
          captions: [{ text: "end", startMs: 2800, endMs: 3000 }],
        },
      ],
    });
  });

  it("does not duplicate an existing translated language or inherit originals", () => {
    const clipManifest = {
      timeline: { trim: { start_sec: 5, end_sec: 8 } },
      subtitle_tracks: [
        { id: "original", language: "it", origin: "original", cues: [] },
        { id: "existing-en", language: "en", origin: "translation", cues: [] },
      ],
    };
    const sourceTracks = [
      {
        id: "master-en",
        language: "en-US",
        origin: "translation",
        cues: [{ text: "Existing", startMs: 5000, endMs: 6000 }],
      },
      {
        id: "master-original",
        language: "it",
        origin: "original",
        cues: [{ text: "Source", startMs: 5000, endMs: 6000 }],
      },
    ];

    expect(
      manifestWithInheritedTranslationTracks(clipManifest, sourceTracks),
    ).toBe(clipManifest);
  });

  it("does not inherit master translations when clip subtitles are disabled", () => {
    const clipManifest = {
      timeline: { trim: { start_sec: 5, end_sec: 8 } },
      subtitle_tracks_disabled: true,
      subtitle_tracks: [],
    };
    const sourceTracks = [
      {
        id: "translation-en",
        language: "en",
        origin: "translation",
        cues: [{ text: "Inherited", startMs: 5000, endMs: 6000 }],
      },
    ];

    expect(
      manifestWithInheritedTranslationTracks(clipManifest, sourceTracks),
    ).toBe(clipManifest);
  });

  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal(
      "open",
      vi.fn(() => null),
    );
  });

  afterEach(() => {
    localStorage.clear();
    vi.unstubAllGlobals();
    renderVersionMocks.saveDraftVersion.mockReset();
    renderVersionMocks.saveAndRenderVersion.mockReset();
  });

  it("uses remembered settings when a clip has no saved subtitle style or hook", () => {
    const state = manifestToLocalEditorState(
      {
        timeline: {
          source_video_url: "/videos/clip.mp4",
          trim: { start_sec: 0, end_sec: 10 },
        },
        layers: {},
        subtitle_tracks: [
          {
            id: "original",
            cues: [{ text: "Hola", startMs: 0, endMs: 1000 }],
          },
        ],
      },
      "original",
      "Remembered hook",
      "standard",
      {
        subtitleStyle: { fontSize: 42, fontFamily: "Impact" },
        subtitleLanguage: "fr",
        hookDefaults: {
          position: "center",
          size: "L",
          entranceAnimation: "fade",
          durationMs: 4000,
          color: "#ff0000",
          fontSize: 60,
          background: "#000000",
          fontFamily: "Arial",
        },
      },
    );

    expect(state.subtitleStyle).toMatchObject({
      fontSize: 42,
      fontFamily: "Impact",
    });
    expect(state.subtitleLanguage).toBe("fr");
    expect(state.hook).toMatchObject({
      text: "Remembered hook",
      position: "center",
      size: "L",
      entranceAnimation: "fade",
      endMs: 4000,
      color: "#ff0000",
      fontSize: 60,
      fontFamily: "Arial",
    });
  });

  it("uses the selected version render ratio as the local editor ratio", () => {
    const state = manifestToLocalEditorState(
      {
        render_spec: { width: 1080, height: 1920 },
        timeline: { source_video_url: "/videos/master.mp4" },
        layers: {},
      },
      "original",
    );

    expect(state.aspectRatio).toBe("9:16");
  });

  it("converts incomplete saved word timings while loading a track", () => {
    const state = manifestToLocalEditorState(
      {
        timeline: {
          source_video_url: "/videos/clip.mp4",
          trim: { start_sec: 0, end_sec: 10 },
        },
        layers: {},
        subtitle_tracks: [
          {
            id: "translation-en",
            language: "en",
            origin: "translation",
            use_word_level_subtitle_timing: true,
            cues: [
              {
                text: "One two three",
                startMs: 100,
                endMs: 1000,
                captions: [
                  { text: "One two three", startMs: 100, endMs: 1000 },
                ],
              },
            ],
          },
        ],
      },
      "translation-en",
    );

    expect(state.useWordLevelSubtitleTiming).toBe(true);
    expect(state.subtitleStyle.displayMode).toBe("single-word");
    expect(state.subtitleCues[0].captions).toEqual([
      { text: "One", startMs: 100, endMs: 400 },
      { text: "two", startMs: 400, endMs: 700 },
      { text: "three", startMs: 700, endMs: 1000 },
    ]);
  });

  it("round-trips subtitle reactions without mutating the source manifest", () => {
    const source = {
      layers: {
        subtitles: {
          cues: [{ text: "Close", startMs: 0, endMs: 900 }],
          captions: [{ text: "Close", startMs: 0, endMs: 900 }],
        },
      },
      subtitle_tracks: [
        {
          id: "original",
          cues: [{ text: "Close", startMs: 0, endMs: 900 }],
          captions: [{ text: "Close", startMs: 0, endMs: 900 }],
          reactions: [
            {
              id: "r0",
              cueIndex: 0,
              startMs: 0,
              endMs: 900,
              emojis: ["😱"],
            },
          ],
          reactionStyle: {
            position: "left",
            animation: "shake",
            scale: 1.5,
            spacing: 16,
          },
        },
      ],
      active_subtitle_track_id: "original",
    };

    const state = manifestToLocalEditorState(source, "original");
    const next = localEditorStateToManifest(source, state, "original");

    expect(state.subtitleReactions[0]).toMatchObject({
      cueIndex: 0,
      emojis: ["😱"],
    });
    expect(state.subtitleReactionStyle).toEqual({
      position: "left",
      animation: "shake",
      scale: 1.5,
      spacing: 16,
    });
    expect(next.subtitle_tracks[0].reactions[0]).toMatchObject({
      cueIndex: 0,
      emojis: ["😱"],
    });
    expect(next.subtitle_tracks[0].reactionStyle).toEqual(
      source.subtitle_tracks[0].reactionStyle,
    );
    expect(next.layers.subtitles.reactions[0]).toMatchObject({
      cueIndex: 0,
      emojis: ["😱"],
    });
    expect(source.subtitle_tracks[0].reactions).toHaveLength(1);
    expect(source.layers.subtitles.reactions).toBeUndefined();
  });

  it("keeps generated reactions after saving and reloading a manifest", () => {
    const source = {
      layers: {
        subtitles: {
          cues: [{ id: "cue-0", text: "Close", startMs: 0, endMs: 900 }],
        },
      },
      subtitle_tracks: [
        {
          id: "original",
          cues: [{ id: "cue-0", text: "Close", startMs: 0, endMs: 900 }],
          reactions: [
            {
              id: "reaction-1",
              cueId: "cue-0",
              cueIndex: 0,
              startMs: 0,
              endMs: 900,
              emojis: ["🔥"],
            },
          ],
        },
      ],
      active_subtitle_track_id: "original",
    };

    const state = manifestToLocalEditorState(source, "original");
    const saved = localEditorStateToManifest(source, state, "original");
    const reloaded = manifestToLocalEditorState(saved, "original");

    expect(reloaded.subtitleReactions).toEqual([
      expect.objectContaining({
        id: "reaction-1",
        cueId: "cue-0",
        cueIndex: 0,
        emojis: ["🔥"],
      }),
    ]);
  });

  it("restores reaction fields when a save response omits them", () => {
    const requested = {
      subtitle_tracks: [
        {
          id: "original",
          cues: [{ id: "cue-0", text: "Close", startMs: 0, endMs: 900 }],
          reactions: [
            {
              id: "reaction-1",
              cueId: "cue-0",
              cueIndex: 0,
              startMs: 0,
              endMs: 900,
              emojis: ["🔥"],
            },
          ],
          reactionStyle: {
            position: "left",
            animation: "shake",
            scale: 1.5,
            spacing: 16,
          },
        },
      ],
      layers: {
        subtitles: {
          reactions: [{ cueIndex: 0, emojis: ["🔥"] }],
          reactionStyle: {
            position: "left",
            animation: "shake",
            scale: 1.5,
            spacing: 16,
          },
        },
      },
    };
    const sparseResponse = {
      subtitle_tracks: [
        {
          id: "original",
          cues: [{ id: "cue-0", text: "Close", startMs: 0, endMs: 900 }],
        },
      ],
      layers: { subtitles: { cues: requested.subtitle_tracks[0].cues } },
    };

    const merged = mergeSavedSubtitleReactionFields(requested, sparseResponse);

    expect(merged.subtitle_tracks[0].reactions).toEqual(
      requested.subtitle_tracks[0].reactions,
    );
    expect(merged.subtitle_tracks[0].reactionStyle).toEqual(
      requested.subtitle_tracks[0].reactionStyle,
    );
    expect(merged.layers.subtitles.reactions).toEqual(
      requested.layers.subtitles.reactions,
    );
  });

  it("keeps converted word cues and the one-word mode after saving", () => {
    const requested = {
      subtitle_tracks: [
        {
          id: "translation-en",
          use_word_level_subtitle_timing: true,
          style: { displayMode: "single-word" },
          cues: [
            {
              text: "One two",
              startMs: 0,
              endMs: 1000,
              captions: [
                { text: "One", startMs: 0, endMs: 500 },
                { text: "two", startMs: 500, endMs: 1000 },
              ],
            },
          ],
        },
      ],
      layers: {
        subtitles: {
          cues: [
            {
              text: "One two",
              startMs: 0,
              endMs: 1000,
              captions: [
                { text: "One", startMs: 0, endMs: 500 },
                { text: "two", startMs: 500, endMs: 1000 },
              ],
            },
          ],
          captions: [
            { text: "One", startMs: 0, endMs: 500 },
            { text: "two", startMs: 500, endMs: 1000 },
          ],
          style: { displayMode: "single-word" },
        },
      },
    };
    const saved = {
      subtitle_tracks: [
        {
          id: "translation-en",
          use_word_level_subtitle_timing: false,
          style: { displayMode: "phrase" },
          cues: [{ text: "One two", startMs: 0, endMs: 1000 }],
        },
      ],
      layers: { subtitles: {} },
    };

    const merged = mergeSavedSubtitleReactionFields(requested, saved);

    expect(merged.subtitle_tracks[0]).toMatchObject({
      use_word_level_subtitle_timing: true,
      style: { displayMode: "single-word" },
      cues: requested.subtitle_tracks[0].cues,
    });
    expect(merged.layers.subtitles).toMatchObject(requested.layers.subtitles);
  });

  it("defaults reaction state for manifests without a reaction layer", () => {
    const state = manifestToLocalEditorState(manifest, "original");

    expect(state.subtitleReactions).toEqual([]);
    expect(state.subtitleReactionStyle).toEqual({
      position: "above",
      animation: "pop",
      scale: 1,
      spacing: 16,
    });
  });

  it("round-trips layout segments without dropping existing clip layers", () => {
    const source = {
      ...manifest,
      layers: {
        ...manifest.layers,
        layout: {
          format: "standard",
          facecam_size: "medium",
          segments: [
            {
              id: "layout-1",
              startMs: 0,
              endMs: 10000,
              format: "standard",
              transition: "cut",
              transitionDurationMs: 250,
            },
          ],
        },
      },
    };
    const state = manifestToLocalEditorState(source, "original");
    const nextSegments = [
      {
        id: "layout-1",
        startMs: 0,
        endMs: 4000,
        format: "standard",
        transition: "cut",
        transitionDurationMs: 250,
      },
      {
        id: "layout-1-split-1",
        startMs: 4000,
        endMs: 10000,
        format: "streamer_stack",
        transition: "crossfade",
        transitionDurationMs: 250,
      },
    ];

    expect(state.layoutSegments).toEqual(source.layers.layout.segments);
    const next = localEditorStateToManifest(
      source,
      { ...state, layoutSegments: nextSegments },
      "original",
    );

    expect(next.layers.layout).toMatchObject({
      format: "standard",
      facecam_size: "medium",
      segments: nextSegments,
    });
    expect(next.layers.hook).toMatchObject(source.layers.hook);
    expect(next.subtitle_tracks[0].cues).toEqual(
      source.subtitle_tracks[0].cues,
    );
  });

  it("normalizes stale nested caption timings when loading an edited cue range", () => {
    const source = {
      ...manifest,
      use_word_level_subtitle_timing: true,
      subtitle_tracks: [
        {
          id: "original",
          language: "es",
          label: "Original",
          cues: [
            {
              text: "Oh,",
              startMs: 16678,
              endMs: 17078,
              captions: [{ text: "Oh,", startMs: 17500, endMs: 17900 }],
            },
          ],
        },
      ],
    };

    const state = manifestToLocalEditorState(source, "original");

    expect(state.subtitleCues[0].captions).toEqual([
      { text: "Oh,", startMs: 16678, endMs: 17078 },
    ]);
    expect(
      localEditorStateToManifest(source, state, "original").subtitle_tracks[0]
        .cues[0].captions,
    ).toEqual([{ text: "Oh,", startMs: 16678, endMs: 17078 }]);
  });

  it("round-trips subtitle timing mode per track while keeping the legacy flag aligned", () => {
    const source = {
      ...manifest,
      subtitle_tracks: [
        {
          id: "original",
          language: "en",
          cues: [
            {
              text: "Keep this pause",
              startMs: 100,
              endMs: 1000,
              captions: [
                { text: "Keep", startMs: 100, endMs: 350 },
                { text: "this", startMs: 450, endMs: 700 },
                { text: "pause", startMs: 800, endMs: 1000 },
              ],
            },
          ],
        },
      ],
      active_subtitle_track_id: "original",
    };

    for (const mode of ["single-word", "timed-phrase", "phrase"]) {
      const state = manifestToLocalEditorState(
        {
          ...source,
          subtitle_tracks: source.subtitle_tracks.map((track) => ({
            ...track,
            subtitle_timing_mode: mode,
            use_word_level_subtitle_timing: mode === "single-word",
          })),
        },
        "original",
      );
      expect(state.subtitleTimingMode).toBe(mode);
      expect(state.useWordLevelSubtitleTiming).toBe(mode === "single-word");

      const saved = localEditorStateToManifest(source, state, "original");
      expect(saved.subtitle_tracks[0]).toMatchObject({
        subtitle_timing_mode: mode,
        use_word_level_subtitle_timing: mode === "single-word",
      });
    }
  });

  it("marks the saved subtitle track as authoritative after a cue is deleted", () => {
    const source = {
      ...manifest,
      subtitle_tracks: [
        {
          id: "original",
          language: "es",
          label: "Original",
          origin: "original",
          cues: [
            { text: "Hola", startMs: 1000, endMs: 2000 },
            { text: "Adios", startMs: 3000, endMs: 4000 },
          ],
        },
      ],
    };
    const state = manifestToLocalEditorState(source, "original");
    const saved = localEditorStateToManifest(
      source,
      { ...state, subtitleCues: state.subtitleCues.slice(0, 1) },
      "original",
    );

    expect(saved.subtitle_tracks_edited).toBe(true);
    expect(saved.subtitle_tracks[0].cues).toEqual([
      { text: "Hola", startMs: 1000, endMs: 2000 },
    ]);
  });

  it("creates a full-duration segment from a legacy layout format", () => {
    const source = {
      ...manifest,
      layers: { ...manifest.layers, layout: { format: "streamer_stack" } },
    };
    const state = manifestToLocalEditorState(source, "original");

    expect(state.layoutSegments).toEqual([
      expect.objectContaining({
        startMs: 0,
        endMs: 10000,
        format: "streamer_stack",
      }),
    ]);
  });

  it("hydrates saved camera regions into a version layout", () => {
    const source = {
      ...manifest,
      layers: {
        ...manifest.layers,
        layout: {
          format: "streamer_stack",
          facecam_size: "medium",
          segments: [{ startMs: 0, endMs: 10000, format: "streamer_stack" }],
        },
      },
    };
    const webcamRegion = { x: 0.01, y: 0.42, width: 0.15, height: 0.25 };
    const gameplayRegion = { x: 0.17, y: 0, width: 0.83, height: 1 };

    const hydrated = manifestWithClipLayout(source, {
      webcam_region: webcamRegion,
      gameplay_region: gameplayRegion,
      gameplay_zoom: 1.25,
    });

    expect(hydrated.layers.layout).toMatchObject({
      format: "streamer_stack",
      webcam_region: webcamRegion,
      gameplay_region: gameplayRegion,
      gameplay_zoom: 1.25,
    });
    expect(hydrated.layers.layout.segments).toEqual(
      source.layers.layout.segments,
    );
  });

  it("shows a loading screen while a direct-link editor is loading", async () => {
    let resolveHistory;
    const historyResponse = new Promise((resolve) => {
      resolveHistory = resolve;
    });
    vi.stubGlobal(
      "fetch",
      vi.fn((url) => {
        if (String(url).endsWith("/versions")) return historyResponse;
        if (String(url).endsWith("/versions/v1"))
          return Promise.resolve({
            ok: true,
            json: async () => ({
              version: { version_id: "v1", status: "done" },
              manifest,
            }),
          });
        return Promise.resolve({
          ok: false,
          status: 404,
          json: async () => ({}),
        });
      }),
    );

    render(
      <FullScreenEditor
        jobId="job"
        clipIndex={0}
        clip={{ output_fps: 30, video_url: manifest.timeline.source_video_url }}
      />,
    );

    expect(
      screen.getByRole("status", { name: "Loading editor" }),
    ).toBeInTheDocument();

    resolveHistory({
      ok: true,
      json: async () => ({
        current_version_id: "v1",
        versions: [{ version_id: "v1", status: "done" }],
      }),
    });

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Export Video" }),
      ).toBeInTheDocument(),
    );
    expect(
      screen.queryByRole("status", { name: "Loading editor" }),
    ).not.toBeInTheDocument();
  });

  it("waits for the saved clip version before exposing its editor session", async () => {
    let resolveVersion;
    const versionResponse = new Promise((resolve) => {
      resolveVersion = resolve;
    });
    vi.stubGlobal(
      "fetch",
      vi.fn((url) => {
        if (String(url).endsWith("/versions"))
          return Promise.resolve({
            ok: true,
            json: async () => ({
              current_version_id: "v1",
              versions: [{ version_id: "v1", status: "done" }],
            }),
          });
        if (String(url).endsWith("/manifest"))
          return Promise.resolve({ ok: false, status: 404 });
        if (String(url).endsWith("/versions/v1")) return versionResponse;
        return Promise.resolve({ ok: false, status: 404 });
      }),
    );
    const onSessionReady = vi.fn();

    render(
      <FullScreenEditor
        isOpen
        jobId="job"
        clipIndex={0}
        clip={{ output_fps: 30, video_url: manifest.timeline.source_video_url }}
        onSessionReady={onSessionReady}
        onClose={vi.fn()}
      />,
    );

    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        expect.stringContaining("/versions/v1"),
      ),
    );
    expect(onSessionReady).not.toHaveBeenCalled();

    resolveVersion({
      ok: true,
      json: async () => ({
        version: { version_id: "v1", status: "done" },
        manifest,
      }),
    });

    await waitFor(() =>
      expect(onSessionReady).toHaveBeenCalledWith(
        expect.objectContaining({
          convertToNativeShort: expect.any(Function),
        }),
      ),
    );
  });

  it("uses the renewed master URL for local editor media", () => {
    expect(
      resolveLocalEditorSourceUrl({
        refreshedMasterVideoUrl:
          "https://storage.example/master/source.mp4?X-Amz-Date=fresh",
        clip: {
          video_url:
            "https://storage.example/master/source.mp4?X-Amz-Date=stale",
          source_video_url:
            "https://storage.example/master/source.mp4?X-Amz-Date=stale",
        },
        projectManifest: {
          timeline: {
            source_video_url:
              "https://storage.example/master/source.mp4?X-Amz-Date=manifest-stale",
          },
        },
      }),
    ).toBe("https://storage.example/master/source.mp4?X-Amz-Date=fresh");
  });

  it("uses a saved version source URL for local editor media", () => {
    const generatedVersionUrl =
      "https://storage.example/openshorts-media/job/clips/clip-1/source_clip_7.mp4?X-Amz-Date=version";

    expect(
      resolveLocalEditorSourceUrl({
        refreshedMasterVideoUrl:
          "https://storage.example/master/source.mp4?X-Amz-Date=fresh",
        preferVersionSource: true,
        clip: {
          video_url: generatedVersionUrl,
          source_video_url:
            "https://storage.example/master/source.mp4?X-Amz-Date=stale",
        },
        projectManifest: {
          timeline: { source_video_url: generatedVersionUrl },
        },
      }),
    ).toBe(generatedVersionUrl);
  });

  it("keeps a generated source URL out of the editable master preview", () => {
    const generatedSourceUrl =
      "https://storage.example/openshorts-media/job/clips/clip-1/source_clip_1.mp4";
    const masterUrl =
      "https://storage.example/openshorts-media/job/master/source.mp4";

    expect(
      resolveLocalEditorSourceUrl({
        clip: {
          source_video_url: generatedSourceUrl,
          video_url: generatedSourceUrl,
        },
        projectManifest: {
          timeline: { source_video_url: masterUrl },
        },
      }),
    ).toBe(masterUrl);
  });

  it("previews a saved version from the master source", () => {
    const versionSourceUrl =
      "https://storage.example/openshorts-media/job/clips/clip-1/source_clip_7.mp4";
    const masterUrl =
      "https://storage.example/openshorts-media/job/master/source.mp4";

    render(
      <FullScreenEditor
        useLocalEditor
        jobId="job"
        clipIndex={0}
        initialVersion={{ version_id: "v1", status: "done" }}
        initialManifest={{
          ...manifest,
          timeline: {
            ...manifest.timeline,
            source_video_url: versionSourceUrl,
          },
        }}
        clip={{
          output_fps: 30,
          source_video_url: masterUrl,
          video_url: masterUrl,
        }}
      />,
    );

    expect(screen.getByTestId("remotion-player-frame")).toHaveAttribute(
      "data-video-url",
      masterUrl,
    );
  });

  it("exports the master source used by the preview", async () => {
    const generatedClipUrl =
      "https://storage.example/openshorts-media/job/clips/clip-1/source_clip_14.mp4";
    const masterUrl =
      "https://storage.example/openshorts-media/job/master/source.mp4";
    let session = null;
    renderVersionMocks.saveAndRenderVersion.mockResolvedValue({
      status: "done",
      outputUrl: "/videos/job/v2.mp4",
      version: { version_id: "v2", status: "done" },
    });

    render(
      <FullScreenEditor
        useLocalEditor
        jobId="job"
        clipIndex={0}
        clip={{
          output_fps: 30,
          video_url: generatedClipUrl,
          source_video_url: masterUrl,
        }}
        initialManifest={{
          ...manifest,
          timeline: {
            ...manifest.timeline,
            source_video_url: generatedClipUrl,
          },
        }}
        initialVersion={{ version_id: "v1", status: "done" }}
        onSessionReady={(nextSession) => {
          if (nextSession) session = nextSession;
        }}
        onClose={vi.fn()}
      />,
    );

    await waitFor(() => expect(session).toBeTruthy());
    await session.export();

    await waitFor(() =>
      expect(renderVersionMocks.saveAndRenderVersion).toHaveBeenCalledWith(
        expect.objectContaining({
          manifest: expect.objectContaining({
            timeline: expect.objectContaining({
              source_video_url: masterUrl,
            }),
          }),
          props: expect.objectContaining({ videoUrl: masterUrl }),
        }),
      ),
    );
  });

  it("uses the selected preview fit when exporting a saved clip version", async () => {
    localStorage.setItem(
      EDITOR_PREFERENCES_STORAGE_KEY,
      JSON.stringify({ version: 1, videoViewMode: "fill" }),
    );
    renderVersionMocks.saveAndRenderVersion.mockResolvedValue({
      status: "done",
      outputUrl: "/videos/job/v2.mp4",
      version: { version_id: "v2", status: "done" },
    });

    render(
      <FullScreenEditor
        useLocalEditor
        jobId="job"
        clipIndex={0}
        clip={{ output_fps: 30, video_url: manifest.timeline.source_video_url }}
        initialManifest={manifest}
        initialVersion={{ version_id: "v1", status: "done" }}
        onClose={vi.fn()}
      />,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Fit video" }));
    fireEvent.click(screen.getByRole("button", { name: "Export Video" }));

    await waitFor(() =>
      expect(renderVersionMocks.saveAndRenderVersion).toHaveBeenCalledWith(
        expect.objectContaining({
          manifest: expect.objectContaining({
            render_spec: expect.objectContaining({ video_fit: "contain" }),
          }),
          props: expect.objectContaining({ videoFit: "contain" }),
        }),
      ),
    );
  });

  it("creates a portrait child version without changing the master source or current version", async () => {
    const generatedClipUrl =
      "https://storage.example/openshorts-media/job/clips/clip-1/source_clip_14.mp4";
    const masterUrl =
      "https://storage.example/openshorts-media/job/master/source.mp4";
    let session = null;
    renderVersionMocks.saveAndRenderVersion.mockResolvedValue({
      status: "done",
      outputUrl: "/videos/job/v3.mp4",
      version: { version_id: "v3", status: "done" },
    });

    render(
      <FullScreenEditor
        jobId="job"
        clipIndex={0}
        clip={{
          output_fps: 30,
          output_width: 1920,
          output_height: 1080,
          start: 490.78,
          end: 549.34,
          video_url: generatedClipUrl,
          source_video_url: masterUrl,
        }}
        initialManifest={{
          ...manifest,
          timeline: {
            ...manifest.timeline,
            source_video_url: generatedClipUrl,
            trim: { start_sec: 490.78, end_sec: 549.34 },
          },
          render_spec: {
            video_start_seconds: 490.78,
            duration_in_frames: 1757,
            fps: 30,
            width: 1920,
            height: 1080,
            video_fit: "cover",
          },
          layers: {
            ...manifest.layers,
            layout: {
              format: "streamer_stack",
              segments: [
                {
                  id: "standard",
                  startMs: 0,
                  endMs: 5000,
                  format: "standard",
                  transition: "cut",
                },
                {
                  id: "streamer",
                  startMs: 5000,
                  endMs: 10000,
                  format: "streamer_stack",
                  transition: "cut",
                },
              ],
            },
          },
        }}
        initialVersion={{ version_id: "v1", status: "done" }}
        onSessionReady={(nextSession) => {
          if (nextSession) session = nextSession;
        }}
        onClose={vi.fn()}
      />,
    );

    await waitFor(() => expect(session).toBeTruthy());
    await session.convertToNativeShort();
    expect(screen.getByText("9:16")).toBeInTheDocument();
    expect(
      JSON.parse(localStorage.getItem(EDITOR_PREFERENCES_STORAGE_KEY)),
    ).toMatchObject({ aspectRatio: "9:16" });

    await waitFor(() =>
      expect(renderVersionMocks.saveAndRenderVersion).toHaveBeenCalledWith(
        expect.objectContaining({
          versionId: undefined,
          parentVersionId: "v1",
          manifest: expect.objectContaining({
            timeline: expect.objectContaining({
              source_video_url: masterUrl,
              trim: { start_sec: 490.78, end_sec: 549.34 },
            }),
            render_spec: expect.objectContaining({ width: 1080, height: 1920 }),
            layers: expect.objectContaining({
              layout: expect.objectContaining({
                segments: expect.arrayContaining([
                  expect.objectContaining({ format: "standard" }),
                  expect.objectContaining({ format: "streamer_stack" }),
                ]),
              }),
            }),
          }),
          props: expect.objectContaining({
            videoUrl: masterUrl,
            videoStartSeconds: 490.78,
            width: 1080,
            height: 1920,
            layout: expect.objectContaining({
              segments: expect.arrayContaining([
                expect.objectContaining({ format: "standard" }),
                expect.objectContaining({ format: "streamer_stack" }),
              ]),
            }),
          }),
        }),
      ),
    );
  });

  it("keeps the current clip version selected when the portrait render fails", async () => {
    const masterUrl =
      "https://minio.example/openshorts-media/job/master/source.mp4";
    const onVersionChange = vi.fn();
    let session = null;
    renderVersionMocks.saveAndRenderVersion.mockResolvedValue({
      status: "failed",
      versionId: "v2",
      error: "Render failed.",
    });

    render(
      <FullScreenEditor
        jobId="job"
        clipIndex={0}
        clip={{
          output_fps: 30,
          start: 12,
          end: 18,
          video_url: "/videos/job/clips/clip-1.mp4",
          source_video_url: masterUrl,
        }}
        initialManifest={{
          ...manifest,
          timeline: {
            ...manifest.timeline,
            source_video_url: "/videos/job/clips/clip-1.mp4",
            trim: { start_sec: 12, end_sec: 18 },
          },
        }}
        initialVersion={{ version_id: "v1", status: "done" }}
        onSessionReady={(nextSession) => {
          if (nextSession) session = nextSession;
        }}
        onVersionChange={onVersionChange}
        onClose={vi.fn()}
      />,
    );

    await waitFor(() => expect(session).toBeTruthy());
    await expect(session.convertToNativeShort()).rejects.toThrow(
      "Render failed.",
    );

    expect(renderVersionMocks.saveAndRenderVersion).toHaveBeenCalledWith(
      expect.objectContaining({
        versionId: undefined,
        parentVersionId: "v1",
        manifest: expect.objectContaining({
          timeline: expect.objectContaining({
            source_video_url: masterUrl,
            trim: { start_sec: 12, end_sec: 18 },
          }),
        }),
      }),
    );
    expect(onVersionChange).not.toHaveBeenCalled();
  });

  it("fills a missing Standard face tracking cache before export", async () => {
    let session = null;
    const trackingResponse = {
      cache_key: "track-1",
      algorithm_version: "yolo-standard-v1",
      source_fingerprint: "source:1:2",
      source_start_seconds: 0,
      source_end_seconds: 10,
      source_width: 1920,
      source_height: 1080,
      track: {
        scenes: [
          {
            start_sec: 0,
            end_sec: 10,
            strategy: "TRACK",
            keyframes: [
              { time_sec: 0, rect: { x: 0.2, y: 0, width: 0.5, height: 1 } },
            ],
          },
        ],
      },
    };
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => trackingResponse,
    });
    vi.stubGlobal("fetch", fetchMock);
    renderVersionMocks.saveAndRenderVersion.mockResolvedValue({
      status: "done",
      outputUrl: "/videos/job/v4.mp4",
      version: { version_id: "v4", status: "done" },
    });

    render(
      <FullScreenEditor
        useLocalEditor
        jobId="job"
        clipIndex={0}
        clip={{
          output_fps: 30,
          start: 0,
          end: 10,
          source_width: 1920,
          source_height: 1080,
          source_video_url: manifest.timeline.source_video_url,
        }}
        initialManifest={{
          ...manifest,
          layers: {
            ...manifest.layers,
            layout: {
              format: "standard",
              segments: [
                {
                  id: "standard",
                  startMs: 0,
                  endMs: 10000,
                  format: "standard",
                  face_tracking_enabled: true,
                },
              ],
            },
          },
        }}
        initialVersion={{ version_id: "v1", status: "done" }}
        onSessionReady={(nextSession) => {
          if (nextSession) session = nextSession;
        }}
        onClose={vi.fn()}
      />,
    );

    await waitFor(() => expect(session).toBeTruthy());
    await session.export();

    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/face-tracking"),
      expect.objectContaining({ method: "POST" }),
    );
    expect(renderVersionMocks.saveAndRenderVersion).toHaveBeenCalledWith(
      expect.objectContaining({
        manifest: expect.objectContaining({
          layers: expect.objectContaining({
            layout: expect.objectContaining({
              segments: [
                expect.objectContaining({
                  face_tracking_enabled: true,
                  face_tracking_cache: expect.objectContaining({
                    cache_key: "track-1",
                  }),
                }),
              ],
            }),
          }),
        }),
      }),
    );
  });

  it("uses preview media dimensions when clip metadata omits source dimensions", async () => {
    const trackingResponse = {
      cache_key: "track-1",
      algorithm_version: "yolo-standard-v1",
      source_fingerprint: "source:1:2",
      source_start_seconds: 0,
      source_end_seconds: 10,
      source_width: 1920,
      source_height: 1080,
      track: {
        scenes: [
          {
            start_sec: 0,
            end_sec: 10,
            strategy: "TRACK",
            keyframes: [
              { time_sec: 0, rect: { x: 0.2, y: 0, width: 0.5, height: 1 } },
            ],
          },
        ],
      },
    };
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => trackingResponse,
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <FullScreenEditor
        useLocalEditor
        jobId="job"
        clipIndex={0}
        clip={{
          output_fps: 30,
          start: 0,
          end: 10,
          source_video_url: manifest.timeline.source_video_url,
        }}
        initialManifest={{
          ...manifest,
          layers: {
            ...manifest.layers,
            layout: {
              format: "standard",
              segments: [
                {
                  id: "standard",
                  startMs: 0,
                  endMs: 10000,
                  format: "standard",
                },
              ],
            },
          },
        }}
        initialVersion={{ version_id: "v1", status: "done" }}
        onClose={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId("local-editor-layout-segment"));
    const faceTrackingButton = await screen.findByRole("button", {
      name: "Face tracking Off",
    });
    expect(faceTrackingButton).toBeDisabled();

    fireEvent.click(screen.getByTestId("mock-report-source-dimensions"));

    await waitFor(() => expect(faceTrackingButton).not.toBeDisabled());
    fireEvent.click(faceTrackingButton);

    await waitFor(() => {
      const faceTrackingRequest = fetchMock.mock.calls.find(([url]) =>
        String(url).includes("/face-tracking"),
      );
      expect(faceTrackingRequest).toBeTruthy();
      expect(JSON.parse(faceTrackingRequest[1].body)).toMatchObject({
        source_width: 1920,
        source_height: 1080,
      });
    });
  });

  it("prefers a project source URL over the generated clip URL", () => {
    expect(
      resolveLocalEditorSourceUrl({
        clip: {
          video_url:
            "https://storage.example/openshorts-media/job/clips/clip-1/source_clip_14.mp4?X-Amz-Date=stale",
          source_video_url:
            "https://storage.example/openshorts-media/job/master/source.mp4?X-Amz-Date=fresh",
        },
      }),
    ).toBe(
      "https://storage.example/openshorts-media/job/master/source.mp4?X-Amz-Date=fresh",
    );
  });

  it("deletes the selected version and loads the newest remaining version", async () => {
    const fetchMock = vi.fn(async (url, options = {}) => {
      const value = String(url);
      if (value.endsWith("/versions") && !options.method) {
        return {
          ok: true,
          json: async () => ({
            current_version_id: "v2",
            versions: [
              { version_id: "v1", status: "done" },
              { version_id: "v2", status: "done" },
            ],
          }),
        };
      }
      if (value.endsWith("/versions/v2") && options.method === "DELETE") {
        return {
          ok: true,
          json: async () => ({
            current_version_id: "v1",
            deleted_version: { version_id: "v2" },
          }),
        };
      }
      if (value.endsWith("/versions/v2") || value.endsWith("/versions/v1")) {
        const versionId = value.endsWith("/versions/v2") ? "v2" : "v1";
        return {
          ok: true,
          json: async () => ({
            version: { version_id: versionId, status: "done" },
            manifest: {
              ...manifest,
              subtitle_tracks: [{ id: "original", cues: [] }],
            },
          }),
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    });
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal(
      "confirm",
      vi.fn(() => true),
    );

    render(
      <FullScreenEditor
        jobId="job"
        clipIndex={0}
        clip={{ output_fps: 30, video_url: manifest.timeline.source_video_url }}
      />,
    );

    fireEvent.click(
      await screen.findByRole("button", { name: /delete version v2/i }),
    );

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/clip/job/0/versions/v2",
        expect.objectContaining({ method: "DELETE" }),
      ),
    );
    expect(await screen.findByText(/v1/)).toBeInTheDocument();
  });

  it("replaces the editor with every saved field when switching versions", async () => {
    const versionOne = {
      version_id: "version-1",
      status: "done",
      output_url: "/videos/job/v1.mp4",
    };
    const versionTwo = {
      version_id: "version-2",
      status: "done",
      output_url: "/videos/job/v2.mp4",
    };
    const versionOneManifest = {
      timeline: {
        source_video_url: "/videos/job/source.mp4",
        trim: { start_sec: 3, end_sec: 13 },
        transcript: { segments: [{ text: "one" }] },
      },
      render_spec: {
        video_start_seconds: 3,
        duration_in_frames: 300,
        fps: 30,
        width: 1080,
        height: 1920,
        video_fit: "cover",
      },
      subtitle_tracks: [
        {
          id: "en",
          language: "en",
          style: { fontSize: 20 },
          cues: [{ text: "Hello", startMs: 0, endMs: 800 }],
        },
      ],
      active_subtitle_track_id: "en",
      layers: {
        layout: { format: "standard", facecam_size: "medium" },
        hook: {
          text: "Old hook",
          color: "#FF0000",
          fontSize: 48,
          background: "#111111",
          size: "M",
          position: "custom",
          positionX: 700,
          positionY: 420,
        },
        effects: { segments: [{ startSec: 0, endSec: 1 }] },
        audio: { tracks: [{ id: "old-audio" }] },
      },
      publishing_metadata: { hashtags: ["#old"] },
    };
    const versionTwoManifest = {
      timeline: {
        source_video_url: "/videos/job/source.mp4",
        trim: { start_sec: 7, end_sec: 14 },
        transcript: { segments: [{ text: "two" }] },
      },
      render_spec: {
        video_start_seconds: 7,
        duration_in_frames: 168,
        fps: 24,
        width: 720,
        height: 1280,
        video_fit: "contain",
      },
      subtitle_tracks: [
        {
          id: "es",
          language: "es",
          style: { fontSize: 42 },
          cues: [{ text: "Hola", startMs: 100, endMs: 900 }],
        },
      ],
      active_subtitle_track_id: "es",
      layers: {
        layout: { format: "streamer_stack", facecam_size: "large" },
        hook: {
          text: "New hook",
          color: "#00FFAA",
          fontSize: 72,
          background: "#222222",
          size: "L",
        },
        effects: { segments: [{ startSec: 2, endSec: 4, zoom: 1.2 }] },
        audio: { tracks: [{ id: "new-audio" }] },
      },
      publishing_metadata: { hashtags: ["#new"] },
    };
    const fetchMock = vi.fn(async (url) => {
      const value = String(url);
      if (value.endsWith("/versions") && !value.endsWith("/version-1"))
        return {
          ok: true,
          json: async () => ({
            current_version_id: versionOne.version_id,
            versions: [versionOne, versionTwo],
          }),
        };
      if (value.endsWith("/manifest"))
        return { ok: false, status: 404, json: async () => ({}) };
      if (value.endsWith("/version-1"))
        return {
          ok: true,
          json: async () => ({
            version: versionOne,
            manifest: versionOneManifest,
          }),
        };
      if (value.endsWith("/version-2"))
        return {
          ok: true,
          json: async () => ({
            version: versionTwo,
            manifest: versionTwoManifest,
          }),
        };
      return { ok: false, status: 404, json: async () => ({}) };
    });
    vi.stubGlobal("fetch", fetchMock);

    let session;
    render(
      <FullScreenEditor
        useLocalEditor
        jobId="job"
        clipIndex={0}
        clip={{ output_fps: 30, video_url: "/videos/job/source.mp4" }}
        onSessionReady={(nextSession) => {
          session = nextSession;
        }}
        onClose={vi.fn()}
      />,
    );

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Old hook" }),
      ).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Old hook" }));
    fireEvent.change(screen.getByLabelText("Hook text"), {
      target: { value: "Edited old hook" },
    });
    expect(session.getManifest()).toMatchObject({
      layers: {
        hook: {
          text: "Edited old hook",
          position: "custom",
          positionX: 700,
          positionY: 420,
        },
      },
    });
    const hookPanel = document.getElementById("viral-hook-settings-panel");
    fireEvent.click(within(hookPanel).getByRole("button", { name: "Bottom" }));
    expect(session.getManifest().layers.hook).not.toHaveProperty("positionX");
    expect(session.getManifest().layers.hook).not.toHaveProperty("positionY");
    fireEvent.click(
      screen.getAllByRole("button", { name: /vversio.*done/i })[1],
    );

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "New hook" }),
      ).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: "New hook" }));
    expect(screen.getByLabelText("Hook text")).toHaveValue("New hook");
    expect(screen.getByLabelText("Hook text color")).toHaveValue("#00ffaa");
    expect(screen.getByLabelText("Hook font size")).toHaveValue(72);
    expect(screen.getByLabelText("Hook background")).toHaveValue("#222222");
    expect(screen.getByTestId("remotion-player-frame")).toHaveAttribute(
      "data-duration",
      "7",
    );
    expect(screen.getByTestId("remotion-player-frame")).toHaveAttribute(
      "data-video-start-seconds",
      "7",
    );
    expect(screen.getByRole("group", { name: "Hashtags" })).toHaveTextContent(
      "#new",
    );
    expect(session.getManifest()).toMatchObject({
      active_subtitle_track_id: "es",
      layers: {
        layout: { format: "streamer_stack", facecam_size: "large" },
        effects: { segments: [{ startSec: 2, endSec: 4, zoom: 1.2 }] },
        audio: { tracks: [{ id: "new-audio" }] },
      },
    });
  });

  it.skip("renders the editor workspace and advances the preview one frame", () => {
    render(
      <FullScreenEditor
        jobId="job"
        clipIndex={0}
        clip={{
          output_fps: 30,
          output_width: 1080,
          output_height: 1920,
          video_url: manifest.timeline.source_video_url,
        }}
        initialManifest={manifest}
        initialVersion={{ version_id: "v1", status: "done" }}
        onClose={vi.fn()}
      />,
    );
    expect(
      screen.getByRole("heading", { name: /media pool/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("region", { name: /timeline/i }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Subtitle translation")).toBeInTheDocument();
    expect(
      screen.getByText(/starts at the current playhead/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/nothing selected/i)).toBeInTheDocument();
    expect(
      screen.getByText(/select a clip or cue in the timeline/i),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /next frame/i }));
    expect(screen.getByTestId("remotion-player-frame")).toHaveTextContent("1");
  });

  it.skip("starts an unrendered master preview at the clip source offset", () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url) => {
        const value = String(url);
        if (value.endsWith("/versions"))
          return {
            ok: true,
            json: async () => ({ current_version_id: "", versions: [] }),
          };
        return { ok: false, status: 404, json: async () => ({}) };
      }),
    );

    render(
      <FullScreenEditor
        useLocalEditor
        jobId="job"
        clipIndex={12}
        clip={{
          output_fps: 60,
          source_video_url: "https://storage.example/master/source.mp4",
          start: 579.082,
          end: 631.35,
        }}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByTestId("remotion-player-frame")).toHaveAttribute(
      "data-video-url",
      "https://storage.example/master/source.mp4",
    );
    expect(screen.getByTestId("remotion-player-frame")).toHaveAttribute(
      "data-video-start-seconds",
      "579.082",
    );
  });

  it.skip("connects timeline selection to hook and subtitle inspectors", () => {
    render(
      <FullScreenEditor
        jobId="job"
        clipIndex={0}
        clip={{
          output_fps: 30,
          output_width: 1080,
          output_height: 1920,
          video_url: manifest.timeline.source_video_url,
        }}
        initialManifest={manifest}
        initialVersion={{ version_id: "v1", status: "done" }}
        onClose={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Original hook clip" }));
    expect(screen.getByLabelText("Text")).toHaveValue("Original hook");
    fireEvent.click(screen.getByRole("button", { name: "Hola clip" }));
    expect(screen.getByRole("option", { name: "English" })).toBeInTheDocument();
    expect(screen.getByLabelText("Subtitle translation")).toBeInTheDocument();
  });

  it.skip("keeps inspector subtitle text edits in the selected cue", () => {
    render(
      <FullScreenEditor
        jobId="job"
        clipIndex={0}
        clip={{
          output_fps: 30,
          output_width: 1080,
          output_height: 1920,
          video_url: manifest.timeline.source_video_url,
        }}
        initialManifest={manifest}
        initialVersion={{ version_id: "v1", status: "done" }}
        onClose={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Hola clip" }));
    const text = screen.getByLabelText("Text");
    fireEvent.change(text, { target: { value: "Piano corrected" } });
    expect(text).toHaveValue("Piano corrected");
    expect(
      screen.getByRole("button", { name: "Piano corrected clip" }),
    ).toBeInTheDocument();
  });

  it.skip("deletes the selected subtitle cue from the timeline", () => {
    render(
      <FullScreenEditor
        jobId="job"
        clipIndex={0}
        clip={{
          output_fps: 30,
          output_width: 1080,
          output_height: 1920,
          video_url: manifest.timeline.source_video_url,
        }}
        initialManifest={manifest}
        initialVersion={{ version_id: "v1", status: "done" }}
        onClose={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Hola clip" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Delete subtitle cue" }),
    );
    expect(
      screen.queryByRole("button", { name: "Hola clip" }),
    ).not.toBeInTheDocument();
  });

  it.skip("deletes a translated subtitle track while keeping the original", () => {
    const translatedManifest = {
      ...manifest,
      subtitle_tracks: [
        ...manifest.subtitle_tracks,
        {
          id: "en",
          label: "EN",
          language: "en",
          origin: "translation",
          cues: [{ text: "Hello", startMs: 1000, endMs: 2000 }],
        },
      ],
    };
    render(
      <FullScreenEditor
        jobId="job"
        clipIndex={0}
        clip={{
          output_fps: 30,
          output_width: 1080,
          output_height: 1920,
          video_url: manifest.timeline.source_video_url,
        }}
        initialManifest={translatedManifest}
        initialVersion={{ version_id: "v1", status: "done" }}
        onClose={vi.fn()}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Delete EN translation" }),
    );
    expect(
      screen.queryByRole("button", { name: "EN" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("option", { name: "Original" }),
    ).toBeInTheDocument();
  });

  it.skip("adds a new translated subtitle track to the current draft", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            translationId: "translation-1",
            status: "queued",
          }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            translationId: "translation-1",
            status: "done",
            track: {
              id: "en",
              label: "EN",
              language: "en",
              origin: "translation",
              cues: [{ text: "Hello", startMs: 1000, endMs: 2000 }],
            },
          }),
        }),
    );
    render(
      <FullScreenEditor
        jobId="job"
        clipIndex={0}
        clip={{
          output_fps: 30,
          output_width: 1080,
          output_height: 1920,
          video_url: manifest.timeline.source_video_url,
        }}
        initialManifest={manifest}
        initialVersion={{ version_id: "v1", status: "done" }}
        onClose={vi.fn()}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Translate entire track" }),
    );
    await waitFor(() =>
      expect(screen.getByRole("option", { name: "EN" })).toBeInTheDocument(),
    );
  });

  it.skip("adds a subtitle cue at the current playhead and selects it", () => {
    render(
      <FullScreenEditor
        jobId="job"
        clipIndex={0}
        clip={{
          output_fps: 30,
          output_width: 1080,
          output_height: 1920,
          video_url: manifest.timeline.source_video_url,
        }}
        initialManifest={manifest}
        initialVersion={{ version_id: "v1", status: "done" }}
        onClose={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /next frame/i }));
    fireEvent.click(screen.getByRole("button", { name: "Add subtitle cue" }));
    const text = screen.getByLabelText("Text");
    expect(text).toHaveValue("");
    fireEvent.change(text, { target: { value: "Manual cue" } });
    expect(
      screen.getByRole("button", { name: "Manual cue clip" }),
    ).toBeInTheDocument();
  });

  it.skip("keeps cue creation available while another editor item is selected", () => {
    render(
      <FullScreenEditor
        jobId="job"
        clipIndex={0}
        clip={{
          output_fps: 30,
          output_width: 1080,
          output_height: 1920,
          video_url: manifest.timeline.source_video_url,
        }}
        initialManifest={manifest}
        initialVersion={{ version_id: "v1", status: "done" }}
        onClose={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Original hook clip" }));
    expect(
      screen.getByRole("button", { name: "Add subtitle cue" }),
    ).toBeInTheDocument();
  });

  it("renders the complete action toolbar when opened from a result card", () => {
    const editorActions = Object.fromEntries(
      [
        "onAutoEdit",
        "onConvertNativeShort",
        "onSubtitles",
        "onViralHook",
        "onDubVoice",
        "onPost",
        "onDownload",
      ].map((name) => [name, vi.fn()]),
    );
    render(
      <FullScreenEditor
        jobId="job"
        clipIndex={0}
        clip={{ output_fps: 30, video_url: manifest.timeline.source_video_url }}
        initialManifest={manifest}
        initialVersion={{ version_id: "v1", status: "done" }}
        editorActions={editorActions}
        onClose={vi.fn()}
      />,
    );
    const actionsRegion = screen.getByRole("region", {
      name: "Editor actions",
    });
    expect(actionsRegion).toBeInTheDocument();
    expect(actionsRegion.closest("aside")).toHaveAttribute(
      "aria-label",
      "Inspector",
    );
    expect(
      screen.getByRole("button", { name: "Auto Edit" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Download" }),
    ).toBeInTheDocument();
  });

  it("uses the local editor workspace while retaining project actions and version history", async () => {
    let session = null;
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      writable: true,
      value: vi.fn(() => "blob:project-video"),
    });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        blob: async () => new Blob(["video"], { type: "video/mp4" }),
      }),
    );
    render(
      <FullScreenEditor
        useLocalEditor
        jobId="job"
        clipIndex={0}
        clip={{ output_fps: 30, video_url: manifest.timeline.source_video_url }}
        initialManifest={manifest}
        initialVersion={{ version_id: "v1", status: "done" }}
        editorActions={Object.fromEntries(
          [
            "onAutoEdit",
            "onConvertNativeShort",
            "onSubtitles",
            "onViralHook",
            "onDubVoice",
            "onPost",
            "onDownload",
          ].map((name) => [name, vi.fn()]),
        )}
        onSessionReady={(nextSession) => {
          if (nextSession) session = nextSession;
        }}
        onClose={vi.fn()}
      />,
    );
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /toggle subtitles settings/i }),
      ).toBeInTheDocument(),
    );
    const actionsRegion = screen.getByRole("region", {
      name: "Editor actions",
    });
    expect(actionsRegion).toBeInTheDocument();
    expect(actionsRegion.closest("aside")).toHaveAttribute(
      "aria-label",
      "Inspector",
    );
    expect(screen.getByText(/version history/i)).toBeInTheDocument();
    expect(screen.getByTestId("remotion-player-frame")).toHaveAttribute(
      "data-layout-format",
      "standard",
    );
    expect(
      screen.getByRole("button", { name: /save as new version/i }),
    ).toBeInTheDocument();
    expect(session).toBeTruthy();
  });

  it("loads legacy project subtitles into the local editor timeline", async () => {
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      writable: true,
      value: vi.fn(() => "blob:legacy-project-video"),
    });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        blob: async () => new Blob(["video"], { type: "video/mp4" }),
      }),
    );
    const legacyManifest = {
      timeline: {
        source_video_url: "https://example.test/video.mp4",
        trim: { start_sec: 0, end_sec: 4 },
      },
      layers: {
        subtitles: { cues: [{ text: "Hola", startMs: 500, endMs: 1500 }] },
      },
    };

    render(
      <FullScreenEditor
        useLocalEditor
        jobId="job"
        clipIndex={0}
        clip={{
          output_fps: 30,
          video_url: legacyManifest.timeline.source_video_url,
        }}
        initialManifest={legacyManifest}
        initialVersion={{ version_id: "v1", status: "done" }}
        onClose={vi.fn()}
      />,
    );

    await waitFor(() =>
      expect(
        screen.getByTestId("local-editor-subtitles-track"),
      ).toHaveTextContent("Hola"),
    );
  });

  it("streams the master source instead of the generated clip", async () => {
    const fetchMock = vi.fn(async (url) => {
      if (String(url).includes("/api/projects/clips/job?refresh=true")) {
        return {
          ok: true,
          json: async () => ({
            clips: [{ source_video_url: "/videos/job/source.mp4" }],
          }),
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    });
    vi.stubGlobal("fetch", fetchMock);
    const localManifest = {
      timeline: {
        source_video_url: "",
        trim: { start_sec: 34.2, end_sec: 60.64 },
      },
      layers: {},
      subtitle_tracks: [],
    };

    render(
      <FullScreenEditor
        useLocalEditor
        jobId="job"
        clipIndex={0}
        clip={{
          output_fps: 30,
          video_url: "/videos/job/source_clip_1.mp4",
          source_video_url: "/videos/job/source.mp4",
        }}
        initialManifest={localManifest}
        initialVersion={{ version_id: "v1", status: "done" }}
        onClose={vi.fn()}
      />,
    );

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /toggle subtitles settings/i }),
      ).toBeInTheDocument(),
    );
    fireEvent.click(
      screen.getByRole("button", { name: /toggle subtitles settings/i }),
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByTestId("remotion-player-frame")).toHaveAttribute(
      "data-video-url",
      "/videos/job/source.mp4",
    );
    expect(screen.getByTestId("remotion-player-frame")).toHaveAttribute(
      "data-video-start-seconds",
      "34.2",
    );
    expect(
      screen.getByRole("button", { name: /generate subtitles/i }),
    ).not.toBeDisabled();
    expect(screen.getAllByText(/00:00:00:00/)).toHaveLength(1);
  });

  it("refreshes the direct object storage master URL for the project preview", async () => {
    const fetchMock = vi.fn(async (url) => {
      if (String(url).includes("/api/media-url?url=")) {
        return {
          ok: true,
          json: async () => ({
            url: "https://storage.example/master/source.mp4?X-Amz-Date=fresh",
            expiresAt: "2026-08-23T06:00:00.000Z",
          }),
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <FullScreenEditor
        useLocalEditor
        jobId="job"
        clipIndex={0}
        clip={{
          output_fps: 30,
          video_url:
            "https://storage.example/master/source.mp4?X-Amz-Date=stale",
          source_video_url:
            "https://storage.example/master/source.mp4?X-Amz-Date=stale",
        }}
        initialManifest={{
          timeline: {
            source_video_url:
              "https://storage.example/master/source.mp4?X-Amz-Date=stale",
            trim: { start_sec: 0, end_sec: 10 },
          },
          layers: {},
          subtitle_tracks: [],
        }}
        initialVersion={{ version_id: "v1", status: "done" }}
        onClose={vi.fn()}
      />,
    );

    await waitFor(() =>
      expect(screen.getByTestId("remotion-player-frame")).toHaveAttribute(
        "data-video-url",
        "https://storage.example/master/source.mp4?X-Amz-Date=fresh",
      ),
    );
  });

  it("shows the current source while a presigned URL refresh is pending", async () => {
    const staleUrl =
      "https://storage.example/master/source.mp4?X-Amz-Date=20200101T000000Z&X-Amz-Expires=60";
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise(() => {})),
    );

    render(
      <FullScreenEditor
        useLocalEditor
        jobId="job"
        clipIndex={0}
        clip={{
          output_fps: 30,
          video_url: staleUrl,
          source_video_url: staleUrl,
        }}
        initialManifest={{
          timeline: {
            source_video_url: staleUrl,
            trim: { start_sec: 0, end_sec: 10 },
          },
          layers: {},
          subtitle_tracks: [],
        }}
        initialVersion={{ version_id: "v1", status: "done" }}
        onClose={vi.fn()}
      />,
    );

    await waitFor(() =>
      expect(screen.getByTestId("remotion-player-frame")).toHaveAttribute(
        "data-video-url",
        staleUrl,
      ),
    );
  });

  it("keeps a still-valid direct object storage URL stable for browser caching", async () => {
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000)
      .toISOString()
      .replace(/[-:]/g, "")
      .replace(/\.\d{3}Z$/, "Z");
    const cachedUrl = `https://storage.example/master/source.mp4?X-Amz-Date=${expiresAt}&X-Amz-Expires=7200`;
    const fetchMock = vi.fn(async () => ({
      ok: false,
      status: 404,
      json: async () => ({}),
    }));
    vi.stubGlobal("fetch", fetchMock);

    render(
      <FullScreenEditor
        useLocalEditor
        jobId="job"
        clipIndex={0}
        clip={{
          output_fps: 30,
          video_url: cachedUrl,
          source_video_url: cachedUrl,
        }}
        initialManifest={{
          timeline: {
            source_video_url: cachedUrl,
            trim: { start_sec: 0, end_sec: 10 },
          },
          layers: {},
          subtitle_tracks: [],
        }}
        initialVersion={{ version_id: "v1", status: "done" }}
        onClose={vi.fn()}
      />,
    );

    await waitFor(() =>
      expect(screen.getByTestId("remotion-player-frame")).toHaveAttribute(
        "data-video-url",
        cachedUrl,
      ),
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("saves generated hashtags as soon as they are generated", async () => {
    renderVersionMocks.saveDraftVersion.mockResolvedValue({
      status: "saved",
      versionId: "v2",
      version: { version_id: "v2", status: "pending" },
      manifest,
    });
    const fetchMock = vi.fn((url) =>
      String(url).includes("/api/local-editor/hashtags")
        ? Promise.resolve({
            ok: true,
            json: async () => ({ hashtags: ["#editedclip"] }),
          })
        : Promise.resolve({
            ok: true,
            blob: async () => new Blob(["video"], { type: "video/mp4" }),
          }),
    );
    vi.stubGlobal("fetch", fetchMock);
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      writable: true,
      value: vi.fn(() => "blob:project-video"),
    });

    render(
      <FullScreenEditor
        useLocalEditor
        jobId="job"
        clipIndex={0}
        clip={{
          output_fps: 30,
          video_url: manifest.timeline.source_video_url,
          video_title_for_youtube_short: "Título",
          video_description_for_tiktok: "Caption",
        }}
        initialManifest={manifest}
        initialVersion={{ version_id: "v1", status: "done" }}
        onClose={vi.fn()}
      />,
    );

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /generate hashtags/i }),
      ).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: /generate hashtags/i }));
    await waitFor(() =>
      expect(screen.getByRole("group", { name: "Hashtags" })).toHaveTextContent(
        "#editedclip",
      ),
    );
    await waitFor(() =>
      expect(renderVersionMocks.saveDraftVersion).toHaveBeenCalledWith(
        expect.objectContaining({
          manifest: expect.objectContaining({
            publishing_metadata: { hashtags: ["#editedclip"] },
            subtitle_tracks: [
              expect.objectContaining({
                cues: [expect.objectContaining({ text: "Hola" })],
              }),
            ],
            layers: expect.objectContaining({
              layout: expect.objectContaining({
                format: "standard",
                facecam_size: "medium",
                segments: expect.any(Array),
              }),
            }),
          }),
        }),
      ),
    );
    expect(renderVersionMocks.saveAndRenderVersion).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/projects/job/clips/0/metadata",
        expect.objectContaining({
          method: "PATCH",
          body: JSON.stringify({ hashtags: ["#editedclip"] }),
        }),
      ),
    );
  });

  it("persists regenerated clip information to the project", async () => {
    const onClipInfoChange = vi.fn();
    const nextInfo = {
      video_title_for_youtube_short:
        "Rubius compra el upgrade final del arma en Meltopia",
      video_description_for_tiktok: "Caption nuevo para TikTok",
      video_description_for_instagram: "Caption nuevo para Instagram",
      viral_hook_text: "ESTO LO CAMBIA TODO",
    };
    const fetchMock = vi.fn((url) => {
      if (String(url).includes("/api/local-editor/clip-info"))
        return Promise.resolve({ ok: true, json: async () => nextInfo });
      if (String(url).includes("/api/projects/job/clips/0/metadata"))
        return Promise.resolve({ ok: true, json: async () => ({}) });
      return Promise.resolve({
        ok: true,
        blob: async () => new Blob(["video"], { type: "video/mp4" }),
      });
    });
    vi.stubGlobal("fetch", fetchMock);
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      writable: true,
      value: vi.fn(() => "blob:project-video"),
    });

    render(
      <FullScreenEditor
        useLocalEditor
        jobId="job"
        clipIndex={0}
        clip={{
          output_fps: 30,
          video_url: manifest.timeline.source_video_url,
          video_title_for_youtube_short: "Título original",
          video_description_for_tiktok: "Caption original",
          video_description_for_instagram: "Instagram original",
          source_context: { what: "Meltopia upgrade" },
          source_metadata: {
            platform: "youtube",
            title: "Rubius juega Meltopia y desbloquea mejoras",
          },
        }}
        initialManifest={manifest}
        initialVersion={{ version_id: "v1", status: "done" }}
        onClipInfoChange={onClipInfoChange}
        onClose={vi.fn()}
      />,
    );

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /regenerate clip information/i }),
      ).toBeInTheDocument(),
    );
    fireEvent.click(
      screen.getByRole("button", { name: /regenerate clip information/i }),
    );

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/projects/job/clips/0/metadata",
        expect.objectContaining({
          method: "PATCH",
          body: JSON.stringify(nextInfo),
        }),
      ),
    );
    expect(onClipInfoChange).toHaveBeenCalledWith(nextInfo);
    fireEvent.click(screen.getByRole("button", { name: "Viral Hook" }));
    await waitFor(() =>
      expect(screen.getByLabelText("Hook text")).toHaveValue(
        nextInfo.viral_hook_text,
      ),
    );
  });

  it("persists generated hashtags after an earlier save finishes", async () => {
    let resolveFirstSave;
    renderVersionMocks.saveDraftVersion.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFirstSave = resolve;
        }),
    );
    vi.stubGlobal(
      "fetch",
      vi.fn((url) =>
        String(url).includes("/api/local-editor/hashtags")
          ? Promise.resolve({
              ok: true,
              json: async () => ({ hashtags: ["#queued"] }),
            })
          : Promise.resolve({
              ok: true,
              blob: async () => new Blob(["video"], { type: "video/mp4" }),
            }),
      ),
    );
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      writable: true,
      value: vi.fn(() => "blob:project-video"),
    });

    render(
      <FullScreenEditor
        useLocalEditor
        jobId="job"
        clipIndex={0}
        clip={{
          output_fps: 30,
          video_url: manifest.timeline.source_video_url,
          video_title_for_youtube_short: "Título",
          video_description_for_tiktok: "Caption",
        }}
        initialManifest={manifest}
        initialVersion={{ version_id: "v1", status: "done" }}
        onClose={vi.fn()}
      />,
    );

    fireEvent.click(
      await screen.findByRole("button", { name: /save as new version/i }),
    );
    await waitFor(() =>
      expect(renderVersionMocks.saveDraftVersion).toHaveBeenCalledTimes(1),
    );

    fireEvent.click(screen.getByRole("button", { name: /generate hashtags/i }));
    await waitFor(() =>
      expect(screen.getByRole("group", { name: "Hashtags" })).toHaveTextContent(
        "#queued",
      ),
    );

    resolveFirstSave({
      status: "saved",
      versionId: "v2",
      version: { version_id: "v2", status: "pending" },
      manifest,
    });

    await waitFor(() =>
      expect(renderVersionMocks.saveDraftVersion).toHaveBeenCalledTimes(2),
    );
    expect(
      renderVersionMocks.saveDraftVersion.mock.calls[1][0].manifest,
    ).toEqual(
      expect.objectContaining({
        publishing_metadata: { hashtags: ["#queued"] },
      }),
    );
  });

  it("shows and clears the local editor render-ready badge", async () => {
    renderVersionMocks.saveAndRenderVersion.mockResolvedValue({
      status: "done",
      outputUrl: "/videos/job/generated.mp4",
      version: { version_id: "v2", status: "done" },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve({
          ok: true,
          blob: async () => new Blob(["video"], { type: "video/mp4" }),
        }),
      ),
    );
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      writable: true,
      value: vi.fn(() => "blob:project-video"),
    });

    render(
      <FullScreenEditor
        useLocalEditor
        jobId="job"
        clipIndex={0}
        clip={{ output_fps: 30, video_url: manifest.timeline.source_video_url }}
        initialManifest={manifest}
        initialVersion={{ version_id: "v1", status: "done" }}
        onClose={vi.fn()}
      />,
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Export Video" }),
    );

    await waitFor(() =>
      expect(
        screen.getByTestId("version-render-ready-badge"),
      ).toBeInTheDocument(),
    );
    expect(
      screen.getByRole("button", { name: /v2 done current/i }),
    ).toBeInTheDocument();
    const historyToggle = screen.getByRole("button", {
      name: /version history/i,
    });
    fireEvent.click(historyToggle);
    fireEvent.click(historyToggle);
    expect(
      screen.queryByTestId("version-render-ready-badge"),
    ).not.toBeInTheDocument();
  });

  it("preserves local subtitle timeline edits when saving and exporting versions", async () => {
    let session = null;
    renderVersionMocks.saveDraftVersion.mockResolvedValue({
      status: "saved",
      versionId: "v2",
      version: { version_id: "v2", status: "pending" },
      manifest,
    });
    renderVersionMocks.saveAndRenderVersion.mockResolvedValue({
      status: "done",
      outputUrl: "/videos/job/v3.mp4",
      version: { version_id: "v3", status: "done" },
    });

    render(
      <FullScreenEditor
        useLocalEditor
        jobId="job"
        clipIndex={0}
        clip={{ output_fps: 30, video_url: manifest.timeline.source_video_url }}
        initialManifest={manifest}
        initialVersion={{ version_id: "v1", status: "done" }}
        onSessionReady={(nextSession) => {
          if (nextSession) session = nextSession;
        }}
        onClose={vi.fn()}
      />,
    );

    fireEvent.doubleClick(await screen.findByRole("button", { name: "Hola" }));
    fireEvent.change(
      await screen.findByRole("spinbutton", { name: "Subtitle start" }),
      { target: { value: "1500" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Save cue" }));
    await waitFor(() => expect(session).toBeTruthy());
    await session.save();

    await waitFor(() =>
      expect(renderVersionMocks.saveDraftVersion).toHaveBeenCalledWith(
        expect.objectContaining({
          parentVersionId: "v1",
          manifest: expect.objectContaining({
            subtitle_tracks: [
              expect.objectContaining({
                cues: [expect.objectContaining({ startMs: 1500 })],
              }),
            ],
          }),
        }),
      ),
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Export Video" }),
    );
    await waitFor(() =>
      expect(renderVersionMocks.saveAndRenderVersion).toHaveBeenCalledWith(
        expect.objectContaining({
          versionId: "v2",
          manifest: expect.objectContaining({
            subtitle_tracks: [
              expect.objectContaining({
                cues: [expect.objectContaining({ startMs: 1500 })],
              }),
            ],
          }),
        }),
      ),
    );
  });

  it("saves and renders a subtitle quick-pick style in the version manifest", async () => {
    const selectedTemplate = SUBTITLE_STYLE_TEMPLATES[0];
    const selectedTemplateStyle = {
      ...selectedTemplate.style,
      displayMode: "phrase",
    };
    let session = null;
    renderVersionMocks.saveDraftVersion.mockResolvedValue({
      status: "saved",
      versionId: "v2",
      version: { version_id: "v2", status: "pending" },
      manifest,
    });
    renderVersionMocks.saveAndRenderVersion.mockResolvedValue({
      status: "done",
      outputUrl: "/videos/job/v3.mp4",
      version: { version_id: "v3", status: "done" },
    });

    render(
      <FullScreenEditor
        useLocalEditor
        jobId="job"
        clipIndex={0}
        clip={{ output_fps: 30, video_url: manifest.timeline.source_video_url }}
        initialManifest={manifest}
        initialVersion={{ version_id: "v1", status: "done" }}
        onSessionReady={(nextSession) => {
          if (nextSession) session = nextSession;
        }}
        onClose={vi.fn()}
      />,
    );

    fireEvent.click(
      await screen.findByRole("button", {
        name: /toggle subtitles settings/i,
      }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: selectedTemplate.ariaLabel }),
    );
    await waitFor(() => expect(session).toBeTruthy());
    await session.save();

    await waitFor(() =>
      expect(renderVersionMocks.saveDraftVersion).toHaveBeenCalledWith(
        expect.objectContaining({
          manifest: expect.objectContaining({
            subtitle_tracks: [
              expect.objectContaining({ style: selectedTemplateStyle }),
            ],
            layers: expect.objectContaining({
              subtitles: expect.objectContaining({
                style: selectedTemplateStyle,
              }),
            }),
          }),
        }),
      ),
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Export Video" }),
    );
    await waitFor(() =>
      expect(renderVersionMocks.saveAndRenderVersion).toHaveBeenCalledWith(
        expect.objectContaining({
          manifest: expect.objectContaining({
            subtitle_tracks: [
              expect.objectContaining({ style: selectedTemplateStyle }),
            ],
          }),
          props: expect.objectContaining({
            subtitles: expect.objectContaining({
              style: selectedTemplateStyle,
            }),
          }),
        }),
      ),
    );
  });

  it("uses the latest saved draft from a stale export callback", async () => {
    let initialSession = null;
    renderVersionMocks.saveDraftVersion.mockResolvedValue({
      status: "saved",
      versionId: "v2",
      version: { version_id: "v2", status: "pending" },
      manifest,
    });
    renderVersionMocks.saveAndRenderVersion.mockResolvedValue({
      status: "done",
      outputUrl: "/videos/job/v3.mp4",
      version: { version_id: "v3", status: "done" },
    });

    render(
      <FullScreenEditor
        useLocalEditor
        jobId="job"
        clipIndex={0}
        clip={{ output_fps: 30, video_url: manifest.timeline.source_video_url }}
        initialManifest={manifest}
        initialVersion={{ version_id: "v1", status: "done" }}
        onSessionReady={(session) => {
          if (session && !initialSession) initialSession = session;
        }}
        onClose={vi.fn()}
      />,
    );

    await waitFor(() => expect(initialSession).toBeTruthy());
    fireEvent.doubleClick(await screen.findByRole("button", { name: "Hola" }));
    fireEvent.change(
      await screen.findByRole("spinbutton", { name: "Subtitle start" }),
      { target: { value: "1500" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Save cue" }));
    await initialSession.save();
    await waitFor(() =>
      expect(renderVersionMocks.saveDraftVersion).toHaveBeenCalled(),
    );

    await initialSession.export();
    expect(renderVersionMocks.saveAndRenderVersion).toHaveBeenCalledWith(
      expect.objectContaining({
        versionId: "v2",
        manifest: expect.objectContaining({
          subtitle_tracks: [
            expect.objectContaining({
              cues: [expect.objectContaining({ startMs: 1500 })],
            }),
          ],
        }),
      }),
    );
  });

  it("restores saved hashtags from the version manifest", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        blob: async () => new Blob(["video"], { type: "video/mp4" }),
      }),
    );
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      writable: true,
      value: vi.fn(() => "blob:saved-hashtags"),
    });

    render(
      <FullScreenEditor
        useLocalEditor
        jobId="job"
        clipIndex={0}
        clip={{
          output_fps: 30,
          video_url: manifest.timeline.source_video_url,
          video_title_for_youtube_short: "Título",
          video_description_for_tiktok: "Caption",
        }}
        initialManifest={{
          ...manifest,
          publishing_metadata: { hashtags: ["#savedtag"] },
        }}
        initialVersion={{ version_id: "v1", status: "done" }}
        onClose={vi.fn()}
      />,
    );

    await waitFor(() =>
      expect(screen.getByRole("group", { name: "Hashtags" })).toHaveTextContent(
        "#savedtag",
      ),
    );
    expect(screen.queryByText("#shorts")).not.toBeInTheDocument();
  });

  it("exposes a draft session that accumulates effects and optional subtitle tracks", async () => {
    let session;
    render(
      <FullScreenEditor
        jobId="job"
        clipIndex={0}
        clip={{ output_fps: 30, video_url: manifest.timeline.source_video_url }}
        initialManifest={{
          ...manifest,
          subtitle_tracks: [],
          layers: {
            hook: manifest.layers.hook,
            effects: null,
            subtitles: null,
          },
        }}
        initialVersion={{
          version_id: "v1",
          status: "done",
          output_url: "/videos/job/v1.mp4",
        }}
        onSessionReady={(api) => {
          session = api;
        }}
        onClose={vi.fn()}
      />,
    );
    await waitFor(() => expect(session).toBeTruthy());
    session.applyLayer("effects", {
      segments: [{ startSec: 0, endSec: 2, zoom: 1.1 }],
    });
    session.applyLayer("subtitles", {
      captions: [{ text: "Hello", startMs: 500, endMs: 1200 }],
      style: { animation: "pop" },
    });
    expect(session.getManifest()).toMatchObject({
      layers: {
        hook: { text: "Original hook" },
        effects: { segments: [{ startSec: 0, endSec: 2, zoom: 1.1 }] },
        subtitles: { style: { animation: "pop" } },
      },
      subtitle_tracks: [
        {
          id: "original",
          cues: [{ text: "Hello", startMs: 500, endMs: 1200 }],
        },
      ],
      active_subtitle_track_id: "original",
    });
  });

  it("shows and edits subtitles from the legacy layer shape", () => {
    const legacyManifest = {
      timeline: {
        source_video_url: "https://example.test/video.mp4",
        trim: { start_sec: 0, end_sec: 4 },
      },
      layers: {
        subtitles: { cues: [{ text: "Hola", startMs: 500, endMs: 1500 }] },
      },
    };
    render(
      <FullScreenEditor
        jobId="job"
        clipIndex={0}
        clip={{
          output_fps: 30,
          video_url: legacyManifest.timeline.source_video_url,
        }}
        initialManifest={legacyManifest}
        initialVersion={{ version_id: "v1", status: "done" }}
        onClose={vi.fn()}
      />,
    );
    fireEvent.doubleClick(screen.getByRole("button", { name: "Hola" }));
    const input = screen.getByRole("textbox", { name: "Subtitle text" });
    fireEvent.change(input, { target: { value: "Hello" } });
    expect(input).toHaveValue("Hello");
    expect(legacyManifest.layers.subtitles.cues[0].text).toBe("Hola");
  });

  it("shows subtitle cues from the transcript manifest shape used by generated clips", () => {
    const transcriptManifest = {
      timeline: {
        source_video_url: "https://example.test/video.mp4",
        trim: { start_sec: 0, end_sec: 4 },
        transcript: {
          language: "it",
          segments: [{ start: 0.5, end: 1.5, text: "Ciao" }],
        },
      },
      layers: {},
    };
    render(
      <FullScreenEditor
        jobId="job"
        clipIndex={0}
        clip={{
          output_fps: 30,
          video_url: transcriptManifest.timeline.source_video_url,
        }}
        initialManifest={transcriptManifest}
        initialVersion={{ version_id: "v1", status: "done" }}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: "Ciao" })).toBeInTheDocument();
  });

  it("does not let a truncated subtitle track hide the transcript tail", () => {
    const partialTrackManifest = {
      timeline: {
        source_video_url: "https://example.test/video.mp4",
        trim: { start_sec: 100, end_sec: 110 },
        transcript: {
          language: "es",
          segments: [
            {
              start: 0,
              end: 1,
              text: "Inicio",
              words: [{ start: 0, end: 1, word: "Inicio" }],
            },
            {
              start: 8,
              end: 9,
              text: "Final",
              words: [{ start: 8, end: 9, word: "Final" }],
            },
          ],
        },
      },
      layers: {},
      subtitle_tracks: [
        {
          id: "original",
          label: "Original",
          language: "es",
          cues: [{ text: "Inicio", startMs: 0, endMs: 1000 }],
        },
      ],
    };

    const state = manifestToLocalEditorState(partialTrackManifest, "original");

    expect(state.subtitleCues.map((cue) => cue.text)).toEqual([
      "Inicio",
      "Final",
    ]);
  });

  it("does not merge transcript cues into a persisted subtitle layer", () => {
    const savedManifest = {
      timeline: {
        source_video_url: "https://example.test/video.mp4",
        trim: { start_sec: 100, end_sec: 110 },
        transcript: {
          language: "es",
          segments: [
            {
              start: 0,
              end: 1,
              text: "Inicio",
              words: [{ start: 0, end: 1, word: "Inicio" }],
            },
            {
              start: 8,
              end: 9,
              text: "Final",
              words: [{ start: 8, end: 9, word: "Final" }],
            },
          ],
        },
      },
      layers: {
        subtitles: {
          cues: [{ text: "Inicio", startMs: 0, endMs: 1000 }],
          captions: [{ text: "Inicio", startMs: 0, endMs: 1000 }],
        },
      },
      subtitle_tracks: [
        {
          id: "original",
          label: "Original",
          language: "es",
          cues: [{ text: "Inicio", startMs: 0, endMs: 1000 }],
        },
      ],
    };

    const state = manifestToLocalEditorState(savedManifest, "original");

    expect(state.subtitleCues.map((cue) => cue.text)).toEqual(["Inicio"]);
  });

  it("does not merge transcript cues into an explicitly edited subtitle track", () => {
    const editedManifest = {
      timeline: {
        source_video_url: "https://example.test/video.mp4",
        trim: { start_sec: 100, end_sec: 110 },
        transcript: {
          language: "es",
          segments: [
            {
              start: 0,
              end: 1,
              text: "Inicio",
              words: [{ start: 0, end: 1, word: "Inicio" }],
            },
            {
              start: 8,
              end: 9,
              text: "Final",
              words: [{ start: 8, end: 9, word: "Final" }],
            },
          ],
        },
      },
      layers: {},
      subtitle_tracks_edited: true,
      subtitle_tracks: [
        {
          id: "original",
          label: "Original",
          language: "es",
          cues: [{ text: "Inicio", startMs: 0, endMs: 1000 }],
        },
      ],
    };

    const state = manifestToLocalEditorState(editedManifest, "original");

    expect(state.subtitleCues.map((cue) => cue.text)).toEqual(["Inicio"]);
  });

  it("preloads generated transcript subtitles in the local editor timeline", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        blob: async () => new Blob(["video"], { type: "video/mp4" }),
      }),
    );
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      writable: true,
      value: vi.fn(() => "blob:generated-clip"),
    });
    const transcriptManifest = {
      timeline: {
        source_video_url: "https://example.test/video.mp4",
        trim: { start_sec: 10, end_sec: 14 },
        transcript: {
          language: "it",
          segments: [{ start: 10.5, end: 11.5, text: "Ciao" }],
        },
      },
      layers: {},
      subtitle_tracks: [],
    };
    render(
      <FullScreenEditor
        useLocalEditor
        jobId="job"
        clipIndex={0}
        clip={{
          output_fps: 30,
          video_url: transcriptManifest.timeline.source_video_url,
        }}
        initialManifest={transcriptManifest}
        initialVersion={{ version_id: "v1", status: "done" }}
        onClose={vi.fn()}
      />,
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Ciao" })).toBeInTheDocument(),
    );
  });

  it("hydrates subtitles from the clip transcript endpoint when a legacy version has no subtitle track", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url) => {
        if (String(url).endsWith("/versions")) {
          return {
            ok: true,
            json: async () => ({
              current_version_id: "v3",
              versions: [{ version_id: "v3", status: "done" }],
            }),
          };
        }
        if (String(url).endsWith("/versions/v3")) {
          return {
            ok: true,
            json: async () => ({
              version: { version_id: "v3", status: "done" },
              manifest: {
                timeline: {
                  source_video_url: "/videos/clip.mp4",
                  trim: { start_sec: 10, end_sec: 14 },
                  transcript: {
                    language: "it",
                    segments: [
                      { start: 10.5, end: 11.5, text: "Source transcript" },
                    ],
                  },
                },
                subtitle_tracks: [],
                layers: {},
              },
            }),
          };
        }
        if (String(url).endsWith("/transcript")) {
          return {
            ok: true,
            json: async () => ({
              language: "it",
              durationSec: 4,
              captions: [{ text: "Ciao", startMs: 500, endMs: 1500 }],
            }),
          };
        }
        throw new Error(`Unexpected request: ${url}`);
      }),
    );
    render(
      <FullScreenEditor
        jobId="job"
        clipIndex={1}
        clip={{ output_fps: 30, video_url: "/videos/clip.mp4" }}
        onClose={vi.fn()}
      />,
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Ciao" })).toBeInTheDocument(),
    );
  });

  it("hydrates an empty saved subtitle track before loading the editor", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url) => {
        if (String(url).endsWith("/versions")) {
          return {
            ok: true,
            json: async () => ({
              current_version_id: "v4",
              versions: [{ version_id: "v4", status: "done" }],
            }),
          };
        }
        if (String(url).endsWith("/versions/v4")) {
          return {
            ok: true,
            json: async () => ({
              version: { version_id: "v4", status: "done" },
              manifest: {
                timeline: {
                  source_video_url: "/videos/clip.mp4",
                  trim: { start_sec: 10, end_sec: 14 },
                  transcript: {
                    language: "it",
                    segments: [
                      { start: 10.5, end: 11.5, text: "Source transcript" },
                    ],
                  },
                },
                subtitle_tracks: [{ id: "original", cues: [] }],
                layers: {},
              },
            }),
          };
        }
        if (String(url).endsWith("/transcript")) {
          return {
            ok: true,
            json: async () => ({
              language: "it",
              durationSec: 4,
              captions: [{ text: "Ciao", startMs: 500, endMs: 1500 }],
            }),
          };
        }
        throw new Error(`Unexpected request: ${url}`);
      }),
    );

    render(
      <FullScreenEditor
        jobId="job"
        clipIndex={1}
        clip={{ output_fps: 30, video_url: "/videos/clip.mp4" }}
        onClose={vi.fn()}
      />,
    );

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Ciao" })).toBeInTheDocument(),
    );
  });

  it("applies asynchronously hydrated subtitles when a source preview URL stays unchanged", async () => {
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url) => {
        if (String(url).endsWith("/versions")) {
          return {
            ok: true,
            json: async () => ({ current_version_id: "", versions: [] }),
          };
        }
        if (String(url).endsWith("/manifest")) {
          return {
            ok: false,
            status: 404,
            json: async () => ({ detail: "Clip has no render manifest" }),
          };
        }
        if (String(url).endsWith("/transcript")) {
          return {
            ok: true,
            json: async () => ({
              language: "es",
              durationSec: 4,
              captions: [{ text: "Cargado", startMs: 500, endMs: 1500 }],
            }),
          };
        }
        throw new Error(`Unexpected request: ${url}`);
      }),
    );

    render(
      <FullScreenEditor
        useLocalEditor
        jobId="job"
        clipIndex={0}
        clip={{
          start: 10,
          end: 14,
          output_fps: 30,
          video_url: "/videos/job/master.mp4",
          source_video_url: "/videos/job/master.mp4",
          source_preview: true,
        }}
        onClose={vi.fn()}
      />,
    );

    expect(
      await screen.findByRole("button", { name: "Cargado" }),
    ).toBeInTheDocument();
  });

  it("refreshes stale version subtitles when the clip source range was extended", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url) => {
        if (String(url).endsWith("/versions")) {
          return {
            ok: true,
            json: async () => ({
              current_version_id: "v3",
              versions: [{ version_id: "v3", status: "done" }],
            }),
          };
        }
        if (String(url).endsWith("/versions/v3")) {
          return {
            ok: true,
            json: async () => ({
              version: { version_id: "v3", status: "done" },
              manifest: {
                timeline: {
                  source_video_url: "/videos/clip.mp4",
                  trim: { start_sec: 10, end_sec: 14 },
                },
                subtitle_tracks: [
                  {
                    id: "original",
                    language: "en",
                    label: "Original",
                    origin: "original",
                    cues: [{ text: "Old", startMs: 500, endMs: 1500 }],
                  },
                ],
                layers: {},
              },
            }),
          };
        }
        if (String(url).endsWith("/transcript")) {
          return {
            ok: true,
            json: async () => ({
              language: "en",
              captions: [
                { text: "Old", startMs: 500, endMs: 1500 },
                { text: "Between", startMs: 4500, endMs: 5500 },
              ],
            }),
          };
        }
        throw new Error(`Unexpected request: ${url}`);
      }),
    );

    render(
      <FullScreenEditor
        jobId="job"
        clipIndex={1}
        clip={{
          start: 10,
          end: 16,
          output_fps: 30,
          video_url: "/videos/clip.mp4",
        }}
        onClose={vi.fn()}
      />,
    );

    expect(
      await screen.findByRole("button", { name: "Between" }),
    ).toBeInTheDocument();
    expect(screen.getByTestId("remotion-player-frame")).toHaveAttribute(
      "data-duration",
      "6",
    );
  });

  it("bootstraps the editor from a persisted manifest when no saved version exists", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url) => {
        if (String(url).endsWith("/versions")) {
          return {
            ok: true,
            json: async () => ({ current_version_id: "", versions: [] }),
          };
        }
        if (String(url).endsWith("/manifest")) {
          return {
            ok: true,
            json: async () => ({
              manifest: {
                timeline: {
                  source_video_url: "/videos/clip.mp4",
                  trim: { start_sec: 0, end_sec: 4 },
                },
                subtitle_tracks: [],
                layers: {},
              },
            }),
          };
        }
        if (String(url).endsWith("/transcript")) {
          return {
            ok: true,
            json: async () => ({
              language: "it",
              captions: [{ text: "Ciao", startMs: 500, endMs: 1500 }],
            }),
          };
        }
        throw new Error(`Unexpected request: ${url}`);
      }),
    );
    render(
      <FullScreenEditor
        jobId="job"
        clipIndex={0}
        clip={{ output_fps: 30, video_url: "/videos/clip.mp4" }}
        onClose={vi.fn()}
      />,
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Ciao" })).toBeInTheDocument(),
    );
    expect(
      screen.getByRole("button", { name: "Save as new version" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Download version" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Cancel" }),
    ).not.toBeInTheDocument();
  });

  it("shows the save-as-new-version action in the local editor header", async () => {
    render(
      <FullScreenEditor
        useLocalEditor
        jobId="job"
        clipIndex={0}
        clip={{ output_fps: 30, video_url: manifest.timeline.source_video_url }}
        initialManifest={manifest}
        initialVersion={{ version_id: "v1", status: "done" }}
        onClose={vi.fn()}
      />,
    );

    expect(
      await screen.findByRole("button", { name: "Export Video" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Save as new version" }),
    ).toBeInTheDocument();
  });

  it("keeps the selected version ratio when saving a draft version", async () => {
    localStorage.setItem(
      EDITOR_PREFERENCES_STORAGE_KEY,
      JSON.stringify({ version: 1, aspectRatio: "16:9" }),
    );
    renderVersionMocks.saveDraftVersion.mockResolvedValue({
      status: "saved",
      versionId: "v2",
      version: { version_id: "v2", status: "pending" },
      manifest: {},
    });
    render(
      <FullScreenEditor
        useLocalEditor
        jobId="job"
        clipIndex={0}
        clip={{
          output_width: 1920,
          output_height: 1080,
          output_fps: 30,
          video_url: manifest.timeline.source_video_url,
        }}
        initialManifest={{
          timeline: {
            source_video_url: manifest.timeline.source_video_url,
            trim: { start_sec: 0, end_sec: 10 },
          },
          render_spec: {
            duration_in_frames: 300,
            fps: 30,
            height: 1920,
            video_fit: "cover",
            video_start_seconds: 0,
            width: 1080,
          },
          layers: {},
          subtitle_tracks: [],
        }}
        initialVersion={{ version_id: "v1", status: "done" }}
        onClose={vi.fn()}
      />,
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Save as new version" }),
    );

    await waitFor(() =>
      expect(renderVersionMocks.saveDraftVersion).toHaveBeenCalledWith(
        expect.objectContaining({
          manifest: expect.objectContaining({
            render_spec: expect.objectContaining({ width: 1080, height: 1920 }),
          }),
        }),
      ),
    );
  });

  it("uses the clip viral hook text when the manifest has no saved hook", async () => {
    render(
      <FullScreenEditor
        useLocalEditor
        jobId="job"
        clipIndex={0}
        clip={{
          output_fps: 30,
          video_url: "/videos/clip.mp4",
          viral_hook_text: "The moment everything changed",
        }}
        initialManifest={{
          timeline: {
            source_video_url: "/videos/clip.mp4",
            trim: { start_sec: 0, end_sec: 4 },
          },
          layers: {},
          subtitle_tracks: [],
        }}
        onClose={vi.fn()}
      />,
    );

    fireEvent.click(
      await screen.findByRole("button", {
        name: "The moment everything changed",
      }),
    );
    expect(screen.getByLabelText("Hook text")).toHaveValue(
      "The moment everything changed",
    );
  });

  it("applies remembered defaults when the project clip has no saved settings", async () => {
    localStorage.setItem(
      EDITOR_PREFERENCES_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        subtitleStyle: { fontSize: 42 },
        subtitleLanguage: "fr",
        hookDefaults: {
          position: "center",
          size: "L",
          entranceAnimation: "fade",
          durationMs: 4000,
        },
      }),
    );

    render(
      <FullScreenEditor
        useLocalEditor
        jobId="job"
        clipIndex={0}
        clip={{
          output_fps: 30,
          video_url: "/videos/clip.mp4",
          viral_hook_text: "Remembered hook",
        }}
        initialManifest={{
          timeline: {
            source_video_url: "/videos/clip.mp4",
            trim: { start_sec: 0, end_sec: 4 },
          },
          layers: {},
          subtitle_tracks: [
            {
              id: "original",
              cues: [{ text: "Hola", startMs: 0, endMs: 1000 }],
            },
          ],
        }}
        onClose={vi.fn()}
      />,
    );

    fireEvent.click(
      await screen.findByRole("button", {
        name: /toggle subtitles settings/i,
      }),
    );
    expect(screen.getByLabelText("Subtitle font size")).toHaveValue(42);
    expect(screen.getByLabelText("Subtitle source language")).toHaveValue("fr");

    fireEvent.click(screen.getByRole("button", { name: "Viral Hook" }));
    expect(screen.getByLabelText("Hook text")).toHaveValue("Remembered hook");
    const hookPanel = document.getElementById("viral-hook-settings-panel");
    expect(
      within(hookPanel).getByRole("button", { name: "Center" }),
    ).toHaveClass("border-primary");
    expect(
      within(hookPanel).getByRole("button", { name: "Large" }),
    ).toHaveClass("border-primary");
    expect(within(hookPanel).getByRole("button", { name: "Fade" })).toHaveClass(
      "border-primary",
    );
  });

  it("does not serialize the save button event as version metadata", async () => {
    renderVersionMocks.saveDraftVersion.mockResolvedValue({
      status: "saved",
      versionId: "v2",
      version: { version_id: "v2", status: "pending" },
      manifest,
    });

    render(
      <FullScreenEditor
        useLocalEditor
        jobId="job"
        clipIndex={0}
        clip={{
          output_fps: 30,
          video_url: manifest.timeline.source_video_url,
        }}
        initialManifest={manifest}
        onClose={vi.fn()}
      />,
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Save as new version" }),
    );

    await waitFor(() =>
      expect(renderVersionMocks.saveDraftVersion).toHaveBeenCalledWith(
        expect.objectContaining({
          manifest: expect.objectContaining({
            publishing_metadata: { hashtags: ["#shorts", "#viral"] },
          }),
        }),
      ),
    );
  });

  it("includes applied subtitle reactions when saving a new version", async () => {
    const reactionManifest = {
      ...manifest,
      subtitle_tracks: [
        {
          ...manifest.subtitle_tracks[0],
          cues: [{ id: "cue-0", text: "Hola", startMs: 1000, endMs: 2000 }],
          reactions: [
            {
              id: "reaction-0",
              cueId: "cue-0",
              cueIndex: 0,
              startMs: 1000,
              endMs: 2000,
              emojis: ["🔥"],
            },
          ],
          reactionStyle: {
            position: "right",
            animation: "shake",
            scale: 1.5,
            spacing: 16,
          },
        },
      ],
      active_subtitle_track_id: "original",
    };
    renderVersionMocks.saveDraftVersion.mockResolvedValue({
      status: "saved",
      versionId: "v2",
      version: { version_id: "v2", status: "pending" },
      manifest: reactionManifest,
    });

    render(
      <FullScreenEditor
        useLocalEditor
        jobId="job"
        clipIndex={0}
        clip={{
          output_fps: 30,
          video_url: reactionManifest.timeline.source_video_url,
        }}
        initialManifest={reactionManifest}
        initialVersion={{ version_id: "v1", status: "done" }}
        onClose={vi.fn()}
      />,
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Save as new version" }),
    );

    await waitFor(() =>
      expect(renderVersionMocks.saveDraftVersion).toHaveBeenCalledWith(
        expect.objectContaining({
          manifest: expect.objectContaining({
            subtitle_tracks: [
              expect.objectContaining({
                reactions: [expect.objectContaining({ emojis: ["🔥"] })],
                reactionStyle: {
                  position: "right",
                  animation: "shake",
                  scale: 1.5,
                  spacing: 16,
                },
              }),
            ],
          }),
        }),
      ),
    );
  });

  it("loads changed master subtitles instead of a stale generated version", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url) => {
        const value = String(url);
        if (value.endsWith("/versions")) {
          return {
            ok: true,
            json: async () => ({
              current_version_id: "v1",
              versions: [{ version_id: "v1", status: "done" }],
            }),
          };
        }
        if (value.endsWith("/manifest")) {
          return {
            ok: true,
            json: async () => ({
              master_current: false,
              manifest: {
                ...manifest,
                subtitle_tracks: [
                  {
                    id: "original",
                    language: "es",
                    cues: [
                      { text: "New master text", startMs: 0, endMs: 1000 },
                    ],
                  },
                ],
              },
            }),
          };
        }
        if (value.endsWith("/versions/v1")) {
          return {
            ok: true,
            json: async () => ({
              version: { version_id: "v1", status: "done" },
              manifest: {
                ...manifest,
                subtitle_tracks: [
                  {
                    id: "original",
                    language: "es",
                    cues: [
                      { text: "Old generated text", startMs: 0, endMs: 1000 },
                    ],
                  },
                ],
              },
            }),
          };
        }
        throw new Error(`Unexpected request: ${url}`);
      }),
    );

    render(
      <FullScreenEditor
        useLocalEditor
        jobId="job"
        clipIndex={0}
        clip={{ output_fps: 30, video_url: "/videos/clip.mp4" }}
        onClose={vi.fn()}
      />,
    );

    expect(
      await screen.findByRole("button", { name: "New master text" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Old generated text" }),
    ).not.toBeInTheDocument();
  });

  it("falls back to the clip range when a legacy clip has no manifest", async () => {
    const onClose = vi.fn();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url) => {
        if (String(url).endsWith("/versions")) {
          return {
            ok: true,
            json: async () => ({ current_version_id: "", versions: [] }),
          };
        }
        if (String(url).endsWith("/manifest")) {
          return { ok: false, status: 404, json: async () => ({}) };
        }
        throw new Error(`Unexpected request: ${url}`);
      }),
    );

    render(
      <FullScreenEditor
        jobId="job"
        clipIndex={0}
        clip={{
          output_fps: 30,
          video_url: "/videos/clip.mp4",
          start: 34.2,
          end: 51.8,
        }}
        onClose={onClose}
      />,
    );

    await waitFor(() => {
      const duration = Number(
        screen.getByTestId("remotion-player-frame").dataset.duration,
      );
      expect(duration).toBeCloseTo(17.6, 5);
    });
    expect(screen.getByTestId("remotion-player-frame")).toHaveAttribute(
      "data-video-url",
      "/videos/clip.mp4",
    );

    fireEvent.click(screen.getByRole("button", { name: "Close editor" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
