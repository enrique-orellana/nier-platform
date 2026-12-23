import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import EditorActionToolbar from "./EditorActionToolbar";

describe("EditorActionToolbar", () => {
  it("exposes every card workflow inside the editor", () => {
    const actions = Object.fromEntries(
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
    render(<EditorActionToolbar {...actions} />);

    expect(
      screen.getByRole("region", { name: "Editor actions" }),
    ).toBeInTheDocument();
    [
      "Auto Edit",
      "Convert to Native Short",
      "Subtitles",
      "Viral Hook",
      "Dub Voice",
      "Post",
      "Download",
    ].forEach((label) =>
      fireEvent.click(screen.getByRole("button", { name: label })),
    );
    Object.values(actions).forEach((action) =>
      expect(action).toHaveBeenCalledOnce(),
    );
  });

  it("offers a clean download only when the clip has a source URL", () => {
    const { rerender } = render(<EditorActionToolbar />);
    const name = "Download clean clip";
    expect(screen.queryByRole("link", { name })).toBeNull();
    const url = "/api/projects/example/clips/0/clean.mp4";
    rerender(<EditorActionToolbar cleanClipUrl={url} />);
    const link = screen.getByRole("link", { name });
    expect(link).toHaveAttribute("href", url);
    expect(link).toHaveAttribute("download");
  });

  it("renders as a compact Actions inspector card", () => {
    render(
      <EditorActionToolbar
        onAutoEdit={vi.fn()}
        onConvertNativeShort={vi.fn()}
        onSubtitles={vi.fn()}
        onViralHook={vi.fn()}
        onDubVoice={vi.fn()}
        onPost={vi.fn()}
        onDownload={vi.fn()}
      />,
    );

    const region = screen.getByRole("region", { name: "Editor actions" });
    expect(
      screen.getByRole("heading", { name: "Actions" }),
    ).toBeInTheDocument();
    expect(region).toHaveClass("rounded-lg", "border", "p-4");
    expect(region).not.toHaveClass("fixed", "top-[4.5rem]", "z-[70]");
  });

  it("disables a workflow while it is processing", () => {
    render(
      <EditorActionToolbar
        onAutoEdit={vi.fn()}
        isEditing
        onConvertNativeShort={vi.fn()}
        onSubtitles={vi.fn()}
        onViralHook={vi.fn()}
        onDubVoice={vi.fn()}
        onPost={vi.fn()}
        onDownload={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: /editing/i })).toBeDisabled();
  });
});
