import React from "react";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import ResultCard from "./ResultCard";

const testDoubles = vi.hoisted(() => ({
  webcamSelectorProps: vi.fn(),
  gameplaySelectorProps: vi.fn(),
  fullScreenEditorProps: vi.fn(),
  editorSession: null,
}));

vi.mock("./ResultCard/CardActions", () => ({
  default: ({ setShowClipEditor }) => (
    <button type="button" onClick={() => setShowClipEditor(true)}>
      Edit Timeline
    </button>
  ),
}));

vi.mock("./editor/FullScreenEditor", () => {
  function MockFullScreenEditor(props) {
    testDoubles.fullScreenEditorProps(props);
    const { isOpen, onSessionReady, onClose, onClipInfoChange } = props;
    React.useEffect(() => {
      if (isOpen && testDoubles.editorSession)
        onSessionReady?.(testDoubles.editorSession);
    }, [isOpen, onSessionReady]);
    return isOpen ? (
      <div data-testid="full-screen-editor" data-local-editor="true">
        <button type="button" onClick={onClose}>
          Close editor
        </button>
        <button
          type="button"
          onClick={() =>
            onClipInfoChange?.({
              video_title_for_youtube_short: "Regenerated title",
              video_description_for_tiktok: "Regenerated TikTok caption",
              video_description_for_instagram: "Regenerated Instagram caption",
              viral_hook_text: "Regenerated hook",
            })
          }
        >
          Regenerate clip information
        </button>
      </div>
    ) : null;
  }

  return { default: MockFullScreenEditor };
});

vi.mock("./ResultCard/VideoPreview", () => ({ default: () => null }));
vi.mock("./ResultCard/WebcamRegionSelector", () => ({
  default: (props) => {
    testDoubles.webcamSelectorProps(props);
    return <div data-testid="webcam-region-selector" />;
  },
}));
vi.mock("./ResultCard/GameplayRegionSelector", () => ({
  default: (props) => {
    testDoubles.gameplaySelectorProps(props);
    return <div data-testid="gameplay-region-selector" />;
  },
}));
vi.mock("./ResultCard/Standard916Preview", () => ({ default: () => null }));
vi.mock("./ResultCard/CardContent", () => ({ default: () => null }));
vi.mock("./ResultCard/PostModal", () => ({ default: () => null }));
vi.mock("./ResultCard/ClipSourceRangeEditor", () => ({ default: () => null }));
vi.mock("./ResultCard/SubtitleDetailsModal", () => ({ default: () => null }));
vi.mock("./HookModal", () => ({ default: () => null }));
vi.mock("./SubtitleModal", () => ({ default: () => null }));
vi.mock("./TranslateModal", () => ({ default: () => null }));
vi.mock("./ClipWorkflowStatus", () => ({ default: () => null }));
vi.mock("./ClipRenderControls", () => ({
  default: ({ onSelectWebcamRegion, onSelectGameplayRegion }) => (
    <>
      <button type="button" onClick={onSelectWebcamRegion}>
        Select Webcam Area
      </button>
      <button type="button" onClick={onSelectGameplayRegion}>
        Edit Gameplay Area
      </button>
    </>
  ),
}));

