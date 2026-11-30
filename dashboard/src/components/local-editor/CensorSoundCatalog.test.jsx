import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import CensorSoundCatalog from "./CensorSoundCatalog";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("censor sound catalog", () => {
  it("shows selectable sounds with individual previews", () => {
    const onChange = vi.fn();
    const play = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal(
      "Audio",
      vi.fn().mockImplementation((src) => ({
        src,
        currentTime: 0,
        onended: null,
        pause: vi.fn(),
        play,
      })),
    );

    render(<CensorSoundCatalog value="bleep" onChange={onChange} />);

    expect(
      screen.getByRole("radiogroup", { name: "Censor sound catalog" }),
    ).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Classic bleep" }).checked).toBe(
      true,
    );
    expect(screen.getByText("A quick electronic beep.")).toBeTruthy();
    expect(screen.getByText("A playful springy boing.")).toBeTruthy();

    fireEvent.click(screen.getByRole("radio", { name: "Comic boing" }));
    expect(onChange).toHaveBeenCalledWith("boing");

    fireEvent.click(
      screen.getByRole("button", { name: "Preview Comic boing" }),
    );
    expect(Audio).toHaveBeenCalledWith("/sounds/censor-boing.wav");
    expect(play).toHaveBeenCalledOnce();
  });

  it("stops an active preview when its button is clicked again", () => {
    const pause = vi.fn();
    const play = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal(
      "Audio",
      vi.fn().mockImplementation(() => ({
        currentTime: 0,
        onended: null,
        pause,
        play,
      })),
    );

    render(<CensorSoundCatalog value="bleep" onChange={vi.fn()} />);

    fireEvent.click(
      screen.getByRole("button", { name: "Preview Classic bleep" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Stop Classic bleep" }));

    expect(pause).toHaveBeenCalledOnce();
  });
});
