import "fake-indexeddb/auto";

import {
  act,
  createEvent,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { StrictMode, useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import VersionHistory from "../editor/VersionHistory";
import { usePlaybackClock } from "../../lib/playbackClock";
import LocalEditorTab from "./LocalEditorTab";
import { TranslationModels } from "./useTranslationModel";
import { DEFAULT_SUBTITLE_STYLE } from "./localEditorStyles";
import {
  EDITOR_LAYOUT_STORAGE_KEY,
  EDITOR_PREFERENCES_STORAGE_KEY,
} from "./localEditorPreferences";
import {
  EDITOR_PROJECT_DB_NAME,
  EDITOR_VIDEO_DB_NAME,
  EDITOR_HISTORY_STORAGE_KEY,
  createEmptyEditorHistory,
  createStoredProject,
  listStoredProjects,
} from "./localEditorPersistence";

vi.mock("./AudioWaveform", () => ({
  default: ({ videoUrl }) => (
    <div data-testid="audio-waveform" data-video-url={videoUrl} />
  ),
}));

const remotionPlayerMock = vi.hoisted(() => ({
  play: vi.fn(),
  pause: vi.fn(),
  seekTo: vi.fn(),
  mute: vi.fn(),
  unmute: vi.fn(),
}));
const remotionPreviewLayoutMock = vi.hoisted(() => vi.fn());

vi.mock("../RemotionPreview", () => ({
  default: function MockRemotionPreview({
    videoUrl,
    width,
    height,
    videoFit,
    currentFrame,
    controls = true,
    hook = null,
    subtitles = null,
    layout = null,
    onPlayerReady,
    onMediaTimeChange,
    gameplayCropEditing = false,
    onGameplayCropChange,
    onGameplayCropReset,
    onGameplayCropDone,
  }) {
    const playbackClock = usePlaybackClock();
    const effectiveCurrentFrame = playbackClock?.currentFrame ?? currentFrame;
    remotionPreviewLayoutMock(layout);
    useEffect(() => {
      onPlayerReady?.(remotionPlayerMock);
      return () => onPlayerReady?.(null);
    }, [onPlayerReady]);
    return (
      <div
        data-testid="local-editor-remotion-preview"
        data-video-url={videoUrl}
        data-width={width}
        data-height={height}
        data-video-fit={videoFit}
        data-current-frame={effectiveCurrentFrame ?? "uncontrolled"}
        data-controls={String(controls)}
        data-hook-text={hook?.text || ""}
        data-subtitle-text={
          subtitles?.captions?.map((caption) => caption.text).join("|") || ""
        }
        data-subtitle-timing={
          subtitles?.captions
            ?.map((caption) => `${caption.startMs}:${caption.endMs}`)
            .join("|") || ""
        }
        data-subtitle-display-mode={subtitles?.style?.displayMode || ""}
        data-subtitle-font-family={subtitles?.style?.fontFamily || ""}
        data-subtitle-font-size={subtitles?.style?.fontSize || ""}
        data-subtitle-border-width={subtitles?.style?.borderWidth || ""}
        data-gameplay-crop-editing={String(gameplayCropEditing)}
      >
        <button type="button" onClick={() => onMediaTimeChange?.(2000)}>
          Emit native media time
        </button>
        <button type="button" onClick={() => onMediaTimeChange?.(0)}>
          Emit native media time zero
        </button>
        {gameplayCropEditing && (
          <>
            <button
              type="button"
              onClick={() =>
                onGameplayCropChange?.({
                  focus: { x: 0.8, y: 0.35 },
                  zoom: 1.4,
                })
              }
            >
              Apply gameplay framing
            </button>
            <button type="button" onClick={onGameplayCropReset}>
              Reset gameplay framing
            </button>
            <button type="button" onClick={onGameplayCropDone}>
              Done editing gameplay framing
            </button>
          </>
        )}
      </div>
    );
  },
}));

const makeVideoFile = () =>
  new File(["video"], "demo.mp4", { type: "video/mp4" });

const controlledEditorState = {
  subtitleCues: [],
  subtitleStyle: DEFAULT_SUBTITLE_STYLE,
  subtitleLanguage: "en",
  hook: null,
};

function EchoingEditor() {
  const [state, setState] = useState(controlledEditorState);
  return (
    <LocalEditorTab
      initialEditorState={state}
      initialStateKey="draft-1"
      onStateChange={setState}
    />
  );
}

const deleteDatabase = (name) =>
  new Promise((resolve) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = resolve;
    request.onerror = resolve;
    request.onblocked = resolve;
  });

if (!URL.createObjectURL) {
  Object.defineProperty(URL, "createObjectURL", {
    configurable: true,
    writable: true,
    value: () => "blob:demo",
  });
}
if (!URL.revokeObjectURL) {
  Object.defineProperty(URL, "revokeObjectURL", {
    configurable: true,
    writable: true,
    value: () => {},
  });
}

describe("LocalEditorTab", () => {
  beforeEach(async () => {
    remotionPreviewLayoutMock.mockClear();
    localStorage.clear();
    await deleteDatabase(EDITOR_PROJECT_DB_NAME);
    await deleteDatabase(EDITOR_VIDEO_DB_NAME);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("switches feature panels while keeping the player and timeline mounted", async () => {
    render(
      <LocalEditorTab
        initialVideoUrl="/videos/project.mp4"
        initialPlaybackDurationMs={10000}
      />,
    );

    await waitFor(() =>
      expect(screen.getByTestId("local-editor-player")).toBeInTheDocument(),
    );

    const player = screen.getByTestId("local-editor-player");
    const timeline = screen.getByTestId("local-editor-timeline-scroll");
    expect(screen.getByRole("button", { name: "Details" })).toHaveAttribute(
      "aria-current",
      "page",
    );

    fireEvent.click(screen.getByRole("button", { name: "Subtitles" }));

    expect(screen.getByRole("button", { name: "Subtitles" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByTestId("local-editor-player")).toBe(player);
    expect(screen.getByTestId("local-editor-timeline-scroll")).toBe(timeline);
    expect(
      screen.getByRole("region", { name: "Subtitles" }),
    ).toBeInTheDocument();
  });

  it("keeps the editor header compact like a desktop video editor toolbar", () => {
    render(
      <LocalEditorTab
        initialVideoUrl="/videos/project.mp4"
        initialPlaybackDurationMs={10000}
      />,
    );

    const header = screen.getByTestId("local-editor-header");
    expect(header).toHaveClass("h-11", "px-3", "py-1");
    expect(screen.getByRole("heading", { name: "Local Editor" })).toHaveClass(
      "text-sm",
      "leading-4",
    );
    expect(screen.getByTestId("local-editor-header-actions")).toHaveClass(
      "gap-1",
    );
  });

  it("hides the Projects action when editing a project clip", () => {
    render(
      <LocalEditorTab
        initialVideoUrl="/videos/project.mp4"
        initialProjectId="project-1"
        initialClipIndex={0}
        initialPlaybackDurationMs={10000}
      />,
    );

    expect(
      screen.queryByRole("button", { name: "Projects" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("local-editor-header-workspace"),
    ).not.toBeInTheDocument();
  });

  it("lets the Layout track split and change only the selected section", () => {
    render(
      <LocalEditorTab
        initialVideoUrl="/videos/project.mp4"
        initialPlaybackDurationMs={10000}
        initialEditorState={{
          ...controlledEditorState,
          subtitleCues: [
            { id: "cue-1", text: "Caption", startMs: 1000, endMs: 3000 },
          ],
          layoutSegments: [
            {
              id: "layout-1",
              startMs: 0,
              endMs: 10000,
              format: "standard",
              transition: "cut",
              transitionDurationMs: 250,
            },
          ],
        }}
        initialStateKey="layout-test"
      />,
    );

    const subtitle = screen.getByRole("button", { name: "Caption" });
    fireEvent.click(subtitle);
    const layout = screen.getByTestId("local-editor-layout-segment");
    fireEvent.click(layout);
    expect(subtitle).toHaveAttribute("aria-pressed", "true");

    const layoutControls = screen.getByTestId(
      "local-editor-layout-type-controls",
    );
    expect(
      within(layoutControls).getByRole("option", { name: "Single video" }),
    ).toBeInTheDocument();
    expect(
      within(layoutControls).getByRole("option", {
        name: "Webcam + gameplay",
      }),
    ).toBeInTheDocument();
    fireEvent.change(
      within(layoutControls).getByRole("combobox", {
        name: "Video layout",
      }),
      { target: { value: "streamer_stack" } },
    );
    expect(screen.getByTestId("local-editor-layout-segment")).toHaveAttribute(
      "data-layout-format",
      "streamer_stack",
    );

    const ruler = screen.getByRole("slider", { name: "Timeline seek" });
    vi.spyOn(ruler, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      right: 1000,
      bottom: 30,
      width: 1000,
      height: 30,
    });
    fireEvent.click(ruler, { clientX: 500 });
    fireEvent.click(screen.getByTestId("local-editor-layout-segment"));
    fireEvent.click(
      within(screen.getByTestId("local-editor-timeline-actions")).getByRole(
        "button",
        { name: "Split layout at playhead" },
      ),
    );

    expect(screen.getAllByTestId("local-editor-layout-segment")).toHaveLength(
      2,
    );
  });

  it("keeps layout types and transitions together in the timeline toolbar", () => {
    render(
      <LocalEditorTab
        initialVideoUrl="/videos/project.mp4"
        initialPlaybackDurationMs={10000}
        initialEditorState={{
          ...controlledEditorState,
          subtitleCues: [
            { id: "cue-1", text: "Caption", startMs: 1000, endMs: 3000 },
          ],
          layoutSegments: [
            {
              id: "layout-1",
              startMs: 0,
              endMs: 10000,
              format: "standard",
              transition: "cut",
              transitionDurationMs: 250,
            },
          ],
        }}
        initialStateKey="layout-toolbar-test"
      />,
    );

    const toolbar = screen.getByTestId("local-editor-timeline-actions");
    expect(toolbar).toHaveClass(
      "max-w-full",
      "min-w-0",
      "overflow-x-auto",
      "whitespace-nowrap",
    );
    const layoutTrackLabel = screen.getByTestId(
      "local-editor-layout-track-label",
    );
    expect(layoutTrackLabel).toHaveClass("w-36");
    expect(
      within(toolbar).queryByTestId("local-editor-layout-type-controls"),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("local-editor-layout-segment"));
    const layoutControls = within(toolbar).getByTestId(
      "local-editor-layout-type-controls",
    );
    const transitionControls = within(toolbar).getByTestId(
      "local-editor-transition-controls",
    );
    expect(
      within(transitionControls).getByTestId("local-editor-cut-icon"),
    ).toBeInTheDocument();
    expect(
      within(transitionControls).getByTestId("local-editor-crossfade-icon"),
    ).toBeInTheDocument();

    expect(
      screen.queryByRole("region", { name: "Layout segment settings" }),
    ).not.toBeInTheDocument();
    fireEvent.change(
      within(layoutControls).getByRole("combobox", {
        name: "Video layout",
      }),
      { target: { value: "streamer_stack" } },
    );
    fireEvent.click(
      within(transitionControls).getByRole("button", {
        name: "Crossfade transition",
      }),
    );
    fireEvent.change(
      within(transitionControls).getByRole("spinbutton", {
        name: "Crossfade duration (ms)",
      }),
      { target: { value: "400" } },
    );

    expect(screen.getByTestId("local-editor-layout-segment")).toHaveAttribute(
      "data-layout-format",
      "streamer_stack",
    );
    expect(
      within(transitionControls).getByRole("button", {
        name: "Crossfade transition",
      }),
    ).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(screen.getByRole("button", { name: "Caption" }));
    expect(
      within(toolbar).queryByTestId("local-editor-layout-type-controls"),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("local-editor-layout-segment"));
    fireEvent.click(layoutTrackLabel);
    expect(
      within(toolbar).queryByTestId("local-editor-layout-type-controls"),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("local-editor-layout-segment"));
    fireEvent.click(screen.getByRole("slider", { name: "Timeline seek" }));
    expect(
      within(toolbar).queryByTestId("local-editor-layout-type-controls"),
    ).not.toBeInTheDocument();
    expect(
      within(transitionControls).getByRole("button", {
        name: "Crossfade transition",
      }),
    ).toBeDisabled();
  });

  it("frames only the selected Streamer segment and commits once on Done", async () => {
    const onStateChange = vi.fn();
    render(
      <LocalEditorTab
        initialVideoUrl="/videos/project.mp4"
        initialPlaybackDurationMs={10000}
        remotionPreviewProps={{
          videoUrl: "/videos/project.mp4",
          durationInSeconds: 10,
          fps: 30,
          layout: {
            format: "streamer_stack",
            source_width: 1920,
            source_height: 1080,
            gameplay_region: { x: 0, y: 0, width: 1, height: 1 },
          },
        }}
        initialEditorState={{
          ...controlledEditorState,
          layoutSegments: [
            {
              id: "streamer-1",
              startMs: 0,
              endMs: 5000,
              format: "streamer_stack",
              transition: "cut",
            },
            {
              id: "streamer-2",
              startMs: 5000,
              endMs: 10000,
              format: "streamer_stack",
              transition: "cut",
            },
          ],
        }}
        initialStateKey="gameplay-framing-test"
        onStateChange={onStateChange}
      />,
    );

    fireEvent.click(screen.getAllByTestId("local-editor-layout-segment")[1]);
    fireEvent.click(
      screen.getByRole("button", { name: "Edit gameplay framing" }),
    );
    expect(screen.getByTestId("local-editor-remotion-preview")).toHaveAttribute(
      "data-gameplay-crop-editing",
      "true",
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Apply gameplay framing" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Done editing gameplay framing" }),
    );

    await waitFor(() => {
      const nextState = onStateChange.mock.calls.at(-1)?.[0];
      expect(nextState?.layoutSegments?.[0]).not.toHaveProperty(
        "gameplay_focus",
      );
      expect(nextState?.layoutSegments?.[1]).toEqual(
        expect.objectContaining({
          gameplay_focus: { x: 0.8, y: 0.35 },
          gameplay_zoom: 1.4,
        }),
      );
    });
  });

  it("offers optional face tracking for Standard sections and caches the result", async () => {
    const onStateChange = vi.fn();
    const onFaceTracking = vi.fn(async () => ({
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
              { time_sec: 0, rect: { x: 0.25, y: 0, width: 0.5, height: 1 } },
            ],
          },
        ],
      },
    }));
    render(
      <LocalEditorTab
        initialVideoUrl="/videos/project.mp4"
        initialPlaybackDurationMs={10000}
        remotionPreviewProps={{
          videoUrl: "/videos/project.mp4",
          durationInSeconds: 10,
          fps: 30,
          width: 1080,
          height: 1920,
          layout: {
            format: "standard",
            source_width: 1920,
            source_height: 1080,
          },
        }}
        initialEditorState={{
          ...controlledEditorState,
          layoutSegments: [
            { id: "standard-1", startMs: 0, endMs: 10000, format: "standard" },
          ],
        }}
        initialStateKey="face-tracking-test"
        onStateChange={onStateChange}
        onFaceTracking={onFaceTracking}
      />,
    );

    fireEvent.click(screen.getByTestId("local-editor-layout-segment"));
    expect(
      screen.getByRole("button", { name: "Follow speaker: Off" }),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Follow speaker: Off" }),
    );

    await waitFor(() => {
      expect(onFaceTracking).toHaveBeenCalledTimes(1);
      expect(
        screen.getByRole("button", { name: "Follow speaker: On" }),
      ).toBeInTheDocument();
      expect(onStateChange.mock.calls.at(-1)?.[0]?.layoutSegments?.[0]).toEqual(
        expect.objectContaining({
          face_tracking_enabled: true,
          face_tracking_cache: expect.objectContaining({
            cache_key: "track-1",
          }),
        }),
      );
    });
  });

  it("hides undo and redo actions when editing a project clip", async () => {
    const history = createEmptyEditorHistory();
    localStorage.setItem(
      EDITOR_HISTORY_STORAGE_KEY,
      JSON.stringify({
        ...history,
        past: [history.present],
        future: [history.present],
      }),
    );

    render(
      <LocalEditorTab
        initialVideoUrl="/videos/project.mp4"
        initialProjectId="project-1"
        initialClipIndex={0}
        initialPlaybackDurationMs={10000}
      />,
    );

    await waitFor(() =>
      expect(screen.getByTestId("local-editor-player")).toBeInTheDocument(),
    );
    expect(
      screen.queryByRole("button", { name: "Undo" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Redo" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("local-editor-header-edit"),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId("local-editor-header-output")).not.toHaveClass(
      "border-l",
      "pl-2",
    );
  });

  it("organizes header actions into workspace, edit, output, and utility groups", () => {
    render(
      <LocalEditorTab
        initialVideoUrl="/videos/project.mp4"
        initialPlaybackDurationMs={10000}
        headerActions={
          <button type="button" onClick={() => {}}>
            Save as new version
          </button>
        }
        onClose={() => {}}
      />,
    );

    const actions = screen.getByTestId("local-editor-header-actions");
    expect(
      Array.from(actions.children).map((group) => group.dataset.testid),
    ).toEqual([
      "local-editor-header-workspace",
      "local-editor-header-edit",
      "local-editor-header-output",
      "local-editor-header-utility",
    ]);
    expect(
      within(screen.getByTestId("local-editor-header-output")).getByRole(
        "button",
        { name: "Save as new version" },
      ),
    ).toBeInTheDocument();
  });

  it("keeps speed in video controls and shows cue-only controls in the cue table view", async () => {
    render(
      <LocalEditorTab
        initialVideoUrl="/videos/project.mp4"
        initialPlaybackDurationMs={10000}
        remotionPreviewProps={{
          videoUrl: "/videos/project.mp4",
          durationInSeconds: 10,
          fps: 30,
        }}
        initialEditorState={{
          subtitleCues: [
            { id: "cue-1", text: "Caption", startMs: 0, endMs: 1000 },
          ],
          subtitleStyle: DEFAULT_SUBTITLE_STYLE,
          subtitleLanguage: "en",
          hook: null,
        }}
      />,
    );

    await waitFor(() =>
      expect(screen.getByTestId("local-editor-player")).toBeInTheDocument(),
    );
    const videoControls = screen.getByTestId("local-editor-video-controls");
    expect(
      within(videoControls).getByRole("button", {
        name: "Playback speed",
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByTestId("local-editor-playback-controls"),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "Subtitle table view" }));

    const playbackControls = screen.getByTestId(
      "local-editor-playback-controls",
    );
    expect(
      screen.getByTestId("local-editor-subtitle-toolbar"),
    ).toContainElement(playbackControls);
    expect(
      within(videoControls).getByRole("button", { name: "Playback speed" }),
    ).toBeInTheDocument();
    expect(
      within(playbackControls).queryByRole("button", {
        name: "Playback speed",
      }),
    ).not.toBeInTheDocument();
    expect(
      within(playbackControls).getByLabelText("Loop segment"),
    ).toBeInTheDocument();
    expect(
      within(playbackControls).getByLabelText("Follow audio"),
    ).toBeInTheDocument();
    expect(
      within(playbackControls).getByRole("button", {
        name: "Scroll to current subtitle",
      }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Playback Controls:")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Timeline zoom")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Fit timeline to window" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Reset timeline zoom" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Zoom out" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("slider", { name: "Timeline zoom" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Zoom in" }),
    ).not.toBeInTheDocument();
  });

  it("applies the selected playback speed to native video", async () => {
    render(
      <LocalEditorTab
        initialVideoUrl="/videos/project.mp4"
        initialPlaybackDurationMs={10000}
      />,
    );

    const video = await screen.findByTestId("local-editor-native-video");
    fireEvent.click(screen.getByRole("button", { name: "Playback speed" }));
    fireEvent.click(screen.getByRole("option", { name: "1.50x" }));

    expect(video.playbackRate).toBe(1.5);
  });

  it("passes subtitle quick-pick values to the preview without render scaling", async () => {
    render(
      <LocalEditorTab
        initialVideoUrl="/videos/project.mp4"
        initialPlaybackDurationMs={10000}
        remotionPreviewProps={{
          videoUrl: "/videos/project.mp4",
          durationInSeconds: 10,
          fps: 30,
        }}
        initialEditorState={{
          subtitleCues: [
            { id: "cue-1", text: "Caption", startMs: 0, endMs: 1000 },
          ],
          subtitleStyle: {
            ...DEFAULT_SUBTITLE_STYLE,
            fontFamily: "Impact",
            fontSize: 30,
            borderWidth: 3,
          },
        }}
      />,
    );

    const preview = await screen.findByTestId("local-editor-remotion-preview");
    expect(preview).toHaveAttribute("data-subtitle-font-family", "Impact");
    expect(preview).toHaveAttribute("data-subtitle-font-size", "30");
    expect(preview).toHaveAttribute("data-subtitle-border-width", "3");
  });

  it("offers cue actions only for an interior selected subtitle cue", async () => {
    render(
      <LocalEditorTab
        initialVideoUrl="/videos/project.mp4"
        initialPlaybackDurationMs={10000}
        remotionPreviewProps={{
          videoUrl: "/videos/project.mp4",
          durationInSeconds: 10,
          fps: 30,
        }}
        initialEditorState={{
          subtitleCues: [
            { id: "cue-1", text: "Caption", startMs: 1000, endMs: 5000 },
          ],
        }}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Emit native media time" }),
    );
    await waitFor(() =>
      expect(screen.getAllByText(/00:00:02:00/).length).toBeGreaterThan(0),
    );
    fireEvent.click(screen.getByRole("button", { name: "Caption" }));

    expect(screen.getByRole("button", { name: "Split cue" })).toBeEnabled();
    expect(
      screen.getByRole("button", { name: "Delete left of playhead" }),
    ).toBeEnabled();
    expect(
      screen.getByRole("button", { name: "Delete right of playhead" }),
    ).toBeEnabled();
  });

  it("splits the selected cue, selects the right result, and can undo it", async () => {
    render(
      <LocalEditorTab
        initialVideoUrl="/videos/project.mp4"
        initialPlaybackDurationMs={10000}
        remotionPreviewProps={{
          videoUrl: "/videos/project.mp4",
          durationInSeconds: 10,
          fps: 30,
        }}
        initialEditorState={{
          subtitleCues: [
            { id: "cue-1", text: "Caption", startMs: 1000, endMs: 5000 },
          ],
        }}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Emit native media time" }),
    );
    await waitFor(() =>
      expect(screen.getAllByText(/00:00:02:00/).length).toBeGreaterThan(0),
    );
    fireEvent.click(screen.getByRole("button", { name: "Caption" }));
    const workspace = screen.getByTestId("local-editor-subtitle-workspace");
    fireEvent.click(screen.getByRole("button", { name: "Split cue" }));

    expect(screen.getAllByRole("button", { name: "Caption" })).toHaveLength(2);
    expect(
      screen.getAllByRole("button", { name: "Caption" }).at(-1),
    ).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(screen.getByRole("button", { name: "Timeline undo" }));
    expect(screen.getAllByRole("button", { name: "Caption" })).toHaveLength(1);

    fireEvent.click(screen.getByRole("button", { name: "Caption" }));
    fireEvent.keyDown(workspace, { key: "b", ctrlKey: true });
    expect(screen.getAllByRole("button", { name: "Caption" })).toHaveLength(2);
  });

  it("trims the selected cue with the Q and W shortcuts", async () => {
    render(
      <LocalEditorTab
        initialVideoUrl="/videos/project.mp4"
        initialPlaybackDurationMs={10000}
        remotionPreviewProps={{
          videoUrl: "/videos/project.mp4",
          durationInSeconds: 10,
          fps: 30,
        }}
        initialEditorState={{
          subtitleCues: [
            { id: "cue-1", text: "Caption", startMs: 1000, endMs: 5000 },
          ],
        }}
      />,
    );

    const workspace = screen.getByTestId("local-editor-subtitle-workspace");
    fireEvent.click(
      screen.getByRole("button", { name: "Emit native media time" }),
    );
    await waitFor(() =>
      expect(screen.getAllByText(/00:00:02:00/).length).toBeGreaterThan(0),
    );
    fireEvent.click(screen.getByRole("button", { name: "Caption" }));
    fireEvent.keyDown(workspace, { key: "q" });
    expect(screen.getByRole("button", { name: "Caption" })).toHaveStyle({
      left: "20%",
    });

    fireEvent.click(screen.getByRole("button", { name: "Timeline undo" }));
    fireEvent.keyDown(workspace, { key: "w" });
    expect(screen.getByRole("button", { name: "Caption" })).toHaveStyle({
      width: "10%",
    });
  });

  it("keeps the subtitle workspace visible inside the resizable editor viewport", () => {
    render(
      <LocalEditorTab
        initialVideoUrl="/videos/project.mp4"
        initialPlaybackDurationMs={10000}
      />,
    );

    const workspace = screen.getByTestId("local-editor-workspace");
    expect(workspace).toHaveClass(
      "flex-1",
      "min-h-0",
      "overflow-hidden",
      "gap-2",
      "p-0",
    );
    expect(workspace).toHaveClass(
      "xl:grid-rows-[minmax(0,1fr)_minmax(280px,40vh)]",
    );

    const subtitleWorkspace = screen.getByTestId(
      "local-editor-subtitle-workspace",
    );
    expect(screen.queryByText("Subtitle workspace")).not.toBeInTheDocument();
    expect(screen.getByTestId("local-editor-subtitle-toolbar")).toHaveClass(
      "h-9",
      "border-b",
    );
    expect(
      screen.getByTestId("local-editor-timeline-actions"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Add cue to timeline" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Add marker (M)" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Fit timeline to window" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Reset timeline zoom" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Zoom out" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("slider", { name: "Timeline zoom" })).toHaveValue(
      "1",
    );
    expect(screen.getByRole("button", { name: "Zoom in" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Timeline undo" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Timeline redo" }),
    ).toBeDisabled();
    expect(
      screen.queryByTestId("local-editor-timeline-toolbar"),
    ).not.toBeInTheDocument();
    expect(subtitleWorkspace).toHaveClass(
      "min-h-0",
      "flex",
      "flex-col",
      "overflow-hidden",
    );
    expect(screen.getByTestId("local-editor-timeline-scroll")).toBeVisible();
  });

  it("adds a timeline marker at the current playhead with the toolbar or M", () => {
    render(
      <LocalEditorTab
        initialVideoUrl="/videos/project.mp4"
        initialPlaybackDurationMs={10000}
      />,
    );

    const timeline = screen.getByTestId("local-editor-subtitle-workspace");
    const addMarkerButton = screen.getByRole("button", {
      name: "Add marker (M)",
    });
    expect(addMarkerButton).not.toHaveTextContent("M");
    expect(addMarkerButton).toHaveClass("p-0");
    expect(addMarkerButton).toHaveClass("text-foreground");
    expect(addMarkerButton.querySelector("svg")).toHaveClass("lucide-bookmark");
    fireEvent.click(addMarkerButton);
    expect(screen.getAllByTestId("local-editor-marker")).toHaveLength(1);

    fireEvent.click(screen.getByRole("button", { name: "Remove marker (M)" }));
    expect(screen.queryByTestId("local-editor-marker")).not.toBeInTheDocument();

    fireEvent.keyDown(timeline, { key: "m" });
    expect(screen.getAllByTestId("local-editor-marker")).toHaveLength(1);

    fireEvent.click(screen.getByTestId("local-editor-marker"));
    fireEvent.keyDown(timeline, { key: "Delete" });
    expect(screen.queryByTestId("local-editor-marker")).not.toBeInTheDocument();
  });

  it("toggles the marker button when the playhead is on a marker", () => {
    render(
      <LocalEditorTab
        initialVideoUrl="/videos/project.mp4"
        initialPlaybackDurationMs={10000}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Add marker (M)" }));

    const removeMarkerButton = screen.getByRole("button", {
      name: "Remove marker (M)",
    });
    expect(removeMarkerButton).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(removeMarkerButton);

    expect(screen.queryByTestId("local-editor-marker")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Add marker (M)" }),
    ).toHaveAttribute("aria-pressed", "false");
  });

  it("keeps marker toggling independent when multiple markers exist", () => {
    render(
      <LocalEditorTab
        initialVideoUrl="/videos/project.mp4"
        initialPlaybackDurationMs={10000}
        initialEditorState={{
          markers: [
            { id: "marker-1", timeMs: 0, label: "" },
            { id: "marker-2", timeMs: 5000, label: "" },
          ],
        }}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Remove marker (M)" }));
    expect(screen.getAllByTestId("local-editor-marker")).toHaveLength(1);

    fireEvent.click(screen.getByTestId("local-editor-marker"));
    fireEvent.click(screen.getByRole("button", { name: "Remove marker (M)" }));
    expect(screen.queryByTestId("local-editor-marker")).not.toBeInTheDocument();
  });

  it("does not repeat playhead timing in the inspector sections", () => {
    render(
      <LocalEditorTab
        initialVideoUrl="/videos/project.mp4"
        initialPlaybackDurationMs={10000}
      />,
    );

    expect(screen.queryByText("Playhead")).not.toBeInTheDocument();
  });

  it("selects the Project feature and keeps supplied project actions in the context area", () => {
    render(
      <LocalEditorTab
        initialVideoUrl="/videos/project.mp4"
        sidePanel={<div data-testid="project-side-panel">Project actions</div>}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Project" }));

    expect(screen.getByTestId("project-side-panel")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Project" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(
      screen.getByRole("region", { name: "Project context" }),
    ).toContainElement(screen.getByTestId("project-side-panel"));
  });

  it("renders the Project workspace without a redundant section header", () => {
    render(
      <LocalEditorTab
        initialVideoUrl="/videos/project.mp4"
        sidePanel={<div data-testid="project-side-panel">Project actions</div>}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Project" }));

    expect(
      screen.queryByRole("heading", { name: "Project" }),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId("project-side-panel")).toBeInTheDocument();
  });

  it("keeps version history in its own feature context", () => {
    render(
      <LocalEditorTab
        initialVideoUrl="/videos/project.mp4"
        sidePanel={<div data-testid="project-side-panel">Project actions</div>}
        versionHistoryPanel={
          <div data-testid="version-history-panel">Version history</div>
        }
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Versions" }));

    expect(screen.getByRole("button", { name: "Versions" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(
      screen.getByRole("region", { name: "Version History context" }),
    ).toContainElement(screen.getByTestId("version-history-panel"));
    expect(screen.getByRole("region", { name: "Project context" })).toHaveClass(
      "sr-only",
    );
  });

  it("opens version history expanded whenever the Versions feature is entered", () => {
    render(
      <LocalEditorTab
        initialVideoUrl="/videos/project.mp4"
        versionHistoryPanel={
          <VersionHistory
            versions={[{ version_id: "version-1", status: "done" }]}
            onOpen={vi.fn()}
          />
        }
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Versions" }));

    const historyToggle = screen.getByRole("button", {
      name: /Version History/,
    });
    expect(historyToggle).toHaveAttribute("aria-expanded", "true");

    fireEvent.click(historyToggle);
    expect(historyToggle).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(screen.getByRole("button", { name: "Details" }));
    fireEvent.click(screen.getByRole("button", { name: "Versions" }));

    expect(
      screen.getByRole("button", { name: /Version History/ }),
    ).toHaveAttribute("aria-expanded", "true");
  });

  it("shows a local-only upload state", () => {
    render(<LocalEditorTab />);
    expect(
      screen.getByRole("heading", { name: "Local Editor" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/stays in your browser/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/upload video/i)).toBeInTheDocument();
  });

  it("does not reapply an echoed initial editor state on every render", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    expect(() => render(<EchoingEditor />)).not.toThrow();
    expect(errorSpy.mock.calls.flat().join(" ")).not.toContain(
      "Maximum update depth exceeded",
    );
  });

  it("streams a project clip without downloading it into a browser blob", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    render(
      <LocalEditorTab
        initialVideoUrl="https://media.example.test/project.mp4"
        initialVideoName="project.mp4"
      />,
    );

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /toggle subtitles settings/i }),
      ).toBeInTheDocument(),
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.queryByLabelText(/upload video/i)).not.toBeInTheDocument();
    expect(screen.getByText(/project\.mp4/)).toBeInTheDocument();
    expect(
      screen.getByTestId("local-editor-player").querySelector("video"),
    ).toHaveAttribute("src", "https://media.example.test/project.mp4");
  });

  it("passes the Play button gesture to the Remotion player for audio", async () => {
    remotionPlayerMock.play.mockClear();

    render(
      <LocalEditorTab
        initialVideoUrl="/videos/project.mp4"
        remotionPreviewProps={{
          videoUrl: "/videos/project.mp4",
          durationInSeconds: 10,
          fps: 30,
        }}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /play video/i }));

    await waitFor(() =>
      expect(remotionPlayerMock.play).toHaveBeenCalledWith(
        expect.objectContaining({ type: "click" }),
      ),
    );
  });

  it("uses the native media clock for the editor playhead", async () => {
    render(
      <LocalEditorTab
        initialVideoUrl="/videos/project.mp4"
        remotionPreviewProps={{
          videoUrl: "/videos/project.mp4",
          durationInSeconds: 10,
          fps: 30,
        }}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Emit native media time" }),
    );

    await waitFor(() =>
      expect(screen.getAllByText(/00:00:02:00/).length).toBeGreaterThan(0),
    );
  });

  it("keeps the preview layout identity stable while the playhead updates", async () => {
    render(
      <LocalEditorTab
        initialVideoUrl="/videos/project.mp4"
        remotionPreviewProps={{
          videoUrl: "/videos/project.mp4",
          durationInSeconds: 10,
          fps: 30,
          layout: { format: "standard" },
        }}
      />,
    );

    const initialLayout = remotionPreviewLayoutMock.mock.lastCall?.[0];
    expect(initialLayout).toBeDefined();

    fireEvent.click(
      screen.getByRole("button", { name: "Emit native media time" }),
    );

    await waitFor(() =>
      expect(remotionPreviewLayoutMock.mock.calls.length).toBeGreaterThan(1),
    );

    expect(
      remotionPreviewLayoutMock.mock.calls.every(
        ([layout]) => layout === initialLayout,
      ),
    ).toBe(true);
  });

  it("hides unavailable local-only controls for streamed project clips", async () => {
    render(
      <LocalEditorTab
        initialVideoUrl="https://storage.example/project.mp4"
        initialVideoName="project.mp4"
        initialProjectId="job-1"
        initialClipIndex={0}
      />,
    );

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /toggle subtitles settings/i }),
      ).toBeInTheDocument(),
    );

    expect(
      screen.queryByRole("button", { name: "Save Project" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Undo" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Redo" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Export Video" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Export Subtitles" }),
    ).not.toBeInTheDocument();
  });

  it("uses the rendered export URL when both export and source URLs exist", async () => {
    const sourceUrl = "/videos/job/source.mp4";
    const exportUrl = "/videos/job/rendered.mp4";
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    render(
      <LocalEditorTab
        initialVideoUrl={sourceUrl}
        initialExportVideoUrl={exportUrl}
        initialVideoName="rendered.mp4"
      />,
    );

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /toggle subtitles settings/i }),
      ).toBeInTheDocument(),
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(
      screen
        .getByRole("region", { name: /video preview/i })
        .querySelector("video"),
    ).toHaveAttribute("src", exportUrl);
  });

  it("delegates project video export and opens the completed version URL", async () => {
    const onExport = vi.fn().mockResolvedValue("/videos/job/exported.mp4");
    const openWindow = vi.spyOn(window, "open").mockImplementation(() => null);

    render(
      <LocalEditorTab
        initialVideoUrl="/videos/job/source.mp4"
        initialExportVideoUrl="/videos/job/source.mp4"
        initialPlaybackDurationMs={10000}
        remotionPreviewProps={{
          videoUrl: "/videos/job/source.mp4",
          durationInSeconds: 10,
          width: 1080,
          height: 1920,
        }}
        onExport={onExport}
      />,
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Export Video" }),
    );

    await waitFor(() => expect(onExport).toHaveBeenCalledTimes(1));
    expect(openWindow).toHaveBeenCalledWith(
      "/videos/job/exported.mp4",
      "_blank",
      "noopener,noreferrer",
    );
  });

  it("opens the subtitle cue modal on double click instead of single click", async () => {
    render(
      <LocalEditorTab
        initialVideoUrl="/videos/project.mp4"
        initialPlaybackDurationMs={10000}
        initialEditorState={{
          subtitleCues: [
            { id: "cue-1", text: "Caption", startMs: 1000, endMs: 2000 },
          ],
          subtitleStyle: DEFAULT_SUBTITLE_STYLE,
          subtitleLanguage: "en",
          hook: null,
        }}
      />,
    );

    const cue = await screen.findByRole("button", { name: "Caption" });
    fireEvent.click(cue);
    expect(
      screen.queryByRole("dialog", { name: /subtitle cue/i }),
    ).not.toBeInTheDocument();

    fireEvent.doubleClick(cue);
    expect(
      await screen.findByRole("dialog", { name: /subtitle cue/i }),
    ).toBeInTheDocument();
  });

  it("deletes a subtitle cue from the cue table", () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    render(
      <LocalEditorTab
        initialVideoUrl="/videos/project.mp4"
        initialPlaybackDurationMs={10000}
        initialEditorState={{
          subtitleCues: [
            { id: "cue-1", text: "Caption", startMs: 1000, endMs: 2000 },
          ],
          subtitleStyle: DEFAULT_SUBTITLE_STYLE,
          subtitleLanguage: "en",
          hook: null,
        }}
      />,
    );

    fireEvent.click(screen.getByRole("tab", { name: "Subtitle table view" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Delete subtitle cue cue-1" }),
    );

    expect(confirm).toHaveBeenCalledWith("Remove this subtitle cue?");
    expect(
      screen.queryByRole("row", { name: /Caption/ }),
    ).not.toBeInTheDocument();
  });

  it("deletes a selected viral hook with the timeline delete action", () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(
      <LocalEditorTab
        initialVideoUrl="/videos/project.mp4"
        initialPlaybackDurationMs={10000}
        initialEditorState={{
          subtitleCues: [],
          subtitleStyle: DEFAULT_SUBTITLE_STYLE,
          subtitleLanguage: "en",
          hook: {
            id: "hook",
            text: "Existing hook",
            startMs: 0,
            endMs: 2000,
          },
        }}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Existing hook" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Remove selected cue" }),
    );

    expect(window.confirm).toHaveBeenCalledWith("Remove viral hook?");
    expect(
      screen.queryByRole("button", { name: "Existing hook" }),
    ).not.toBeInTheDocument();
  });

  it("resizes the preview and timeline with the layout divider", () => {
    render(
      <LocalEditorTab
        initialVideoUrl="/videos/project.mp4"
        initialPlaybackDurationMs={10000}
      />,
    );

    const workspace = screen.getByTestId("local-editor-workspace");
    vi.spyOn(workspace, "getBoundingClientRect").mockReturnValue({
      top: 0,
      right: 1280,
      bottom: 800,
      left: 0,
      width: 1280,
      height: 800,
      x: 0,
      y: 0,
      toJSON: () => {},
    });
    const divider = screen.getByRole("separator", {
      name: "Resize preview and timeline",
    });

    fireEvent.keyDown(divider, { key: "ArrowUp" });

    expect(workspace.style.gridTemplateRows).toBe("minmax(0, 1fr) 352px");
    expect(divider).toHaveAttribute("aria-valuenow", "352");
    expect(localStorage.getItem(EDITOR_LAYOUT_STORAGE_KEY)).toBe(
      JSON.stringify({ timelineHeight: 352 }),
    );
  });

  it("resizes the details panel with the vertical layout divider", () => {
    render(
      <LocalEditorTab
        initialVideoUrl="/videos/project.mp4"
        initialPlaybackDurationMs={10000}
      />,
    );

    const workspace = screen.getByTestId("local-editor-workspace");
    const divider = screen.getByRole("separator", {
      name: "Resize details panel",
    });
    expect(screen.getByTestId("local-editor-feature-panel")).toContainElement(
      divider,
    );

    fireEvent.keyDown(divider, { key: "ArrowRight" });

    expect(divider).toHaveAttribute("aria-valuenow", "332");
    expect(
      workspace.style.getPropertyValue("--local-editor-inspector-width"),
    ).toBe("332px");
    expect(localStorage.getItem(EDITOR_LAYOUT_STORAGE_KEY)).toBe(
      JSON.stringify({ inspectorWidth: 332 }),
    );
  });

  it("resizes the details panel while dragging the vertical divider", () => {
    render(
      <LocalEditorTab
        initialVideoUrl="/videos/project.mp4"
        initialPlaybackDurationMs={10000}
      />,
    );

    const workspace = screen.getByTestId("local-editor-workspace");
    vi.spyOn(workspace, "getBoundingClientRect").mockReturnValue({
      top: 0,
      right: 1280,
      bottom: 800,
      left: 0,
      width: 1280,
      height: 800,
      x: 0,
      y: 0,
      toJSON: () => {},
    });
    const divider = screen.getByRole("separator", {
      name: "Resize details panel",
    });
    const pointerDown = createEvent.pointerDown(divider);
    Object.defineProperties(pointerDown, {
      clientX: { value: 500 },
      pointerId: { value: 1 },
    });
    fireEvent(divider, pointerDown);

    const pointerMove = createEvent.pointerMove(divider);
    Object.defineProperties(pointerMove, {
      clientX: { value: 540 },
      pointerId: { value: 1 },
    });
    fireEvent(divider, pointerMove);

    expect(divider).toHaveAttribute("aria-valuenow", "340");
  });

  it("restores the details panel width after refresh", () => {
    localStorage.setItem(
      EDITOR_LAYOUT_STORAGE_KEY,
      JSON.stringify({ inspectorWidth: 420 }),
    );

    render(
      <LocalEditorTab
        initialVideoUrl="/videos/project.mp4"
        initialPlaybackDurationMs={10000}
      />,
    );

    const workspace = screen.getByTestId("local-editor-workspace");
    expect(
      workspace.style.getPropertyValue("--local-editor-inspector-width"),
    ).toBe("420px");
    expect(
      screen.getByRole("separator", { name: "Resize details panel" }),
    ).toHaveAttribute("aria-valuenow", "420");
  });

  it("restores the timeline divider position after refresh", () => {
    localStorage.setItem(
      EDITOR_LAYOUT_STORAGE_KEY,
      JSON.stringify({ timelineHeight: 352 }),
    );

    render(
      <LocalEditorTab
        initialVideoUrl="/videos/project.mp4"
        initialPlaybackDurationMs={10000}
      />,
    );

    expect(screen.getByTestId("local-editor-workspace")).toHaveStyle(
      "grid-template-rows: minmax(0, 1fr) 352px",
    );
    expect(
      screen.getByRole("separator", { name: "Resize preview and timeline" }),
    ).toHaveAttribute("aria-valuenow", "352");
  });

  it("anchors the resize handle to the timeline section", () => {
    render(
      <LocalEditorTab
        initialVideoUrl="/videos/project.mp4"
        initialPlaybackDurationMs={10000}
      />,
    );

    const shell = screen.getByTestId("local-editor-subtitle-workspace-shell");
    const divider = screen.getByRole("separator", {
      name: "Resize preview and timeline",
    });

    expect(shell).toContainElement(divider);
    expect(divider).toHaveClass("top-0");
  });

  it("keeps horizontal overflow out of the inspector scroll area", () => {
    render(
      <LocalEditorTab
        initialVideoUrl="/videos/project.mp4"
        initialPlaybackDurationMs={10000}
      />,
    );

    expect(screen.getByTestId("local-editor-feature-panel-scroll")).toHaveClass(
      "overflow-x-hidden",
      "overflow-y-auto",
    );
  });

  it("accumulates pointer movement from the divider grab point", () => {
    render(
      <LocalEditorTab
        initialVideoUrl="/videos/project.mp4"
        initialPlaybackDurationMs={10000}
      />,
    );

    const workspace = screen.getByTestId("local-editor-workspace");
    vi.spyOn(workspace, "getBoundingClientRect").mockReturnValue({
      top: 0,
      right: 1280,
      bottom: 800,
      left: 0,
      width: 1280,
      height: 800,
      x: 0,
      y: 0,
      toJSON: () => {},
    });
    const divider = screen.getByRole("separator", {
      name: "Resize preview and timeline",
    });
    const pointerDown = createEvent.pointerDown(divider);
    Object.defineProperties(pointerDown, {
      clientY: { value: 480 },
      pointerId: { value: 1 },
    });
    fireEvent(divider, pointerDown);

    const firstMove = createEvent.pointerMove(divider);
    Object.defineProperties(firstMove, {
      clientY: { value: 460 },
      movementY: { value: -20 },
      pointerId: { value: 1 },
    });
    fireEvent(divider, firstMove);
    const secondMove = createEvent.pointerMove(divider);
    Object.defineProperties(secondMove, {
      clientY: { value: 440 },
      movementY: { value: -20 },
      pointerId: { value: 1 },
    });
    fireEvent(divider, secondMove);

    expect(divider).toHaveAttribute("aria-valuenow", "360");
  });

  it("does not offer local upload when a project editor has no remote video", () => {
    render(<LocalEditorTab allowLocalUpload={false} />);

    expect(screen.queryByLabelText(/upload video/i)).not.toBeInTheDocument();
    expect(
      screen.getByText(/project video is unavailable/i),
    ).toBeInTheDocument();
  });

  it("shows generated clip metadata beside the project video", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:project-clip");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        blob: async () => new Blob(["video"], { type: "video/mp4" }),
      }),
    );

    render(
      <LocalEditorTab
        initialVideoUrl="https://media.example.test/project.mp4"
        initialVideoName="project.mp4"
        clipMetadata={{
          start: 12,
          end: 51,
          video_title_for_youtube_short:
            "La foto que según él parece Juan Guarnizo",
          video_description_for_tiktok:
            "Una chica de Internet tiene una foto de cuerpo entero y le pide ayuda.",
        }}
      />,
    );

    await waitFor(() =>
      expect(
        screen.getByRole("heading", {
          name: "La foto que según él parece Juan Guarnizo",
        }),
      ).toBeInTheDocument(),
    );
    expect(screen.getByText("39s")).toBeInTheDocument();
    const player = screen.getByTestId("local-editor-player");
    expect(player).toBeInTheDocument();
    expect(player.parentElement).toHaveClass(
      "xl:col-start-3",
      "xl:row-start-1",
    );
  });

  it("uses current edited subtitle cues when generating hashtags", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ hashtags: ["#editedclip"] }),
    });
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:project-clip");

    render(
      <LocalEditorTab
        initialVideoUrl="https://media.example.test/project.mp4"
        initialEditorState={{
          subtitleCues: [
            { id: "a", text: "Primera frase" },
            { id: "b", text: "Segunda frase" },
          ],
          subtitleStyle: DEFAULT_SUBTITLE_STYLE,
          subtitleLanguage: "es",
          hook: null,
        }}
        initialStateKey="hashtags-test"
        clipMetadata={{
          video_title_for_youtube_short: "Título",
          video_description_for_tiktok: "Caption",
        }}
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
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).subtitle_text).toBe(
      "Primera frase Segunda frase",
    );
  });

  it("reviews and applies full-clip subtitle reactions as one undoable edit", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        reactions: [{ cueIndex: 0, emojis: ["😱"] }],
      }),
    });
    const onStateChange = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    render(
      <LocalEditorTab
        initialVideoUrl="https://media.example.test/project.mp4"
        initialPlaybackDurationMs={2000}
        initialEditorState={{
          subtitleCues: [
            { id: "cue-0", text: "That was close", startMs: 0, endMs: 900 },
          ],
          subtitleReactions: [],
          subtitleReactionStyle: {
            position: "above",
            animation: "pop",
            scale: 1,
          },
        }}
        initialStateKey="reaction-review-test"
        onStateChange={onStateChange}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Subtitles" }));
    fireEvent.click(screen.getByRole("button", { name: /suggest reactions/i }));

    expect(
      await screen.findByRole("dialog", { name: "Review reactions" }),
    ).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/api/local-editor/subtitle-reactions"),
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ "X-AI-Provider": "gemini" }),
      }),
    );
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({
      track_id: "original",
      cues: [{ index: 0, text: "That was close", startMs: 0, endMs: 900 }],
    });

    fireEvent.click(screen.getByRole("button", { name: "Apply reactions" }));
    await waitFor(() =>
      expect(onStateChange.mock.calls.at(-1)?.[0]?.subtitleReactions).toEqual([
        expect.objectContaining({ cueIndex: 0, emojis: ["😱"] }),
      ]),
    );

    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() =>
      expect(onStateChange.mock.calls.at(-1)?.[0]?.subtitleReactions).toEqual(
        [],
      ),
    );
  });

  it("lets applied subtitle reactions be edited without generating them again", async () => {
    const onStateChange = vi.fn();

    render(
      <LocalEditorTab
        initialVideoUrl="https://media.example.test/project.mp4"
        initialPlaybackDurationMs={2000}
        initialEditorState={{
          subtitleCues: [
            { id: "cue-0", text: "That was close", startMs: 0, endMs: 900 },
          ],
          subtitleReactions: [
            {
              id: "reaction-0",
              cueId: "cue-0",
              cueIndex: 0,
              startMs: 0,
              endMs: 900,
              emojis: ["😱"],
            },
          ],
          subtitleReactionStyle: {
            position: "above",
            animation: "pop",
            scale: 1,
          },
        }}
        initialStateKey="applied-reaction-edit-test"
        onStateChange={onStateChange}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Subtitles" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Edit applied reactions" }),
    );

    expect(
      await screen.findByRole("dialog", { name: "Edit applied reactions" }),
    ).toBeInTheDocument();
    fireEvent.change(
      screen.getByLabelText("Emoji reaction for That was close"),
      { target: { value: "🔥 😂" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Apply reactions" }));

    await waitFor(() =>
      expect(onStateChange.mock.calls.at(-1)?.[0]?.subtitleReactions).toEqual([
        expect.objectContaining({ emojis: ["🔥", "😂"] }),
      ]),
    );
  });

  it("uses the live trim range and source metadata when regenerating clip information", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        video_title_for_youtube_short: "Rubius compra el upgrade final",
        video_description_for_tiktok: "Caption nuevo",
        video_description_for_instagram: "Caption de Instagram nuevo",
        viral_hook_text: "ESTO LO CAMBIA TODO",
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <LocalEditorTab
        initialVideoUrl="https://media.example.test/project.mp4"
        initialPlaybackStartMs={120000}
        initialPlaybackDurationMs={38000}
        initialEditorState={{
          subtitleCues: [
            { id: "a", text: "Primera frase" },
            { id: "b", text: "Segunda frase" },
          ],
          subtitleStyle: DEFAULT_SUBTITLE_STYLE,
          subtitleLanguage: "es",
          hook: null,
        }}
        initialStateKey="clip-info-test"
        clipMetadata={{
          video_title_for_youtube_short: "Título original",
          video_description_for_tiktok: "Caption original",
          video_description_for_instagram: "Instagram original",
          source_context: { what: "Meltopia upgrade" },
          source_metadata: {
            platform: "youtube",
            title: "Rubius juega Meltopia y desbloquea mejoras",
            channel: "Rubius",
          },
        }}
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
      expect(
        screen.getByRole("heading", { name: /Rubius compra/ }),
      ).toBeInTheDocument(),
    );
    const request = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(request).toMatchObject({
      subtitle_text: "Primera frase Segunda frase",
      trim_start_seconds: 120,
      trim_end_seconds: 158,
      source_metadata: {
        title: "Rubius juega Meltopia y desbloquea mejoras",
      },
    });
  });

  it("shows timeline controls after selecting a video", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:demo");
    render(<LocalEditorTab />);
    fireEvent.change(screen.getByLabelText(/upload video/i), {
      target: { files: [makeVideoFile()] },
    });
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /toggle subtitles settings/i }),
      ).toBeInTheDocument(),
    );
    fireEvent.click(
      screen.getByRole("button", { name: /toggle subtitles settings/i }),
    );
    fireEvent.click(screen.getByRole("tab", { name: "Timeline view" }));
    expect(
      screen.getByRole("button", { name: /import subtitles/i }),
    ).toBeInTheDocument();
    expect(screen.getAllByText("Viral Hook").length).toBeGreaterThan(0);
    expect(screen.getByTestId("local-editor-audio-track")).toBeInTheDocument();
    expect(screen.getByTestId("audio-waveform")).toHaveAttribute(
      "data-video-url",
      "blob:demo",
    );
  });

  it("allows replacing the subtitle font size one digit at a time", async () => {
    render(
      <LocalEditorTab
        initialVideoUrl="https://media.example.test/project.mp4"
        initialVideoName="project.mp4"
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

    const input = screen.getByLabelText("Subtitle font size");
    fireEvent.change(input, { target: { value: "4" } });
    expect(input).toHaveValue(4);
    fireEvent.change(input, { target: { value: "48" } });
    expect(input).toHaveValue(48);
  });

  it("applies remembered settings to a new editor without copying content", async () => {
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
          fontSize: 60,
        },
      }),
    );
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:demo");

    render(<LocalEditorTab />);
    fireEvent.change(screen.getByLabelText(/upload video/i), {
      target: { files: [makeVideoFile()] },
    });
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /toggle subtitles settings/i }),
      ).toBeInTheDocument(),
    );
    fireEvent.click(
      screen.getByRole("button", { name: /toggle subtitles settings/i }),
    );

    expect(screen.getByLabelText("Subtitle font size")).toHaveValue(42);
    expect(screen.getByLabelText("Subtitle source language")).toHaveValue("fr");
    expect(screen.queryByLabelText("Subtitle text")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Add Viral Hook" }));
    expect(screen.getByLabelText("Hook text")).toHaveValue("Your viral hook");
    expect(screen.getByRole("button", { name: "Center" })).toHaveClass(
      "border-primary",
    );
    expect(screen.getByRole("button", { name: "Large" })).toHaveClass(
      "border-primary",
    );
    expect(screen.getByRole("button", { name: "Fade" })).toHaveClass(
      "border-primary",
    );
  });

  it("saves changed settings without storing subtitle or hook content", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:demo");

    render(<LocalEditorTab />);
    fireEvent.change(screen.getByLabelText(/upload video/i), {
      target: { files: [makeVideoFile()] },
    });
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /toggle subtitles settings/i }),
      ).toBeInTheDocument(),
    );
    fireEvent.click(
      screen.getByRole("button", { name: /toggle subtitles settings/i }),
    );
    fireEvent.change(screen.getByLabelText("Subtitle font size"), {
      target: { value: "44" },
    });
    fireEvent.change(screen.getByLabelText("Subtitle source language"), {
      target: { value: "it" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Add cue to timeline" }),
    );
    fireEvent.change(screen.getByLabelText("Subtitle text"), {
      target: { value: "private subtitle" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add Viral Hook" }));
    fireEvent.change(screen.getByLabelText("Hook text"), {
      target: { value: "private hook text" },
    });
    const hookPanel = document.getElementById("viral-hook-settings-panel");
    fireEvent.click(within(hookPanel).getByRole("button", { name: "Bottom" }));

    const stored = JSON.parse(
      localStorage.getItem(EDITOR_PREFERENCES_STORAGE_KEY),
    );
    expect(stored.subtitleStyle.fontSize).toBe(44);
    expect(stored.subtitleLanguage).toBe("it");
    expect(stored.hookDefaults.position).toBe("bottom");
    expect(stored).not.toHaveProperty("subtitleCues");
    expect(stored.hookDefaults).not.toHaveProperty("text");
    expect(JSON.stringify(stored)).not.toContain("private subtitle");
    expect(JSON.stringify(stored)).not.toContain("private hook text");
  });

  it("keeps existing project settings authoritative over remembered defaults", async () => {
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
        },
      }),
    );
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:demo");
    const initialEditorState = {
      subtitleCues: [
        {
          id: "existing-cue",
          text: "Existing subtitle",
          startMs: 0,
          endMs: 1000,
        },
      ],
      subtitleStyle: { ...DEFAULT_SUBTITLE_STYLE, fontSize: 18 },
      subtitleLanguage: "it",
      hook: {
        id: "hook",
        text: "Existing hook",
        startMs: 0,
        endMs: 2000,
        position: "bottom",
        size: "S",
        entranceAnimation: "none",
        color: "#ffffff",
        fontSize: 30,
        background: "#111111",
        fontFamily: "Arial",
      },
    };

    render(
      <LocalEditorTab
        initialEditorState={initialEditorState}
        initialStateKey="existing-project-1"
      />,
    );
    fireEvent.change(screen.getByLabelText(/upload video/i), {
      target: { files: [makeVideoFile()] },
    });
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /toggle subtitles settings/i }),
      ).toBeInTheDocument(),
    );
    fireEvent.click(
      screen.getByRole("button", { name: /toggle subtitles settings/i }),
    );
    expect(screen.getByLabelText("Subtitle font size")).toHaveValue(18);
    expect(screen.getByLabelText("Subtitle source language")).toHaveValue("it");

    fireEvent.click(screen.getByRole("tab", { name: "Timeline view" }));
    fireEvent.click(screen.getByRole("button", { name: "Existing hook" }));
    fireEvent.click(screen.getByRole("button", { name: "Viral Hook" }));
    expect(screen.getByLabelText("Hook text")).toHaveValue("Existing hook");
    const hookPanel = document.getElementById("viral-hook-settings-panel");
    expect(
      within(hookPanel).getByRole("button", { name: "Bottom" }),
    ).toHaveClass("border-primary");
    expect(
      within(hookPanel).getByRole("button", { name: "Small" }),
    ).toHaveClass("border-primary");
    expect(within(hookPanel).getByRole("button", { name: "None" })).toHaveClass(
      "border-primary",
    );
  });

  it("switches between the subtitle timeline and cue table", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:demo");
    render(
      <LocalEditorTab
        initialVideoUrl="https://media.example.test/project.mp4"
        initialVideoName="project.mp4"
        initialEditorState={{
          subtitleCues: [
            { id: "cue-1", text: "Hello", startMs: 0, endMs: 1000 },
          ],
        }}
      />,
    );
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /add cue to timeline/i }),
      ).toBeInTheDocument(),
    );

    expect(
      screen.getByRole("tab", { name: "Timeline view" }),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Open subtitle table" }),
    );
    const subtitlesHeader = screen.getByRole("button", {
      name: /toggle subtitles settings/i,
    }).parentElement;
    expect(
      within(subtitlesHeader).getByRole("button", {
        name: "Export Subtitles",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getAllByRole("button", { name: "Export Subtitles" }),
    ).toHaveLength(1);
    expect(
      screen.getByRole("columnheader", { name: "Text" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Subtitle table view" }));
    expect(
      screen.getByRole("columnheader", { name: "Start" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("columnheader", { name: "End" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("columnheader", { name: "Text" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Scroll to current subtitle" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("checkbox", { name: "Follow audio" }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "Timeline view" }));
    expect(
      screen.getByTestId("local-editor-timeline-canvas"),
    ).toBeInTheDocument();
  });

  it("exports subtitle times offset to the original video in-point", async () => {
    let exportedBlob;
    vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
      exportedBlob = blob;
      return "blob:subtitles";
    });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    render(
      <LocalEditorTab
        initialVideoUrl="https://media.example.test/project.mp4"
        initialPlaybackStartMs={120000}
        initialEditorState={{
          subtitleCues: [
            { id: "cue-1", text: "Ciao", startMs: 4500, endMs: 6200 },
          ],
        }}
      />,
    );

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /add cue to timeline/i }),
      ).toBeInTheDocument(),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Open subtitle table" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Export Subtitles" }));

    await waitFor(() => expect(exportedBlob).toBeDefined());
    const exportedText = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsText(exportedBlob);
    });
    expect(exportedText).toBe(
      "1\n00:00:00,000 --> 00:02:04,500\n\u200B\n\n2\n00:02:04,500 --> 00:02:06,200\nCiao\n",
    );
  });

  it("does not create word timings by default when a cue is edited", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:demo");
    render(<LocalEditorTab />);
    fireEvent.change(screen.getByLabelText(/upload video/i), {
      target: { files: [makeVideoFile()] },
    });
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /add cue to timeline/i }),
      ).toBeInTheDocument(),
    );
    fireEvent.click(
      screen.getByRole("button", { name: /add cue to timeline/i }),
    );
    fireEvent.change(screen.getByLabelText("Subtitle text"), {
      target: { value: "One two" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save cue" }));
    fireEvent.doubleClick(
      screen.getAllByRole("button", { name: "One two" })[0],
    );

    expect(screen.queryByLabelText("Word 1 text")).not.toBeInTheDocument();
    expect(screen.queryByText("Word timings")).not.toBeInTheDocument();
  });

  it("offers a viewport-sized player and fullscreen control", async () => {
    const requestFullscreen = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(HTMLElement.prototype, "requestFullscreen", {
      configurable: true,
      writable: true,
      value: requestFullscreen,
    });
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:demo");
    render(<LocalEditorTab />);
    fireEvent.change(screen.getByLabelText(/upload video/i), {
      target: { files: [makeVideoFile()] },
    });
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /enter fullscreen/i }),
      ).toBeInTheDocument(),
    );
    expect(screen.getByTestId("local-editor-player")).toHaveClass(
      "h-full",
      "max-h-full",
    );
    fireEvent.click(screen.getByRole("button", { name: /enter fullscreen/i }));
    expect(requestFullscreen).toHaveBeenCalledTimes(1);
  });

  it("renders the preview in a player panel while keeping controls in a dedicated strip", async () => {
    render(
      <LocalEditorTab
        initialVideoUrl="/videos/project.mp4"
        initialPlaybackDurationMs={10000}
      />,
    );

    expect(
      screen.queryByRole("heading", { name: "Player-Timeline 01" }),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId("local-editor-player")).toHaveClass(
      "flex",
      "flex-col",
      "bg-[#242424]",
      "rounded-none",
    );
    expect(screen.getByTestId("local-editor-player-stage")).toHaveClass(
      "flex-1",
      "items-center",
      "justify-center",
    );
    expect(screen.getByTestId("local-editor-video-controls")).toHaveClass(
      "flex-none",
      "h-9",
      "min-h-0",
      "grid",
      "grid-cols-[1fr_auto_1fr]",
    );
    expect(
      screen.getByRole("button", { name: "Play video" }),
    ).toBeInTheDocument();
    expect(screen.getByTestId("local-editor-timecode")).toHaveTextContent(
      /00:00:00:00 \/ 00:00:10:00/,
    );
    expect(
      screen.getByRole("button", { name: "Mute video" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /change preview fit|fill video/i }),
    ).toBeInTheDocument();
    const aspectRatioSelect = screen.getByRole("combobox", {
      name: "Export aspect ratio",
    });
    expect(aspectRatioSelect).toHaveValue("9:16");
    expect(aspectRatioSelect).toHaveAttribute("title", "Output ratio 9:16");
    expect(aspectRatioSelect).toHaveClass(
      "border",
      "bg-[#2b2b2b]",
      "rounded-sm",
    );
    expect(
      screen.queryByRole("button", { name: "Preview zoom" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Enter fullscreen" }),
    ).toBeInTheDocument();
  });

  it("keeps the selected version ratio over the remembered editor ratio", async () => {
    localStorage.setItem(
      EDITOR_PREFERENCES_STORAGE_KEY,
      JSON.stringify({ version: 1, aspectRatio: "16:9" }),
    );

    render(
      <LocalEditorTab
        initialVideoUrl="/videos/master.mp4"
        initialStateKey="portrait-version"
        initialEditorState={{ aspectRatio: "9:16" }}
        onExport={vi.fn()}
        remotionPreviewProps={{
          videoUrl: "/videos/master.mp4",
          width: 1080,
          height: 1920,
        }}
      />,
    );

    const aspectRatio = screen.getByRole("combobox", {
      name: "Export aspect ratio",
    });
    await waitFor(() => expect(aspectRatio).toHaveValue("9:16"));
    expect(
      aspectRatio.querySelector('option[value="original"]'),
    ).toBeInTheDocument();
    expect(
      aspectRatio.querySelector('option[value="original"]'),
    ).toHaveTextContent("Original");
    expect(aspectRatio.parentElement.parentElement).toHaveClass(
      "w-[128px]",
      "min-w-[128px]",
      "shrink-0",
    );
    expect(screen.getByTestId("local-editor-remotion-preview")).toHaveAttribute(
      "data-width",
      "1080",
    );
    expect(screen.getByTestId("local-editor-remotion-preview")).toHaveAttribute(
      "data-height",
      "1920",
    );

    fireEvent.change(aspectRatio, { target: { value: "16:9" } });

    await waitFor(() => expect(aspectRatio).toHaveValue("16:9"));
    expect(screen.getByTestId("local-editor-remotion-preview")).toHaveAttribute(
      "data-width",
      "1920",
    );
    expect(screen.getByTestId("local-editor-remotion-preview")).toHaveAttribute(
      "data-height",
      "1080",
    );
  });

  it("updates Remotion preview framing when the fit control is clicked", async () => {
    localStorage.setItem(
      EDITOR_PREFERENCES_STORAGE_KEY,
      JSON.stringify({ version: 1, videoViewMode: "auto" }),
    );

    render(
      <LocalEditorTab
        initialVideoUrl="/videos/project.mp4"
        initialPlaybackDurationMs={10000}
        remotionPreviewProps={{
          videoUrl: "/videos/project.mp4",
          width: 1080,
          height: 1920,
          layout: { format: "standard" },
        }}
      />,
    );

    const preview = screen.getByTestId("local-editor-remotion-preview");
    expect(preview).toHaveAttribute("data-video-fit", "contain");

    fireEvent.click(screen.getByRole("button", { name: "Fill video" }));
    await waitFor(() =>
      expect(preview).toHaveAttribute("data-video-fit", "cover"),
    );

    fireEvent.click(screen.getByRole("button", { name: "Fit video" }));
    await waitFor(() =>
      expect(preview).toHaveAttribute("data-video-fit", "contain"),
    );
  });

  it("toggles the Reels safety grid as a preview-only overlay", () => {
    render(
      <LocalEditorTab
        initialVideoUrl="/videos/project.mp4"
        initialPlaybackDurationMs={10000}
        remotionPreviewProps={{
          videoUrl: "/videos/project.mp4",
          durationInSeconds: 10,
          fps: 30,
          width: 1080,
          height: 1920,
        }}
      />,
    );

    const toggle = screen.getByRole("button", { name: "Grid" });
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(
      screen.queryByRole("img", { name: "Instagram Reels safe zones" }),
    ).not.toBeInTheDocument();

    fireEvent.click(toggle);

    const overlay = screen.getByRole("img", {
      name: "Instagram Reels safe zones",
    });
    expect(screen.getByRole("button", { name: "Grid" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(overlay).toHaveAttribute("src", "/ig-safety-grid.png");
    expect(overlay).toHaveClass("pointer-events-none");
    expect(screen.getByTestId("local-editor-player-stage")).toContainElement(
      overlay,
    );
    expect(
      screen.getByTestId("local-editor-remotion-preview"),
    ).not.toContainElement(overlay);
  });

  it("offers the safety grid only for resolved 9:16 output frames", () => {
    const editorProps = {
      initialVideoUrl: "/videos/project.mp4",
      initialPlaybackDurationMs: 10000,
      remotionPreviewProps: {
        videoUrl: "/videos/project.mp4",
        durationInSeconds: 10,
        fps: 30,
        width: 1080,
        height: 1920,
      },
    };
    const { unmount } = render(
      <LocalEditorTab
        {...editorProps}
        initialEditorState={{ aspectRatio: "16:9" }}
      />,
    );

    expect(
      screen.queryByRole("button", { name: "Grid" }),
    ).not.toBeInTheDocument();
    unmount();

    render(
      <LocalEditorTab
        {...editorProps}
        initialEditorState={{ aspectRatio: "original" }}
      />,
    );

    expect(screen.getByRole("button", { name: "Grid" })).toBeInTheDocument();
  });

  it("uses the standard Remotion preview for project clips", async () => {
    render(
      <LocalEditorTab
        initialVideoUrl="https://example.test/master.mp4"
        initialExportVideoUrl="https://example.test/master.mp4"
        initialPlaybackDurationMs={10000}
        remotionPreviewProps={{
          videoUrl: "https://example.test/master.mp4",
          durationInSeconds: 10,
          fps: 30,
          width: 1080,
          height: 1920,
        }}
      />,
    );

    await waitFor(() =>
      expect(
        screen.getByTestId("local-editor-remotion-preview"),
      ).toHaveAttribute("data-video-url", "https://example.test/master.mp4"),
    );
    expect(
      screen.queryByTestId("local-editor-native-video"),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId("local-editor-remotion-preview")).toHaveAttribute(
      "data-current-frame",
      "0",
    );
    expect(screen.getByTestId("local-editor-remotion-preview")).toHaveAttribute(
      "data-controls",
      "false",
    );
  });

  it("keeps an explicit Remotion seek from being reset by native clock cleanup", async () => {
    render(
      <LocalEditorTab
        initialVideoUrl="https://example.test/master.mp4"
        initialPlaybackDurationMs={10000}
        remotionPreviewProps={{
          videoUrl: "https://example.test/master.mp4",
          durationInSeconds: 10,
          fps: 30,
          width: 1080,
          height: 1920,
        }}
      />,
    );

    await waitFor(() =>
      expect(
        screen.getByTestId("local-editor-remotion-preview"),
      ).toBeInTheDocument(),
    );

    fireEvent.keyDown(screen.getByTestId("local-editor-workspace"), {
      key: "ArrowRight",
    });
    expect(screen.getByTestId("local-editor-remotion-preview")).toHaveAttribute(
      "data-current-frame",
      "1",
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Emit native media time zero" }),
    );

    expect(screen.getByTestId("local-editor-remotion-preview")).toHaveAttribute(
      "data-current-frame",
      "1",
    );
  });

  it("renders the current local hook state in the Remotion preview", async () => {
    render(
      <LocalEditorTab
        initialVideoUrl="https://example.test/master.mp4"
        initialExportVideoUrl="https://example.test/master.mp4"
        initialPlaybackDurationMs={10000}
        initialEditorState={{
          ...controlledEditorState,
          hook: { text: "Current local hook", startMs: 0, endMs: 5000 },
        }}
        remotionPreviewProps={{
          videoUrl: "https://example.test/master.mp4",
          durationInSeconds: 10,
          fps: 30,
          width: 1080,
          height: 1920,
          hook: { text: "Stale parent hook", startMs: 0, endMs: 5000 },
        }}
      />,
    );

    await waitFor(() =>
      expect(
        screen.getByTestId("local-editor-remotion-preview"),
      ).toHaveAttribute("data-hook-text", "Current local hook"),
    );
  });

  it("renders the current local subtitle state in the Remotion preview", async () => {
    render(
      <LocalEditorTab
        initialVideoUrl="https://example.test/master.mp4"
        initialExportVideoUrl="https://example.test/master.mp4"
        initialPlaybackDurationMs={10000}
        initialEditorState={{
          ...controlledEditorState,
          subtitleCues: [
            { id: "current", text: "Current cue", startMs: 0, endMs: 1000 },
          ],
        }}
        remotionPreviewProps={{
          videoUrl: "https://example.test/master.mp4",
          durationInSeconds: 10,
          fps: 30,
          width: 1080,
          height: 1920,
          subtitles: {
            captions: [{ text: "Stale cue", startMs: 0, endMs: 1000 }],
          },
        }}
      />,
    );

    await waitFor(() =>
      expect(
        screen.getByTestId("local-editor-remotion-preview"),
      ).toHaveAttribute("data-subtitle-text", "Current cue"),
    );
  });

  it("allows the player to fill the preview when fit mode leaves bars visible", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:demo");
    render(<LocalEditorTab />);
    fireEvent.change(screen.getByLabelText(/upload video/i), {
      target: { files: [makeVideoFile()] },
    });
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /fill video/i }),
      ).toBeInTheDocument(),
    );
    const video = screen
      .getByTestId("local-editor-player")
      .querySelector("video");
    expect(video).toHaveClass("object-contain");
    fireEvent.click(screen.getByRole("button", { name: /fill video/i }));
    expect(video).toHaveClass("object-cover");
  });

  it("keeps subtitle settings expanded and exposes custom video controls", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:demo");
    render(
      <LocalEditorTab
        initialEditorState={{
          subtitleCues: [
            { id: "existing-cue", text: "Existing", startMs: 0, endMs: 1000 },
          ],
          subtitleStyle: DEFAULT_SUBTITLE_STYLE,
          subtitleLanguage: "en",
          hook: null,
        }}
      />,
    );
    fireEvent.change(screen.getByLabelText(/upload video/i), {
      target: { files: [makeVideoFile()] },
    });
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /toggle subtitles settings/i }),
      ).toBeInTheDocument(),
    );
    expect(
      screen.getByRole("button", { name: /play video/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /stop video/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /rewind 5 seconds/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /fast forward 5 seconds/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /toggle subtitles settings/i }),
    ).toHaveAttribute("aria-expanded", "true");
    expect(
      screen.getByRole("button", { name: /toggle viral hook settings/i }),
    ).toHaveAttribute("aria-expanded", "true");
    expect(
      screen.getByRole("button", { name: /import subtitles/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /toggle track actions/i }),
    ).toHaveAttribute("aria-expanded", "true");
    expect(
      screen.getByRole("button", { name: /toggle cue editing/i }),
    ).toHaveAttribute("aria-expanded", "true");
    expect(screen.getAllByText("1 cue")).toHaveLength(1);
    expect(
      screen.queryByText(/Import, generate, translate, and clean the track/i),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(/Translate the text while timings stay intact/i),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /import subtitles/i }),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: /toggle viral hook settings/i }),
    );
    expect(
      screen.getByRole("button", { name: /toggle viral hook settings/i }),
    ).toHaveAttribute("aria-expanded", "false");
  });

  it("uses the compact panel treatment for viral hook settings", async () => {
    render(
      <LocalEditorTab
        initialVideoUrl="https://media.example.test/project.mp4"
        initialVideoName="project.mp4"
        initialEditorState={{
          subtitleCues: [],
          subtitleStyle: DEFAULT_SUBTITLE_STYLE,
          subtitleLanguage: "en",
          hook: null,
        }}
      />,
    );

    const hookToggle = await waitFor(() =>
      screen.getByRole("button", { name: /toggle viral hook settings/i }),
    );
    const hookPanel = hookToggle.closest("section");

    expect(hookToggle).toHaveAttribute("aria-expanded", "true");
    expect(hookPanel).toHaveClass("overflow-hidden", "rounded-xl");
    expect(within(hookPanel).getByText("Not set")).toBeInTheDocument();
    expect(
      within(hookPanel).getByRole("button", { name: "Add Viral Hook" }),
    ).toBeInTheDocument();
  });

  it("uses a reset icon when a viral hook already exists", async () => {
    render(
      <LocalEditorTab
        initialVideoUrl="https://media.example.test/project.mp4"
        initialVideoName="project.mp4"
        initialEditorState={{
          subtitleCues: [],
          subtitleStyle: DEFAULT_SUBTITLE_STYLE,
          subtitleLanguage: "en",
          hook: {
            id: "hook",
            text: "Existing hook",
            startMs: 0,
            endMs: 2000,
          },
        }}
      />,
    );

    const resetButton = await waitFor(() =>
      screen.getByRole("button", { name: "Reset hook" }),
    );

    expect(resetButton.querySelector("svg")).toHaveClass("lucide-rotate-ccw");
  });

  it("matches the subtitle color palette styling for viral hook text", async () => {
    render(
      <LocalEditorTab
        initialVideoUrl="https://media.example.test/project.mp4"
        initialVideoName="project.mp4"
        initialEditorState={{
          subtitleCues: [],
          subtitleStyle: DEFAULT_SUBTITLE_STYLE,
          subtitleLanguage: "en",
          hook: {
            id: "hook",
            text: "Existing hook",
            startMs: 0,
            endMs: 2000,
            color: "#FFFFFF",
            fontSize: 30,
            background: "#111111",
          },
        }}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Existing hook" }));
    const whitePreset = await waitFor(() =>
      screen.getByRole("button", { name: "Use hook text color White" }),
    );
    expect(whitePreset).toHaveClass("h-7", "w-7", "rounded-full");
    fireEvent.click(
      screen.getByRole("button", { name: "Use hook text color Cyan" }),
    );
    expect(screen.getByLabelText("Hook text color")).toHaveValue("#00ffff");
  });

  it("provides subtitle palette quick picks for viral hook background", async () => {
    render(
      <LocalEditorTab
        initialVideoUrl="https://media.example.test/project.mp4"
        initialVideoName="project.mp4"
        initialEditorState={{
          subtitleCues: [],
          subtitleStyle: DEFAULT_SUBTITLE_STYLE,
          subtitleLanguage: "en",
          hook: {
            id: "hook",
            text: "Existing hook",
            startMs: 0,
            endMs: 2000,
            color: "#FFFFFF",
            fontSize: 30,
            background: "#111111",
          },
        }}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Existing hook" }));
    const whitePreset = await waitFor(() =>
      screen.getByRole("button", { name: "Use hook background White" }),
    );
    expect(whitePreset).toHaveClass("h-7", "w-7", "rounded-full");
    fireEvent.click(
      screen.getByRole("button", { name: "Use hook background Cyan" }),
    );
    expect(screen.getByLabelText("Hook background")).toHaveValue("#00ffff");
  });

  it("uses subtitle button colors for viral hook choices", async () => {
    render(
      <LocalEditorTab
        initialVideoUrl="https://media.example.test/project.mp4"
        initialVideoName="project.mp4"
        initialEditorState={{
          subtitleCues: [],
          subtitleStyle: DEFAULT_SUBTITLE_STYLE,
          subtitleLanguage: "en",
          hook: {
            id: "hook",
            text: "Existing hook",
            startMs: 0,
            endMs: 2000,
            position: "top",
            size: "M",
            entranceAnimation: "spring",
            color: "#FFFFFF",
            fontSize: 30,
            background: "#111111",
          },
        }}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Existing hook" }));
    const hookPanel = document.getElementById("viral-hook-settings-panel");
    const selectedPosition = await waitFor(() =>
      within(hookPanel).getByRole("button", { name: "Top" }),
    );

    expect(selectedPosition).toHaveClass(
      "border-primary",
      "bg-primary/20",
      "text-white",
    );
  });

  it("supports standard video keyboard controls", async () => {
    const requestFullscreen = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(HTMLElement.prototype, "requestFullscreen", {
      configurable: true,
      writable: true,
      value: requestFullscreen,
    });
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:demo");
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    render(<LocalEditorTab />);
    fireEvent.change(screen.getByLabelText(/upload video/i), {
      target: { files: [makeVideoFile()] },
    });
    await waitFor(() =>
      expect(screen.getByTestId("local-editor-player")).toBeInTheDocument(),
    );
    const player = screen.getByTestId("local-editor-player");
    const video = player.querySelector("video");
    fireEvent.keyDown(player, { key: "ArrowRight" });
    expect(video.currentTime).toBeCloseTo(1 / 30, 5);
    fireEvent.keyDown(player, { key: "Home" });
    expect(video.currentTime).toBe(0);
    fireEvent.keyDown(player, { key: "m" });
    expect(video.muted).toBe(true);
    fireEvent.keyDown(player, { key: "f" });
    expect(requestFullscreen).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(player, { key: " " });
    await waitFor(() => expect(video.play).toHaveBeenCalled());
  });

  it("supports player keyboard controls when focus is elsewhere in the editor", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:demo");
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    render(<LocalEditorTab />);
    fireEvent.change(screen.getByLabelText(/upload video/i), {
      target: { files: [makeVideoFile()] },
    });
    await waitFor(() =>
      expect(screen.getByTestId("local-editor-workspace")).toBeInTheDocument(),
    );

    const workspace = screen.getByTestId("local-editor-workspace");
    const video = screen.getByTestId("local-editor-native-video");

    fireEvent.keyDown(workspace, {
      key: "ArrowRight",
    });
    expect(video.currentTime).toBeCloseTo(1 / 30, 5);
    fireEvent.keyDown(workspace, {
      key: "ArrowLeft",
    });
    expect(video.currentTime).toBeCloseTo(0, 5);

    fireEvent.keyDown(workspace, {
      key: " ",
    });

    await waitFor(() => expect(video.play).toHaveBeenCalled());
  });

  it("imports an SRT file", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:demo");
    render(<LocalEditorTab />);
    fireEvent.change(screen.getByLabelText(/upload video/i), {
      target: { files: [makeVideoFile()] },
    });
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /toggle subtitles settings/i }),
      ).toBeInTheDocument(),
    );
    fireEvent.click(
      screen.getByRole("button", { name: /toggle subtitles settings/i }),
    );
    expect(screen.getByLabelText("Subtitle source language")).toHaveStyle({
      colorScheme: "dark",
    });
    expect(screen.getByLabelText("Translation target language")).toHaveStyle({
      colorScheme: "dark",
    });
    expect(screen.getByText("Translate")).toBeInTheDocument();
    const subtitleFile = new File(["subtitle"], "captions.srt", {
      type: "application/x-subrip",
    });
    subtitleFile.text = async () => "1\n00:00:00,000 --> 00:00:01,000\nHello";
    fireEvent.change(screen.getByLabelText(/subtitle file/i), {
      target: { files: [subtitleFile] },
    });
    fireEvent.click(screen.getByRole("button", { name: /import subtitles/i }));
    await waitFor(() =>
      expect(screen.getAllByText("Hello").length).toBeGreaterThan(0),
    );
  });

  it("defaults the audio language selector to auto-detect", () => {
    render(
      <LocalEditorTab
        initialVideoUrl="/videos/job-1/source.mp4"
        initialProjectId="job-1"
        initialClipIndex={2}
        allowLocalUpload={false}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: /toggle subtitles settings/i }),
    );

    expect(screen.getByLabelText("Audio language")).toHaveValue("auto");
  });

  it("loads the saved audio language preference", () => {
    localStorage.setItem("ai_transcription_language_v1", "de");
    render(
      <LocalEditorTab
        initialVideoUrl="/videos/job-1/source.mp4"
        initialProjectId="job-1"
        initialClipIndex={2}
        allowLocalUpload={false}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: /toggle subtitles settings/i }),
    );

    expect(screen.getByLabelText("Audio language")).toHaveValue("de");
  });

  it("generates subtitles from the local video and records one undoable action", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:demo");
    localStorage.setItem("ai_provider_v1", "openrouter");
    localStorage.setItem("ai_api_key_v1", "test-openrouter-key");
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        language: "en",
        segments: [{ start: 0.25, end: 1.4, text: "Generated caption" }],
      }),
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<LocalEditorTab />);
    fireEvent.change(screen.getByLabelText(/upload video/i), {
      target: { files: [makeVideoFile()] },
    });
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /toggle subtitles settings/i }),
      ).toBeInTheDocument(),
    );
    fireEvent.click(
      screen.getByRole("button", { name: /toggle subtitles settings/i }),
    );
    fireEvent.change(screen.getByLabelText("Audio language"), {
      target: { value: "it" },
    });
    expect(localStorage.getItem("ai_transcription_language_v1")).toBe("it");
    fireEvent.click(
      screen.getByRole("button", { name: /generate subtitles/i }),
    );

    await waitFor(() =>
      expect(screen.getByDisplayValue("Generated caption")).toBeInTheDocument(),
    );
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/local-editor/transcribe",
      expect.objectContaining({
        method: "POST",
        body: expect.any(FormData),
        headers: expect.objectContaining({
          "X-AI-Provider": "openrouter",
          "X-AI-Api-Key": "test-openrouter-key",
          "X-AI-Transcription-Language": "it",
        }),
      }),
    );
    expect(
      screen.getByRole("button", { name: "Undo", exact: true }),
    ).not.toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Undo", exact: true }));
    expect(
      screen.queryByDisplayValue("Generated caption"),
    ).not.toBeInTheDocument();
  });

  it("frames delayed master cues once and keeps manual zoom across view changes", () => {
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
    const width = vi
      .spyOn(Element.prototype, "clientWidth", "get")
      .mockReturnValue(1200);
    try {
      const { unmount } = render(
        <LocalEditorTab
          initialVideoUrl="/videos/job-1/source.mp4"
          initialProjectId="job-1"
          initialClipIndex={null}
          initialPlaybackDurationMs={1410560}
          initialFeature="subtitles"
          initialSubtitleView="table"
          initialEditorState={{
            subtitleCues: [
              { id: "late", text: "Later", startMs: 590000, endMs: 592000 },
              { id: "early", text: "Opening", startMs: 16400, endMs: 18480 },
            ],
          }}
          allowFullSourceTranscription
          allowLocalUpload={false}
        />,
      );
      const open = () =>
        fireEvent.click(screen.getByLabelText("Timeline view"));
      open();
      const laneWidth = () =>
        parseFloat(
          screen.getByTestId("local-editor-timeline-canvas").style.width,
        ) - 144;
      expect(144 + (laneWidth() * 18480) / 1410560).toBeLessThan(1200);
      expect((laneWidth() * 2080) / 1410560).toBeGreaterThan(50);
      expect(screen.getByLabelText("Timeline seek")).toHaveAttribute(
        "aria-valuenow",
        "0",
      );
      fireEvent.click(screen.getByLabelText("Reset timeline zoom"));
      fireEvent.click(screen.getByLabelText("Subtitle table view"));
      open();
      expect(laneWidth()).toBe(112845);
      unmount();
    } finally {
      width.mockRestore();
    }
  });

  it("lets the user choose the master audio language independently of a translation", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        language: "it",
        segments: [{ start: 0.25, end: 1.4, text: "Ciao" }],
      }),
    });
    vi.stubGlobal("fetch", fetchMock);
    render(
      <LocalEditorTab
        initialVideoUrl="/videos/job-1/source.mp4"
        initialProjectId="job-1"
        initialPlaybackDurationMs={4000}
        initialFeature="subtitles"
        initialSubtitleView="table"
        allowFullSourceTranscription
        allowLocalUpload={false}
      />,
    );
    await screen.findByText("No subtitles on this master");
    expect(screen.getByLabelText("Translation target language")).toHaveValue(
      "",
    );
    fireEvent.change(screen.getByLabelText("Audio language"), {
      target: { value: "it" },
    });
    expect(
      fetchMock.mock.calls.some(([url]) => String(url).endsWith("/transcribe")),
    ).toBe(false);
    fireEvent.click(
      screen.getByRole("button", { name: /generate subtitles/i }),
    );
    await screen.findByDisplayValue("Ciao");
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/projects/job-1/source-transcript/transcribe",
      expect.objectContaining({
        headers: expect.objectContaining({
          "X-AI-Transcription-Language": "it",
        }),
      }),
    );
    expect(screen.getByLabelText("Translation target language")).toHaveValue(
      "",
    );
  });

  it("generates subtitles for a streamed project clip from the cached master", async () => {
    localStorage.setItem("ai_transcription_language_v1", "auto");
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        language: "es",
        segments: [
          { start: 0.25, end: 1.4, text: "Generated project caption" },
        ],
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <LocalEditorTab
        initialVideoUrl="/videos/job-1/source.mp4"
        initialVideoName="clip-1.mp4"
        initialProjectId="job-1"
        initialClipIndex={2}
        initialPlaybackDurationMs={4000}
        allowLocalUpload={false}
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
    fireEvent.change(screen.getByLabelText("Audio language"), {
      target: { value: "es" },
    });
    const generateButton = screen.getByRole("button", {
      name: /generate subtitles/i,
    });
    expect(generateButton).not.toBeDisabled();
    fireEvent.click(generateButton);

    await waitFor(() =>
      expect(
        screen.getByDisplayValue("Generated project caption"),
      ).toBeInTheDocument(),
    );
    const request = fetchMock.mock.calls.find(([url]) =>
      String(url).includes("/api/projects/job-1/clips/2/transcribe"),
    );
    expect(request?.[1]).toEqual(
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({}),
        headers: expect.objectContaining({
          "X-AI-Transcription-Language": "es",
        }),
      }),
    );
  });

  it("disables the audio language selector while transcription is running", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue(
      "blob:pending-transcription",
    );
    let resolveTranscription;
    const transcriptionResponse = new Promise((resolve) => {
      resolveTranscription = resolve;
    });
    const fetchMock = vi.fn(() => transcriptionResponse);
    vi.stubGlobal("fetch", fetchMock);
    render(<LocalEditorTab />);
    fireEvent.change(screen.getByLabelText(/upload video/i), {
      target: { files: [makeVideoFile()] },
    });
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /toggle subtitles settings/i }),
      ).toBeInTheDocument(),
    );
    fireEvent.click(
      screen.getByRole("button", { name: /toggle subtitles settings/i }),
    );
    const languageSelect = screen.getByLabelText("Audio language");
    fireEvent.click(
      screen.getByRole("button", { name: /generate subtitles/i }),
    );

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(languageSelect).toBeDisabled();

    resolveTranscription({
      ok: true,
      json: async () => ({
        language: "en",
        segments: [{ start: 0.25, end: 1.4, text: "Generated caption" }],
      }),
    });
    await waitFor(() => expect(languageSelect).toBeEnabled());
  });

  it("cleans subtitle dots in the current editor state", async () => {
    const onStateChange = vi.fn();
    render(
      <LocalEditorTab
        initialVideoUrl="/videos/job-1/source.mp4"
        initialProjectId="job-1"
        initialClipIndex={2}
        initialEditorState={{
          subtitleCues: [
            {
              id: "cue-1",
              text: "Lo sé.",
              startMs: 0,
              endMs: 1000,
              captions: [{ text: "sé.", startMs: 500, endMs: 1000 }],
            },
          ],
          subtitleStyle: DEFAULT_SUBTITLE_STYLE,
          subtitleLanguage: "es",
          hook: null,
        }}
        initialStateKey="clean-dots"
        onStateChange={onStateChange}
        allowLocalUpload={false}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: /toggle subtitles settings/i }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Clean subtitle dots" }),
    );

    await waitFor(() =>
      expect(onStateChange).toHaveBeenLastCalledWith(
        expect.objectContaining({
          subtitleCues: [
            expect.objectContaining({
              text: "Lo sé",
              captions: [{ text: "sé", startMs: 500, endMs: 1000 }],
            }),
          ],
        }),
      ),
    );
  });

  it("keeps preview timing consistent across all three subtitle modes", async () => {
    const onStateChange = vi.fn();
    render(
      <LocalEditorTab
        initialVideoUrl="/videos/job-1/source.mp4"
        initialPlaybackDurationMs={4000}
        remotionPreviewProps={{
          videoUrl: "/videos/job-1/source.mp4",
          width: 1080,
          height: 1920,
          durationInSeconds: 4,
        }}
        initialEditorState={{
          subtitleCues: [
            {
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
            },
          ],
          subtitleStyle: {
            ...DEFAULT_SUBTITLE_STYLE,
            animation: "karaoke",
          },
          subtitleLanguage: "en",
          useWordLevelSubtitleTiming: false,
          hook: null,
        }}
        initialStateKey="word-timing-toggle-test"
        initialFeature="subtitles"
        onStateChange={onStateChange}
        allowLocalUpload={false}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: /toggle subtitles settings/i }),
    );
    const timingMode = screen.getByRole("combobox", {
      name: "Subtitle timing mode",
    });

    const savedCaptions = [
      { text: "Hi.", startMs: 100, endMs: 300 },
      { text: "Do", startMs: 2300, endMs: 2500 },
      { text: "you", startMs: 2500, endMs: 2700 },
      { text: "need", startMs: 2700, endMs: 3000 },
      { text: "anything?", startMs: 3000, endMs: 3600 },
    ];
    expect(screen.getByTestId("local-editor-remotion-preview")).toHaveAttribute(
      "data-subtitle-timing",
      savedCaptions
        .map(({ startMs, endMs }) => `${startMs}:${endMs}`)
        .join("|"),
    );
    expect(screen.getByTestId("local-editor-remotion-preview")).toHaveAttribute(
      "data-subtitle-display-mode",
      "phrase",
    );
    expect(onStateChange.mock.calls.at(-1)?.[0]).toMatchObject({
      subtitleTimingMode: "timed-phrase",
    });
    fireEvent.change(timingMode, { target: { value: "single-word" } });
    await waitFor(() => {
      expect(onStateChange.mock.calls.at(-1)?.[0]).toMatchObject({
        subtitleTimingMode: "single-word",
        useWordLevelSubtitleTiming: true,
        subtitleCues: [expect.objectContaining({ captions: savedCaptions })],
      });
    });

    fireEvent.change(timingMode, { target: { value: "timed-phrase" } });
    await waitFor(() => {
      expect(onStateChange.mock.calls.at(-1)?.[0]).toMatchObject({
        subtitleTimingMode: "timed-phrase",
        useWordLevelSubtitleTiming: false,
        subtitleCues: [expect.objectContaining({ captions: savedCaptions })],
      });
    });

    fireEvent.change(timingMode, { target: { value: "phrase" } });
    await waitFor(() => {
      expect(onStateChange.mock.calls.at(-1)?.[0]).toMatchObject({
        subtitleTimingMode: "phrase",
        useWordLevelSubtitleTiming: false,
        subtitleCues: [expect.objectContaining({ captions: savedCaptions })],
      });
    });
    expect(screen.getByTestId("local-editor-remotion-preview")).toHaveAttribute(
      "data-subtitle-timing",
      "100:4000",
    );
  });

  it("does not expose master subtitle persistence controls", async () => {
    render(
      <LocalEditorTab
        initialVideoUrl="/videos/job-1/source.mp4"
        initialProjectId="job-1"
        initialClipIndex={2}
        initialEditorState={{
          subtitleCues: [{ id: "cue-1", text: "sé", startMs: 0, endMs: 1000 }],
          subtitleStyle: DEFAULT_SUBTITLE_STYLE,
          subtitleLanguage: "es",
          hook: null,
        }}
        initialStateKey="persist-subtitles"
        allowLocalUpload={false}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: /toggle subtitles settings/i }),
    );
    expect(
      screen.queryByRole("button", { name: "Persist on master" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("dialog", { name: /persist subtitles/i }),
    ).not.toBeInTheDocument();
  });

  it("blocks a saved translation model when it is no longer installed", () => {
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
    localStorage.setItem(
      "subtitle_translation_v1",
      JSON.stringify({
        provider: "ollama",
        models: { ollama: "removed" },
      }),
    );
    const { unmount } = render(
      <TranslationModels.Provider
        value={{
          ollamaBaseUrl: "http://localhost:11434",
          ollamaDiscovery: {
            models: [{ id: "installed" }, { id: "bad:CLOUD" }],
          },
        }}
      >
        <LocalEditorTab
          initialVideoUrl="/test.mp4"
          initialFeature="subtitles"
          initialEditorState={{
            subtitleLanguage: "it",
            subtitleCues: [{ id: "c", text: "Ciao", startMs: 0, endMs: 1000 }],
          }}
        />
      </TranslationModels.Provider>,
    );
    fireEvent.change(screen.getByLabelText("Translation target language"), {
      target: { value: "en" },
    });
    expect(screen.getByLabelText("Translate subtitles")).toBeDisabled();
    expect(screen.getByText(/model is unavailable/)).toBeVisible();
    expect(screen.queryByRole("option", { name: "bad:CLOUD" })).toBeNull();
    fireEvent.change(screen.getByLabelText("Translation model"), {
      target: { value: "installed" },
    });
    expect(screen.getByLabelText("Translate subtitles")).toBeEnabled();
    unmount();
  });

  it("uses a translation model independently and never sends cloud credentials to Ollama", async () => {
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
    localStorage.setItem("ai_provider_v1", "openai-codex");
    localStorage.setItem("ai_api_key_v1", "unrelated");
    localStorage.setItem("ai_text_model_v1", "global-model");
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        translationId: "test",
        status: "done",
        track: { cues: [{ text: "Hi" }] },
      }),
    });
    vi.stubGlobal("fetch", fetchMock);
    const context = {
      ollamaBaseUrl: "http://localhost:11434",
      ollamaDiscovery: { models: [{ id: "small" }, { id: "other" }] },
      codexModels: {
        models: [
          { id: "global-model" },
          { id: "chosen", efforts: [{ id: "high", label: "High" }] },
        ],
      },
    };
    const renderEditor = () =>
      render(
        <TranslationModels.Provider value={context}>
          <LocalEditorTab
            initialVideoUrl="/test.mp4"
            initialFeature="subtitles"
            initialEditorState={{
              subtitleLanguage: "it",
              subtitleCues: [
                { id: "c", text: "Ciao", startMs: 0, endMs: 1000 },
              ],
            }}
          />
        </TranslationModels.Provider>,
      );
    const change = (name, value) =>
      fireEvent.change(screen.getByLabelText(name), { target: { value } });
    const first = renderEditor();
    expect(screen.getByLabelText("Translation model")).toHaveValue(
      "global-model",
    );
    change("Translation model", "chosen");
    change("Translation reasoning effort", "high");
    change("Translation provider", "ollama");
    expect(screen.queryByLabelText("Translation reasoning effort")).toBeNull();
    change("Translation model", "other");
    first.unmount();
    const next = renderEditor();
    expect(screen.getByLabelText("Translation model")).toHaveValue("other");
    change("Translation target language", "en");
    fireEvent.click(screen.getByLabelText("Translate subtitles"));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/local-editor/translate",
        expect.objectContaining({
          headers: {
            "Content-Type": "application/json",
            "X-AI-Provider": "ollama",
            "X-AI-Model": "other",
            "X-AI-Base-Url": "http://localhost:11434",
          },
        }),
      ),
    );
    expect(localStorage.getItem("ai_text_model_v1")).toBe("global-model");
    change("Translation provider", "openai-codex");
    expect(screen.getByLabelText("Translation model")).toHaveValue("chosen");
    expect(screen.getByLabelText("Translation reasoning effort")).toHaveValue(
      "high",
    );
    next.unmount();
  });

  it("translates the current subtitle track and records one undoable action", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:demo");
    const fetchMock = vi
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
          status: "done",
          track: {
            id: "it",
            language: "it",
            cues: [{ text: "Ciao", startMs: 0, endMs: 1000 }],
          },
        }),
      });
    vi.stubGlobal("fetch", fetchMock);
    render(<LocalEditorTab />);
    fireEvent.change(screen.getByLabelText(/upload video/i), {
      target: { files: [makeVideoFile()] },
    });
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /toggle subtitles settings/i }),
      ).toBeInTheDocument(),
    );
    fireEvent.click(
      screen.getByRole("button", { name: /toggle subtitles settings/i }),
    );
    const subtitleFile = new File(["subtitle"], "captions.srt", {
      type: "application/x-subrip",
    });
    subtitleFile.text = async () => "1\n00:00:00,000 --> 00:00:01,000\nHello";
    fireEvent.change(screen.getByLabelText(/subtitle file/i), {
      target: { files: [subtitleFile] },
    });
    fireEvent.click(screen.getByRole("tab", { name: "Subtitle table view" }));
    await waitFor(() =>
      expect(screen.getByDisplayValue("Hello")).toBeInTheDocument(),
    );
    fireEvent.change(screen.getByLabelText(/translation target language/i), {
      target: { value: "it" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: /translate subtitles/i }),
    );

    await waitFor(() =>
      expect(screen.getByDisplayValue("Ciao")).toBeInTheDocument(),
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      "/api/local-editor/translate",
      expect.objectContaining({
        method: "POST",
        body: expect.stringContaining('"target_language":"it"'),
      }),
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "/api/translation/translation-1",
    );

    fireEvent.click(screen.getByRole("button", { name: "Undo", exact: true }));
    expect(screen.getByDisplayValue("Hello")).toBeInTheDocument();
  });

  it.each([
    [undefined, "phrase"],
    ["single-word", "single-word"],
    ["timed-phrase", "timed-phrase"],
  ])(
    "creates a translated track with cue timing unless the target has a saved mode (%s)",
    async (savedMode, expected) => {
      vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(
        () => {},
      );
      const captions = [
        { text: "Good", startMs: 100, endMs: 450 },
        { text: "morning", startMs: 450, endMs: 800 },
      ];
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue({
          ok: true,
          json: async () => ({
            translationId: "new",
            status: "done",
            track: { cues: [{ text: "Good morning", captions }] },
          }),
        }),
      );
      const tracks = [{ id: "original", language: "it" }];
      if (savedMode) {
        tracks.push({
          id: "translation-en",
          language: "en",
          subtitle_timing_mode: savedMode,
        });
        vi.spyOn(window, "confirm").mockReturnValue(true);
      }
      const create = vi.fn();
      const { unmount } = render(
        <LocalEditorTab
          initialVideoUrl="/test.mp4"
          initialFeature="subtitles"
          initialEditorState={{
            subtitleLanguage: "it",
            subtitleTimingMode: "single-word",
            subtitleCues: [
              { id: "c", text: "Buongiorno", startMs: 100, endMs: 800 },
            ],
          }}
          subtitleTracks={tracks}
          activeSubtitleTrackId="original"
          onSubtitleTrackCreate={create}
        />,
      );
      fireEvent.change(screen.getByLabelText("Translation target language"), {
        target: { value: "en" },
      });
      fireEvent.click(screen.getByLabelText("Translate subtitles"));
      await waitFor(() => expect(create).toHaveBeenCalledOnce());
      expect(create.mock.calls[0][0]).toMatchObject({
        subtitle_timing_mode: expected,
        use_word_level_subtitle_timing: expected === "single-word",
        style: {
          displayMode: expected === "single-word" ? "single-word" : "phrase",
        },
        cues: [{ text: "Good morning", startMs: 100, endMs: 800, captions }],
      });
      unmount();
    },
  );

  it("replaces stale word captions when applying a translated track", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:demo");
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          translationId: "translation-with-words",
          status: "queued",
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          status: "done",
          track: {
            id: "it",
            language: "it",
            cues: [
              {
                text: "Ciao mondo",
                startMs: 0,
                endMs: 1000,
                captions: [
                  { text: "Ciao", startMs: 0, endMs: 500 },
                  { text: "mondo", startMs: 500, endMs: 1000 },
                ],
              },
            ],
          },
        }),
      });
    vi.stubGlobal("fetch", fetchMock);
    render(
      <LocalEditorTab
        initialEditorState={{
          subtitleCues: [
            {
              id: "cue-1",
              type: "subtitle",
              label: "Hello world",
              text: "Hello world",
              startMs: 0,
              endMs: 1000,
              captions: [
                { text: "Hello", startMs: 0, endMs: 500 },
                { text: "world", startMs: 500, endMs: 1000 },
              ],
            },
          ],
          subtitleStyle: DEFAULT_SUBTITLE_STYLE,
          subtitleLanguage: "en",
          hook: null,
        }}
        initialStateKey="translation-with-words"
      />,
    );
    fireEvent.change(screen.getByLabelText(/upload video/i), {
      target: { files: [makeVideoFile()] },
    });
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /toggle subtitles settings/i }),
      ).toBeInTheDocument(),
    );
    fireEvent.click(
      screen.getByRole("button", { name: /toggle subtitles settings/i }),
    );
    fireEvent.change(screen.getByLabelText(/translation target language/i), {
      target: { value: "it" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: /translate subtitles/i }),
    );

    await waitFor(() => {
      const saved = JSON.parse(
        localStorage.getItem("openshorts_local_editor_state_v1"),
      );
      expect(saved.present.subtitleCues[0].captions).toEqual([
        { text: "Ciao", startMs: 0, endMs: 500 },
        { text: "mondo", startMs: 500, endMs: 1000 },
      ]);
      expect(saved.present.subtitleTimingMode).toBe("phrase");
    });
  });

  it("uses the current cue text in the preview when saved word captions are stale", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:demo");
    render(
      <LocalEditorTab
        initialEditorState={{
          subtitleCues: [
            {
              id: "cue-1",
              type: "subtitle",
              label: "Ciao mondo",
              text: "Ciao mondo",
              startMs: 0,
              endMs: 1000,
              captions: [
                { text: "Hello", startMs: 0, endMs: 500 },
                { text: "world", startMs: 500, endMs: 1000 },
              ],
            },
          ],
          subtitleStyle: DEFAULT_SUBTITLE_STYLE,
          subtitleLanguage: "it",
          useWordLevelSubtitleTiming: true,
          hook: null,
        }}
        initialStateKey="stale-preview-captions"
      />,
    );
    fireEvent.change(screen.getByLabelText(/upload video/i), {
      target: { files: [makeVideoFile()] },
    });

    await waitFor(() =>
      expect(
        within(screen.getByTestId("local-editor-player")).getByText("Ciao"),
      ).toBeInTheDocument(),
    );
    expect(
      within(screen.getByTestId("local-editor-player")).queryByText("Hello"),
    ).not.toBeInTheDocument();
  });

  it("asks before replacing existing subtitles during generation", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:demo");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(<LocalEditorTab />);
    fireEvent.change(screen.getByLabelText(/upload video/i), {
      target: { files: [makeVideoFile()] },
    });
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /toggle subtitles settings/i }),
      ).toBeInTheDocument(),
    );
    fireEvent.click(
      screen.getByRole("button", { name: /toggle subtitles settings/i }),
    );
    const subtitleFile = new File(["subtitle"], "captions.srt", {
      type: "application/x-subrip",
    });
    subtitleFile.text = async () =>
      "1\n00:00:00,000 --> 00:00:01,000\nExisting";
    fireEvent.change(screen.getByLabelText(/subtitle file/i), {
      target: { files: [subtitleFile] },
    });
    await waitFor(() =>
      expect(screen.getAllByText("Existing").length).toBeGreaterThan(0),
    );

    fireEvent.click(
      screen.getByRole("button", { name: /generate subtitles/i }),
    );
    expect(confirm).toHaveBeenCalledWith("Replace the current subtitle track?");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getAllByText("Existing").length).toBeGreaterThan(0);
  });

  it("keeps existing subtitles when generation fails", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:demo");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        json: async () => ({ detail: "Transcription unavailable" }),
      }),
    );
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<LocalEditorTab />);
    fireEvent.change(screen.getByLabelText(/upload video/i), {
      target: { files: [makeVideoFile()] },
    });
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /toggle subtitles settings/i }),
      ).toBeInTheDocument(),
    );
    fireEvent.click(
      screen.getByRole("button", { name: /toggle subtitles settings/i }),
    );
    const subtitleFile = new File(["subtitle"], "captions.srt", {
      type: "application/x-subrip",
    });
    subtitleFile.text = async () => "1\n00:00:00,000 --> 00:00:01,000\nKeep me";
    fireEvent.change(screen.getByLabelText(/subtitle file/i), {
      target: { files: [subtitleFile] },
    });
    await waitFor(() =>
      expect(screen.getAllByText("Keep me").length).toBeGreaterThan(0),
    );

    fireEvent.click(
      screen.getByRole("button", { name: /generate subtitles/i }),
    );
    await waitFor(() =>
      expect(screen.getByText("Transcription unavailable")).toBeInTheDocument(),
    );
    expect(screen.getAllByText("Keep me").length).toBeGreaterThan(0);
  });

  it("undoes an imported subtitle track as one action", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:demo");
    render(<LocalEditorTab />);
    fireEvent.change(screen.getByLabelText(/upload video/i), {
      target: { files: [makeVideoFile()] },
    });
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /toggle subtitles settings/i }),
      ).toBeInTheDocument(),
    );
    fireEvent.click(
      screen.getByRole("button", { name: /toggle subtitles settings/i }),
    );
    const subtitleFile = new File(["subtitle"], "captions.srt", {
      type: "application/x-subrip",
    });
    subtitleFile.text = async () => "1\n00:00:00,000 --> 00:00:01,000\nHello";
    fireEvent.change(screen.getByLabelText(/subtitle file/i), {
      target: { files: [subtitleFile] },
    });

    await waitFor(() =>
      expect(screen.getAllByText("Hello").length).toBeGreaterThan(0),
    );
    expect(
      screen.getByRole("button", { name: "Undo", exact: true }),
    ).not.toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Undo", exact: true }));
    expect(screen.queryByText("Hello")).not.toBeInTheDocument();
  });

  it("undoes the latest imported cue edit without removing the imported track", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:demo");
    render(<LocalEditorTab />);
    fireEvent.change(screen.getByLabelText(/upload video/i), {
      target: { files: [makeVideoFile()] },
    });
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /toggle subtitles settings/i }),
      ).toBeInTheDocument(),
    );
    fireEvent.click(
      screen.getByRole("button", { name: /toggle subtitles settings/i }),
    );
    const subtitleFile = new File(["subtitle"], "captions.srt", {
      type: "application/x-subrip",
    });
    subtitleFile.text = async () => "1\n00:00:00,000 --> 00:00:01,000\nHello";
    fireEvent.change(screen.getByLabelText(/subtitle file/i), {
      target: { files: [subtitleFile] },
    });

    await waitFor(() =>
      expect(screen.getAllByText("Hello").length).toBeGreaterThan(0),
    );
    fireEvent.click(screen.getByRole("tab", { name: "Timeline view" }));
    fireEvent.doubleClick(screen.getAllByRole("button", { name: "Hello" })[0]);
    fireEvent.change(screen.getByLabelText("Subtitle text"), {
      target: { value: "Changed" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save cue" }));
    fireEvent.keyDown(screen.getByTestId("local-editor-player"), {
      key: "z",
      ctrlKey: true,
    });
    fireEvent.doubleClick(screen.getAllByRole("button", { name: "Hello" })[0]);

    expect(screen.getByLabelText("Subtitle text")).toHaveValue("Hello");
    expect(screen.getAllByText("Hello").length).toBeGreaterThan(0);
  });

  it("uses editor history for Ctrl+Z while editing a cue", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:demo");
    render(<LocalEditorTab />);
    fireEvent.change(screen.getByLabelText(/upload video/i), {
      target: { files: [makeVideoFile()] },
    });
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /toggle subtitles settings/i }),
      ).toBeInTheDocument(),
    );
    fireEvent.click(
      screen.getByRole("button", { name: /toggle subtitles settings/i }),
    );
    const subtitleFile = new File(["subtitle"], "captions.srt", {
      type: "application/x-subrip",
    });
    subtitleFile.text = async () => "1\n00:00:00,000 --> 00:00:01,000\nHello";
    fireEvent.change(screen.getByLabelText(/subtitle file/i), {
      target: { files: [subtitleFile] },
    });

    await waitFor(() =>
      expect(screen.getAllByText("Hello").length).toBeGreaterThan(0),
    );
    fireEvent.click(screen.getByRole("tab", { name: "Timeline view" }));
    fireEvent.doubleClick(screen.getAllByRole("button", { name: "Hello" })[0]);
    fireEvent.change(screen.getByLabelText("Subtitle text"), {
      target: { value: "Changed" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save cue" }));
    fireEvent.keyDown(screen.getByTestId("local-editor-player"), {
      key: "z",
      ctrlKey: true,
    });
    fireEvent.doubleClick(screen.getAllByRole("button", { name: "Hello" })[0]);

    expect(screen.getByLabelText("Subtitle text")).toHaveValue("Hello");
  });

  it("keeps the last ten editor actions undoable", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:demo");
    render(<LocalEditorTab />);
    fireEvent.change(screen.getByLabelText(/upload video/i), {
      target: { files: [makeVideoFile()] },
    });
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /add cue to timeline/i }),
      ).toBeInTheDocument(),
    );

    for (let index = 0; index < 12; index += 1)
      fireEvent.click(
        screen.getByRole("button", { name: /add cue to timeline/i }),
      );
    for (let index = 0; index < 10; index += 1)
      fireEvent.click(
        screen.getByRole("button", { name: "Undo", exact: true }),
      );

    expect(
      screen.queryByRole("button", { name: "Undo", exact: true }),
    ).not.toBeInTheDocument();
    expect(
      screen.getAllByRole("button", { name: "Timeline cue" }),
    ).toHaveLength(2);
  });

  it("persists editor actions in local browser storage", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:demo");
    render(<LocalEditorTab />);
    fireEvent.change(screen.getByLabelText(/upload video/i), {
      target: { files: [makeVideoFile()] },
    });
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /add cue to timeline/i }),
      ).toBeInTheDocument(),
    );

    fireEvent.click(
      screen.getByRole("button", { name: /add cue to timeline/i }),
    );

    const saved = JSON.parse(
      localStorage.getItem("openshorts_local_editor_state_v1"),
    );
    expect(saved.present.subtitleCues).toHaveLength(1);
    expect(saved.past).toHaveLength(1);
  });

  it("restores saved editor actions after the component is mounted again", async () => {
    const restoredCue = {
      id: "restored",
      type: "subtitle",
      label: "Restored",
      text: "Restored",
      startMs: 0,
      endMs: 1000,
    };
    localStorage.setItem(
      "openshorts_local_editor_state_v1",
      JSON.stringify({
        past: [],
        present: {
          subtitleCues: [restoredCue],
          subtitleStyle: DEFAULT_SUBTITLE_STYLE,
          hook: null,
        },
        future: [],
      }),
    );
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:demo");
    render(<LocalEditorTab />);
    fireEvent.change(screen.getByLabelText(/upload video/i), {
      target: { files: [makeVideoFile()] },
    });

    await waitFor(() =>
      expect(screen.getAllByText("Restored").length).toBeGreaterThan(0),
    );
  });

  it("persists the final position of an imported cue after a timeline move", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:demo");
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      () => ({
        width: 1000,
        height: 100,
        top: 0,
        left: 0,
        right: 1000,
        bottom: 100,
      }),
    );
    render(<LocalEditorTab />);
    fireEvent.change(screen.getByLabelText(/upload video/i), {
      target: { files: [makeVideoFile()] },
    });
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /toggle subtitles settings/i }),
      ).toBeInTheDocument(),
    );
    fireEvent.click(
      screen.getByRole("button", { name: /toggle subtitles settings/i }),
    );
    const subtitleFile = new File(["subtitle"], "captions.srt", {
      type: "application/x-subrip",
    });
    subtitleFile.text = async () => "1\n00:00:00,000 --> 00:00:01,000\nHello";
    fireEvent.change(screen.getByLabelText(/subtitle file/i), {
      target: { files: [subtitleFile] },
    });
    await waitFor(() =>
      expect(screen.getAllByText("Hello").length).toBeGreaterThan(0),
    );
    fireEvent.click(screen.getByRole("tab", { name: "Timeline view" }));

    const cue = screen.getByRole("button", { name: "Hello" });
    act(() =>
      cue.dispatchEvent(
        new MouseEvent("pointerdown", { bubbles: true, clientX: 0 }),
      ),
    );
    act(() => {
      window.dispatchEvent(
        new MouseEvent("pointermove", { clientX: 200, bubbles: true }),
      );
      window.dispatchEvent(
        new MouseEvent("pointerup", { clientX: 200, bubbles: true }),
      );
    });

    await waitFor(() => {
      const saved = JSON.parse(
        localStorage.getItem("openshorts_local_editor_state_v1"),
      );
      expect(saved.present.subtitleCues[0].startMs).toBe(6000);
    });

    fireEvent.click(screen.getByRole("button", { name: "Undo", exact: true }));
    expect(screen.getByRole("button", { name: "Hello" })).toHaveStyle({
      left: "0%",
    });
    fireEvent.click(screen.getByRole("button", { name: "Redo", exact: true }));
    expect(screen.getByRole("button", { name: "Hello" })).toHaveStyle({
      left: "20%",
    });

    localStorage.removeItem("openshorts_local_editor_state_v1");
    window.dispatchEvent(new Event("pagehide"));
    const flushed = JSON.parse(
      localStorage.getItem("openshorts_local_editor_state_v1"),
    );
    expect(flushed.present.subtitleCues[0].startMs).toBe(6000);
  });

  it("records each imported cue timeline move as its own undoable action", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:demo");
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      () => ({
        width: 1000,
        height: 100,
        top: 0,
        left: 0,
        right: 1000,
        bottom: 100,
      }),
    );
    render(
      <StrictMode>
        <LocalEditorTab />
      </StrictMode>,
    );
    fireEvent.change(screen.getByLabelText(/upload video/i), {
      target: { files: [makeVideoFile()] },
    });
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /toggle subtitles settings/i }),
      ).toBeInTheDocument(),
    );
    fireEvent.click(
      screen.getByRole("button", { name: /toggle subtitles settings/i }),
    );
    const subtitleFile = new File(["subtitle"], "captions.srt", {
      type: "application/x-subrip",
    });
    subtitleFile.text = async () =>
      "1\n00:00:00,000 --> 00:00:01,000\nFirst\n\n2\n00:00:01,000 --> 00:00:02,000\nSecond";
    fireEvent.change(screen.getByLabelText(/subtitle file/i), {
      target: { files: [subtitleFile] },
    });
    await waitFor(() =>
      expect(screen.getAllByText("First").length).toBeGreaterThan(0),
    );
    fireEvent.click(screen.getByRole("tab", { name: "Timeline view" }));

    const dragCue = (name, clientX) => {
      const cue = screen.getByRole("button", { name });
      act(() => fireEvent.pointerDown(cue, { clientX: 0 }));
      act(() => {
        fireEvent.pointerMove(window, { clientX });
        fireEvent.pointerUp(window, { clientX });
      });
    };
    dragCue("First", 100);
    dragCue("Second", 200);

    await waitFor(() => {
      const saved = JSON.parse(
        localStorage.getItem("openshorts_local_editor_state_v1"),
      );
      expect(saved.past).toHaveLength(3);
    });
    fireEvent.click(screen.getByRole("button", { name: "Undo", exact: true }));
    expect(screen.getByRole("button", { name: "Second" })).toHaveStyle({
      left: "3.3333333333333335%",
    });
    fireEvent.click(screen.getByRole("button", { name: "Undo", exact: true }));
    expect(screen.getByRole("button", { name: "First" })).toHaveStyle({
      left: "0%",
    });
  });

  it("adds and edits a hook, then resets", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:demo");
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<LocalEditorTab />);
    fireEvent.change(screen.getByLabelText(/upload video/i), {
      target: { files: [makeVideoFile()] },
    });
    fireEvent.click(screen.getByRole("button", { name: /add viral hook/i }));
    fireEvent.change(screen.getByLabelText("Hook text", { exact: true }), {
      target: { value: "Watch this" },
    });
    expect(screen.getByLabelText("Hook text", { exact: true })).toHaveValue(
      "Watch this",
    );
    expect(screen.getByLabelText("Hook text", { exact: true }).tagName).toBe(
      "TEXTAREA",
    );
    expect(screen.getByText("Duration")).toBeInTheDocument();
    expect(
      screen.getAllByRole("button", { name: "Top" }).length,
    ).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Center" })).toBeInTheDocument();
    expect(
      screen.getAllByRole("button", { name: "Bottom" }).length,
    ).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Small" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Bounce" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /remove hook/i }));
    expect(screen.getByText(/add a hook/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    await waitFor(() =>
      expect(screen.queryByText("Viral Hook")).not.toBeInTheDocument(),
    );
  });

  it("creates subtitle cues and confirms cue removal", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:demo");
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(<LocalEditorTab />);
    fireEvent.change(screen.getByLabelText(/upload video/i), {
      target: { files: [makeVideoFile()] },
    });
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /add cue to timeline/i }),
      ).toBeInTheDocument(),
    );

    fireEvent.click(
      screen.getByRole("button", { name: /add cue to timeline/i }),
    );
    expect(screen.getByLabelText("Subtitle text")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /delete subtitle cue/i }),
    ).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "Remove selected cue" }),
    );
    expect(confirm).toHaveBeenCalledWith("Remove this subtitle cue?");
    expect(screen.getByLabelText("Subtitle text")).toBeInTheDocument();

    confirm.mockReturnValue(true);
    fireEvent.click(
      screen.getByRole("button", { name: "Remove selected cue" }),
    );
    expect(screen.queryByLabelText("Subtitle text")).not.toBeInTheDocument();
  });

  it("closes the subtitle cue modal after saving", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:demo");
    render(<LocalEditorTab />);
    fireEvent.change(screen.getByLabelText(/upload video/i), {
      target: { files: [makeVideoFile()] },
    });
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /add cue to timeline/i }),
      ).toBeInTheDocument(),
    );

    fireEvent.click(
      screen.getByRole("button", { name: /add cue to timeline/i }),
    );
    expect(screen.getByLabelText("Subtitle text")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save cue" }));

    await waitFor(() =>
      expect(screen.queryByLabelText("Subtitle text")).not.toBeInTheDocument(),
    );
  });

  it("undoes and redoes subtitle edits", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:demo");
    render(<LocalEditorTab />);
    fireEvent.change(screen.getByLabelText(/upload video/i), {
      target: { files: [makeVideoFile()] },
    });
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /add cue to timeline/i }),
      ).toBeInTheDocument(),
    );

    fireEvent.click(
      screen.getByRole("button", { name: /add cue to timeline/i }),
    );
    fireEvent.change(screen.getByLabelText("Subtitle text"), {
      target: { value: "Undo me" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save cue" }));
    fireEvent.click(screen.getByRole("button", { name: "Undo", exact: true }));
    fireEvent.doubleClick(screen.getByRole("button", { name: "Timeline cue" }));
    expect(screen.getByLabelText("Subtitle text")).toHaveValue("");
    fireEvent.click(screen.getByRole("button", { name: "Redo", exact: true }));
    fireEvent.doubleClick(screen.getByRole("button", { name: "Undo me" }));
    expect(screen.getByLabelText("Subtitle text")).toHaveValue("Undo me");
  });

  it("undoes a multi-step subtitle cue drag as one action", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:demo");
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      () => ({
        width: 1000,
        height: 100,
        top: 0,
        left: 0,
        right: 1000,
        bottom: 100,
      }),
    );
    render(<LocalEditorTab />);
    fireEvent.change(screen.getByLabelText(/upload video/i), {
      target: { files: [makeVideoFile()] },
    });
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /add cue to timeline/i }),
      ).toBeInTheDocument(),
    );

    fireEvent.click(
      screen.getByRole("button", { name: /add cue to timeline/i }),
    );
    const cue = screen.getByRole("button", { name: "Timeline cue" });
    act(() =>
      cue.dispatchEvent(
        new MouseEvent("pointerdown", { bubbles: true, clientX: 0 }),
      ),
    );
    act(() => {
      window.dispatchEvent(
        new MouseEvent("pointermove", { clientX: 100, bubbles: true }),
      );
      window.dispatchEvent(
        new MouseEvent("pointermove", { clientX: 200, bubbles: true }),
      );
      window.dispatchEvent(
        new MouseEvent("pointerup", { clientX: 200, bubbles: true }),
      );
    });
    expect(screen.getByRole("button", { name: "Timeline cue" })).toHaveStyle({
      left: "20%",
    });

    fireEvent.click(screen.getByRole("button", { name: "Undo", exact: true }));
    expect(screen.getByRole("button", { name: "Timeline cue" })).toHaveStyle({
      left: "0%",
    });
    fireEvent.click(screen.getByRole("button", { name: "Redo", exact: true }));
    expect(screen.getByRole("button", { name: "Timeline cue" })).toHaveStyle({
      left: "20%",
    });
  });

  it("exposes subtitle styling and removes the whole subtitle track", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:demo");
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<LocalEditorTab />);
    fireEvent.change(screen.getByLabelText(/upload video/i), {
      target: { files: [makeVideoFile()] },
    });
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /toggle subtitles settings/i }),
      ).toBeInTheDocument(),
    );
    fireEvent.click(
      screen.getByRole("button", { name: /toggle subtitles settings/i }),
    );
    const subtitleFile = new File(["subtitle"], "captions.srt", {
      type: "application/x-subrip",
    });
    subtitleFile.text = async () => "1\n00:00:00,000 --> 00:00:01,000\nHello";
    fireEvent.change(screen.getByLabelText(/subtitle file/i), {
      target: { files: [subtitleFile] },
    });
    await waitFor(() =>
      expect(screen.getAllByText("Hello").length).toBeGreaterThan(0),
    );
    fireEvent.click(screen.getByRole("tab", { name: "Timeline view" }));
    fireEvent.click(screen.getAllByRole("button", { name: "Hello" })[0]);
    expect(screen.getByLabelText("Subtitle font")).toBeInTheDocument();
    expect(screen.getByLabelText("Subtitle position")).toBeInTheDocument();
    expect(screen.getByLabelText("Subtitle font size")).toBeInTheDocument();
    expect(screen.getByLabelText("Subtitle text color")).toBeInTheDocument();
    expect(
      screen.getByLabelText("Subtitle highlight color"),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Subtitle outline width")).toBeInTheDocument();
    expect(screen.getByText("Text Color")).toBeInTheDocument();
    expect(screen.getByText("Highlight Color")).toBeInTheDocument();
    expect(screen.getByText("Border")).toBeInTheDocument();
    expect(screen.getByText("Background Box")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Top" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Middle" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Bottom" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Pop" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Remove Subtitles" }),
    ).toHaveClass("w-full");
    expect(
      screen.getByRole("button", { name: "Show background box" }),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Show background box" }),
    );
    expect(
      screen.getByLabelText("Subtitle background opacity"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Hide background box" }),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Hide background box" }),
    );
    expect(
      screen.getByRole("button", { name: "Show background box" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /remove subtitles/i }));
    expect(screen.queryByText("Hello")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /export subtitles/i }),
    ).not.toBeInTheDocument();
  });

  it("saves a named project and auto-saves later edits", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:demo");
    render(<LocalEditorTab />);
    fireEvent.change(screen.getByLabelText(/upload video/i), {
      target: { files: [makeVideoFile()] },
    });
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /save project/i }),
      ).toBeInTheDocument(),
    );

    fireEvent.click(screen.getByRole("button", { name: /save project/i }));
    const saveDialog = screen.getByRole("dialog", { name: /save project/i });
    expect(saveDialog).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Project name"), {
      target: { value: "Demo project" },
    });
    fireEvent.click(
      within(saveDialog).getByRole("button", { name: /^save project$/i }),
    );
    await waitFor(async () =>
      expect(
        (await listStoredProjects()).map((project) => project.name),
      ).toEqual(["Demo project"]),
    );

    fireEvent.click(
      screen.getByRole("button", { name: /add cue to timeline/i }),
    );
    await waitFor(
      async () =>
        expect(
          (await listStoredProjects())[0].history.present.subtitleCues,
        ).toHaveLength(1),
      { timeout: 1500 },
    );
  });

  it("opens another project and requires confirmation before deleting it", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:project");
    const other = await createStoredProject({
      name: "Other project",
      history: {
        past: [],
        present: {
          subtitleCues: [],
          subtitleStyle: DEFAULT_SUBTITLE_STYLE,
          subtitleLanguage: "en",
          hook: null,
        },
        future: [],
      },
      file: new File(["other"], "other.mp4", { type: "video/mp4" }),
    });
    render(<LocalEditorTab />);

    fireEvent.click(screen.getByRole("button", { name: /^Projects$/i }));
    await waitFor(() =>
      expect(
        screen.getByRole("dialog", { name: /saved projects/i }),
      ).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Open Other project" }));
    await waitFor(() =>
      expect(screen.getByText(/other\.mp4/)).toBeInTheDocument(),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: /saved projects/i }),
      ).not.toBeInTheDocument(),
    );

    fireEvent.click(screen.getByRole("button", { name: /^Projects$/i }));
    const projectsDialog = await screen.findByRole("dialog", {
      name: /saved projects/i,
    });
    const deleteOtherProject = await within(projectsDialog).findByRole(
      "button",
      { name: "Delete Other project" },
    );
    vi.spyOn(window, "confirm").mockReturnValue(false);
    fireEvent.click(deleteOtherProject);
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Open Other project" }),
      ).toBeInTheDocument(),
    );

    window.confirm.mockReturnValue(true);
    fireEvent.click(
      await within(
        screen.getByRole("dialog", { name: /saved projects/i }),
      ).findByRole("button", { name: "Delete Other project" }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Open Other project" }),
      ).not.toBeInTheDocument(),
    );
    expect(
      (await listStoredProjects()).find((project) => project.id === other.id),
    ).toBeUndefined();
  });
});