describe("ResultCard editor lifecycle", () => {
  afterEach(() => {
    vi.clearAllMocks();
    testDoubles.editorSession = null;
  });

  it("opens the editor and uses its versioned native-short conversion", async () => {
    const convertToNativeShort = vi.fn().mockResolvedValue("/videos/short.mp4");
    const exportVersion = vi.fn();
    testDoubles.editorSession = { convertToNativeShort, export: exportVersion };

    render(
      <ResultCard
        clip={{ video_url: "/videos/clip.mp4", title: "Clip" }}
        index={0}
        jobId="job-1"
      />,
    );

    const editorProps = testDoubles.fullScreenEditorProps.mock.lastCall[0];
    await act(async () => editorProps.editorActions.onConvertNativeShort());

    await waitFor(() => expect(convertToNativeShort).toHaveBeenCalledTimes(1));
    expect(exportVersion).not.toHaveBeenCalled();
  });

  it("does not fall back to an unversioned export when conversion is unavailable", async () => {
    const exportVersion = vi.fn();
    testDoubles.editorSession = { export: exportVersion };

    render(
      <ResultCard
        clip={{ video_url: "/videos/clip.mp4", title: "Clip" }}
        index={0}
        jobId="job-1"
        editorOpen
      />,
    );

    const editorProps = testDoubles.fullScreenEditorProps.mock.lastCall[0];
    await act(async () => editorProps.editorActions.onConvertNativeShort());

    expect(exportVersion).not.toHaveBeenCalled();
  });

  it("clears card-local editor state before invoking the external close callback", () => {
    const onEditorClose = vi.fn();

    render(
      <ResultCard
        clip={{ video_url: "/videos/clip.mp4", title: "Clip" }}
        index={0}
        jobId="job-1"
        onEditorClose={onEditorClose}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Clip Controls & Actions" }),
    );
    fireEvent.click(
      screen.getAllByRole("button", { name: "Edit Timeline" }).at(-1),
    );
    expect(screen.getByTestId("full-screen-editor")).toBeInTheDocument();
    expect(screen.getByTestId("full-screen-editor")).toHaveAttribute(
      "data-local-editor",
      "true",
    );

    fireEvent.click(screen.getByRole("button", { name: "Close editor" }));

    expect(onEditorClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("full-screen-editor")).not.toBeInTheDocument();
  });

  it("passes the master duration into the timeline editor metadata panel", () => {
    render(
      <ResultCard
        clip={{ video_url: "/videos/clip.mp4", title: "Clip" }}
        index={0}
        jobId="job-1"
        masterDuration={3577}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Clip Controls & Actions" }),
    );
    fireEvent.click(
      screen.getAllByRole("button", { name: "Edit Timeline" }).at(-1),
    );

    expect(testDoubles.fullScreenEditorProps).toHaveBeenLastCalledWith(
      expect.objectContaining({ masterDuration: 3577 }),
    );
  });

  it("leaves an unsaved webcam size for the selector default", () => {
    render(
      <ResultCard
        clip={{
          video_url: "/videos/clip.mp4",
          title: "Clip",
          layout_format: "streamer_stack",
        }}
        index={0}
        jobId="job-1"
        renderStatus="found"
        onRenderClip={vi.fn()}
        onSaveWebcamRegion={vi.fn()}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Clip Controls & Actions" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Select Webcam Area" }));

    expect(testDoubles.webcamSelectorProps).toHaveBeenLastCalledWith(
      expect.objectContaining({ initialFacecamSize: undefined }),
    );
  });

  it("uses the master source for gameplay selection after a render", async () => {
    const masterUrl = "https://s3.test/job/master/source.mp4";
    render(
      <ResultCard
        clip={{
          source_video_url:
            "https://s3.test/job/clips/render-1/source_clip_1.mp4",
          original_video_url: masterUrl,
          video_url: "https://s3.test/job/clips/render-1/source_clip_1.mp4",
          layout_format: "streamer_stack",
          gameplay_region: { x: 0, y: 0, width: 1, height: 1 },
        }}
        index={0}
        jobId="job-1"
        renderStatus="ready"
        onRenderClip={vi.fn()}
        onSaveGameplayRegion={vi.fn()}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Clip Controls & Actions" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Edit Gameplay Area" }));

    await waitFor(() =>
      expect(testDoubles.gameplaySelectorProps).toHaveBeenLastCalledWith(
        expect.objectContaining({ videoUrl: masterUrl }),
      ),
    );
  });

  it("keeps regenerated clip information available to the card", () => {
    render(
      <ResultCard
        clip={{ video_url: "/videos/clip.mp4", title: "Clip" }}
        index={0}
        jobId="job-1"
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Clip Controls & Actions" }),
    );
    fireEvent.click(
      screen.getAllByRole("button", { name: "Edit Timeline" }).at(-1),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Regenerate clip information" }),
    );

    const latestProps = testDoubles.fullScreenEditorProps.mock.calls.at(-1)[0];
    expect(latestProps.clip).toMatchObject({
      video_title_for_youtube_short: "Regenerated title",
      video_description_for_tiktok: "Regenerated TikTok caption",
      video_description_for_instagram: "Regenerated Instagram caption",
      viral_hook_text: "Regenerated hook",
    });
  });
});
