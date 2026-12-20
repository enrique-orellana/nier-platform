import React from "react";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SourceTranscriptEditor from "./SourceTranscriptEditor";

vi.mock("../local-editor/LocalEditorTab", () => ({
  default: ({
    activeSubtitleTrackId,
    initialEditorState,
    onStateChange,
    onSubtitleTrackChange,
    headerActions,
  }) => (
    <div>
      <output data-testid="active-track">{activeSubtitleTrackId}</output>
      <output data-testid="timing-source">
        {initialEditorState?.subtitleCues?.[0]?.captionTimingSource || "none"}
      </output>
      <button
        type="button"
        onClick={() => onSubtitleTrackChange("translation-it")}
      >
        Select Italian translation
      </button>
      <button
        type="button"
        onClick={() =>
          onStateChange({
            subtitleLanguage: "it",
            subtitleCues: [
              {
                id: "cue-1",
                text: "Ciao",
                startMs: 0,
                endMs: 1000,
                captions: [{ text: "Ciao", startMs: 0, endMs: 250 }],
                captionTimingSource: "manual",
              },
            ],
            subtitleStyle: {},
            subtitleReactions: [],
            useWordLevelSubtitleTiming: true,
          })
        }
      >
        Change source cue timing
      </button>
      {headerActions}
    </div>
  ),
}));

vi.mock("../../lib/videoUrls", () => ({
  useRenewableMediaUrl: () => ({ url: "http://localhost/source.mp4" }),
}));

const sourcePayload = {
  source_video_url: "/source.mp4",
  transcript: {
    language: "it",
    segments: [{ start: 0, end: 1, text: "Ciao" }],
  },
  subtitle_tracks: [
    {
      id: "original",
      language: "it",
      origin: "original",
      cues: [{ text: "Ciao", startMs: 0, endMs: 1000 }],
    },
    {
      id: "translation-it",
      language: "en",
      origin: "translation",
      label: "English translation",
      cues: [
        {
          text: "Hello",
          startMs: 0,
          endMs: 1000,
          captions: [{ text: "Hello", startMs: 0, endMs: 250 }],
          captionTimingSource: "manual",
        },
      ],
    },
  ],
};

const mockFetch = () => {
  globalThis.fetch = vi.fn((input) => {
    const url = String(input);
    const payload = url.includes("/source-transcript")
      ? sourcePayload
      : { clips: [] };
    return Promise.resolve({ ok: true, json: () => Promise.resolve(payload) });
  });
};

describe("SourceTranscriptEditor active subtitle track", () => {
  beforeEach(() => {
    localStorage.clear();
    mockFetch();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("uses only the editor toolbar once the master loads", async () => {
    render(<SourceTranscriptEditor projectId="project-1" onClose={vi.fn()} />);
    expect(screen.getByLabelText("Close full source editor")).toBeVisible();
    await screen.findByTestId("active-track");
    expect(screen.queryByText(/Full source video/)).toBeNull();
    expect(screen.queryByLabelText("Close full source editor")).toBeNull();
    expect(screen.getByText("Save subtitle tracks")).toBeVisible();
  });

  it("keeps a close action when the master fails to load", async () => {
    globalThis.fetch.mockRejectedValue(new Error("Source unavailable"));
    const onClose = vi.fn();
    render(<SourceTranscriptEditor projectId="project-1" onClose={onClose} />);
    await screen.findByRole("alert");
    expect(screen.getAllByText("Source unavailable")).toHaveLength(1);
    fireEvent.click(screen.getByLabelText("Close full source editor"));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("restores the selected translation after the editor remounts", async () => {
    const firstMount = render(
      <SourceTranscriptEditor projectId="project-1" onClose={vi.fn()} />,
    );
    expect(await screen.findByTestId("active-track")).toHaveTextContent(
      "original",
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Select Italian translation" }),
    );
    expect(screen.getByTestId("active-track")).toHaveTextContent(
      "translation-it",
    );
    firstMount.unmount();

    render(<SourceTranscriptEditor projectId="project-1" onClose={vi.fn()} />);

    expect(await screen.findByTestId("active-track")).toHaveTextContent(
      "translation-it",
    );
  });

  it("preserves word timing source metadata when switching subtitle tracks", async () => {
    render(<SourceTranscriptEditor projectId="project-1" onClose={vi.fn()} />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Select Italian translation" }),
    );

    expect(screen.getByTestId("timing-source")).toHaveTextContent("manual");
  });

  it("saves the original language and text when filling an empty visual master", async () => {
    globalThis.fetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        ...sourcePayload,
        transcript: { language: "und", segments: [], text: "" },
        subtitle_tracks: [],
      }),
    });
    render(<SourceTranscriptEditor projectId="empty" onClose={vi.fn()} />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Change source cue timing" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Save subtitle tracks" }),
    );
    await waitFor(() =>
      expect(
        globalThis.fetch.mock.calls.some(([, o]) => o?.method === "PATCH"),
      ).toBe(true),
    );
    const [, request] = globalThis.fetch.mock.calls.find(
      ([, o]) => o?.method === "PATCH",
    );
    expect(await screen.findByRole("button", { name: "Saved" })).toBeDisabled();
    expect(JSON.parse(request.body).transcript).toMatchObject({
      language: "it",
      text: "Ciao",
      segments: [expect.objectContaining({ text: "Ciao" })],
    });
  });

  it("saves cue timing source metadata with source subtitle tracks", async () => {
    render(<SourceTranscriptEditor projectId="project-1" onClose={vi.fn()} />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Change source cue timing" }),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Save subtitle tracks" }),
    );

    await waitFor(() =>
      expect(globalThis.fetch).toHaveBeenCalledWith(
        expect.stringContaining("/api/projects/project-1/source-transcript"),
        expect.objectContaining({ method: "PATCH" }),
      ),
    );
    const [, request] = globalThis.fetch.mock.calls.find(
      ([, options]) => options?.method === "PATCH",
    );
    const originalTrack = JSON.parse(request.body).subtitle_tracks.find(
      (track) => track.id === "original",
    );
    expect(originalTrack.cues[0]).toMatchObject({
      captions: [{ text: "Ciao", startMs: 0, endMs: 250 }],
      captionTimingSource: "manual",
    });
  });
});
