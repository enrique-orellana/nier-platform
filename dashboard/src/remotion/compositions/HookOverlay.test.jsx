import React from "react";
import { HookText } from "./HookText";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const frameState = vi.hoisted(() => ({ value: 0 }));

it("keeps emoji clusters together and preserves text, spaces and line breaks", () => {
  const text = "A 1! 👩🏽‍💻\n🇮🇹❤️ 2️⃣ B";
  const { container } = render(<HookText text={text} />);
  expect(container.textContent).toBe(text);
  expect(
    Array.from(container.querySelectorAll("span"), (el) => el.textContent),
  ).toEqual(["👩🏽‍💻", "🇮🇹", "❤️", "2️⃣"]);
});

vi.mock("remotion", () => ({
  AbsoluteFill: ({ children, ...props }) => (
    <div data-testid="hook-overlay-root" {...props}>
      {children}
    </div>
  ),
  Sequence: ({ children }) => <div>{children}</div>,
  interpolate: vi.fn(),
  spring: vi.fn(),
  staticFile: (file) => `/${file}`,
  useCurrentFrame: () => frameState.value,
  useVideoConfig: () => ({ fps: 30, width: 360, height: 100 }),
}));

import { HookOverlay } from "./HookOverlay";

describe("HookOverlay visual contract", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    frameState.value = 0;
  });

  it.each([
    [29, false],
    [30, true],
    [89, true],
    [90, false],
  ])(
    "is visible only between its start and end frames (frame %i)",
    (frame, visible) => {
      frameState.value = frame;
      const { queryByText } = render(
        <HookOverlay
          config={{
            text: "Timed hook",
            position: "top",
            size: "M",
            entranceAnimation: "none",
            displayDurationSec: 2,
            startMs: 1000,
            endMs: 3000,
          }}
        />,
      );

      if (visible) expect(screen.getByText("Timed hook")).toBeInTheDocument();
      else expect(queryByText("Timed hook")).not.toBeInTheDocument();
    },
  );

  it("uses the configured duration when the hook has no end time", () => {
    frameState.value = 90;
    const { queryByText } = render(
      <HookOverlay
        config={{
          text: "Duration fallback",
          position: "top",
          size: "M",
          entranceAnimation: "none",
          displayDurationSec: 2,
          startMs: 1000,
          endMs: null,
        }}
      />,
    );

    expect(queryByText("Duration fallback")).not.toBeInTheDocument();
  });

  it("uses the preview timeline clock when Remotion's frame is behind", () => {
    frameState.value = 0;
    const { queryByText } = render(
      <HookOverlay
        config={{
          text: "Clocked hook",
          position: "top",
          size: "M",
          entranceAnimation: "none",
          displayDurationSec: 3,
          startMs: 0,
          endMs: 3000,
        }}
        previewTimeMs={3500}
      />,
    );

    expect(queryByText("Clocked hook")).not.toBeInTheDocument();
  });

  it("keeps the preview hook visible when its shared clock is in range", () => {
    frameState.value = 120;
    render(
      <HookOverlay
        config={{
          text: "Clocked hook",
          position: "top",
          size: "M",
          entranceAnimation: "none",
          displayDurationSec: 3,
          startMs: 0,
          endMs: 3000,
        }}
        previewTimeMs={2500}
      />,
    );

    expect(screen.getByText("Clocked hook")).toBeInTheDocument();
  });

  it("keeps the full-screen hook layer from intercepting editor input", () => {
    render(
      <HookOverlay
        config={{
          text: "Watch this",
          position: "top",
          size: "M",
          entranceAnimation: "none",
          displayDurationSec: 2,
        }}
      />,
    );

    expect(screen.getByTestId("hook-overlay-root")).toHaveStyle({
      pointerEvents: "none",
    });
  });

  it("renders the same editable hook appearance used by the local preview", () => {
    render(
      <HookOverlay
        config={{
          text: "Therapy Session Gone Wrong? 😱",
          position: "top",
          size: "M",
          entranceAnimation: "none",
          displayDurationSec: 2,
          startMs: 0,
          endMs: 2000,
          color: "#ffffff",
          background: "#111111",
          fontSize: 48,
          fontFamily: "Arial, Helvetica, sans-serif",
        }}
      />,
    );

    const face = screen.getByText("\u{1F631}");
    expect(face.style.fontFamily).toContain("Segoe UI Emoji");
    expect(face.style.fontWeight).toBe("400");
    const text = face.parentElement;
    expect(text.textContent).toBe("Therapy Session Gone Wrong? \u{1F631}");
    const box = text.parentElement;
    expect(box).toHaveStyle({
      color: "#ffffff",
      backgroundColor: "#111111",
      fontFamily:
        "Arial, Helvetica, OpenShortsSans, 'Apple Color Emoji', 'Segoe UI Emoji', 'Noto Color Emoji', sans-serif",
      fontSize: "18.46153846153846px",
    });
  });

  it("preserves explicit line breaks in the hook preview", () => {
    render(
      <HookOverlay
        config={{
          text: "First line\nSecond line",
          position: "top",
          size: "M",
          entranceAnimation: "none",
          displayDurationSec: 2,
        }}
      />,
    );

    const text = screen.getByText(
      (_, element) =>
        element?.tagName === "SPAN" &&
        element.textContent === "First line\nSecond line",
    );
    expect(text.parentElement).toHaveStyle({ whiteSpace: "pre-wrap" });
  });

  it("renders Streamer Stack hooks across the selected facecam boundary", () => {
    render(
      <HookOverlay
        config={{
          text: "Watch this",
          position: "top",
          size: "M",
          entranceAnimation: "none",
          displayDurationSec: 2,
          layoutFormat: "streamer_stack",
          facecamSize: "large",
        }}
      />,
    );

    const text = screen.getByText("Watch this");
    const box = text.parentElement;
    const container = box.parentElement;
    expect(box.style.color).toBe("rgb(255, 232, 64)");
    expect(box.style.backgroundColor).toBe("transparent");
    expect(box.style.getPropertyValue("-webkit-text-stroke")).toBe(
      "2px #000000",
    );
    expect(container).toHaveStyle({
      top: "46%",
      transform: "translate(-50%, -50%)",
    });
  });

  it("renders custom hooks at their pixel coordinates", () => {
    render(
      <HookOverlay
        config={{
          text: "Move me",
          position: "custom",
          positionX: 90,
          positionY: 20,
          size: "M",
          entranceAnimation: "none",
          displayDurationSec: 2,
          startMs: 0,
          endMs: 2000,
        }}
      />,
    );

    const container = screen.getByText("Move me").parentElement.parentElement;
    expect(container).toHaveStyle({
      left: "25%",
      top: "20%",
      transform: "translate(-50%, -50%)",
    });
  });

  it("renders each non-empty headline line as its own card", () => {
    render(
      <HookOverlay
        config={{
          text: "First line\n\nSecond line",
          position: "top",
          size: "M",
          entranceAnimation: "none",
          displayDurationSec: 2,
          boxStyle: "headline_cards",
          color: "#123456",
          background: "#fedcba",
          fontFamily: "Impact",
          fontSize: 52,
        }}
      />,
    );

    const first = screen.getByText("First line");
    const second = screen.getByText("Second line");
    expect(first.parentElement).toHaveStyle({
      color: "#123456",
      backgroundColor: "#fedcba",
      fontFamily:
        "Impact, 'Apple Color Emoji', 'Segoe UI Emoji', 'Noto Color Emoji'",
    });
    expect(parseFloat(first.parentElement.style.borderRadius)).toBe(4);
    expect(first.parentElement).toHaveStyle({
      borderRadius: "4px 4px 0px 0px",
      marginTop: "0px",
    });
    expect(second.parentElement).toHaveStyle({
      borderRadius: "0px 0px 4px 4px",
      marginTop: "-4px",
    });
    expect(first.parentElement.parentElement).toHaveStyle({
      display: "flex",
      flexDirection: "column",
      gap: "0px",
    });
  });
});
