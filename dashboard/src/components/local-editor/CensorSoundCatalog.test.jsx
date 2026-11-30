import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import CensorSoundCatalog from "./CensorSoundCatalog";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("censor sound catalog", () => {
  it("lets the user choose a sound from a dropdown and preview it", () => {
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

    const { rerender } = render(
      <CensorSoundCatalog value="bleep" onChange={onChange} />,
    );

    const soundSelect = screen.getByRole("combobox", { name: "Censor sound" });
    expect(soundSelect.value).toBe("bleep");
    expect(screen.getByRole("option", { name: "Rizz sound" }).value).toBe(
      "rizz",
    );

    fireEvent.change(soundSelect, { target: { value: "boing" } });
    expect(onChange).toHaveBeenCalledWith("boing");

    rerender(<CensorSoundCatalog value="boing" onChange={onChange} />);
    expect(screen.getByText("A playful springy boing.")).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "Preview Comic boing" }),
    );
    expect(Audio).toHaveBeenCalledWith("/sounds/censor-boing.wav");
    expect(play).toHaveBeenCalledOnce();

    fireEvent.change(soundSelect, { target: { value: "rizz" } });
    rerender(<CensorSoundCatalog value="rizz" onChange={onChange} />);
    expect(screen.getByText("A playful viral sound effect.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Preview Rizz sound" }));
    expect(Audio).toHaveBeenCalledWith("/sounds/censor-rizz.wav");
    expect(play).toHaveBeenCalledTimes(2);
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

  it("stops the active preview when the selected sound changes", () => {
    const pause = vi.fn();
    vi.stubGlobal(
      "Audio",
      vi.fn().mockImplementation(() => ({
        currentTime: 0,
        onended: null,
        pause,
        play: vi.fn().mockResolvedValue(undefined),
      })),
    );

    render(<CensorSoundCatalog value="bleep" onChange={vi.fn()} />);
    fireEvent.click(
      screen.getByRole("button", { name: "Preview Classic bleep" }),
    );
    fireEvent.change(screen.getByRole("combobox", { name: "Censor sound" }), {
      target: { value: "boing" },
    });

    expect(pause).toHaveBeenCalledOnce();
  });
});
