import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import CardActions from "./CardActions";

describe("ResultCard timeline action", () => {
  it("opens the supplied editor instead of the legacy local editor", () => {
    const onOpenTimeline = vi.fn();
    const setShowClipEditor = vi.fn();

    render(
      <CardActions
        onOpenTimeline={onOpenTimeline}
        setShowClipEditor={setShowClipEditor}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Edit Timeline" }));

    expect(onOpenTimeline).toHaveBeenCalledOnce();
    expect(setShowClipEditor).not.toHaveBeenCalled();
  });
});
