import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { desktopRequest } from "../desktop";
import DesktopServices from "./DesktopServices";

vi.mock("../desktop", () => ({ desktopRequest: vi.fn() }));

afterEach(() => vi.resetAllMocks());

const sample = {
  required: { database: true, editor: true, renderer: false },
  whisper: { state: "off" },
  yamnet: { state: "busy", memory: 505 },
  ollama: { state: "external" },
};

describe("Desktop services", () => {
  it("locks core services, external servers and active jobs", async () => {
    desktopRequest.mockResolvedValue(sample);
    render(<DesktopServices />);
    expect(
      await screen.findByRole("button", { name: "Start Whisper" }),
    ).toBeEnabled();
    expect(screen.getByRole("button", { name: "Stop YAMNet" })).toBeDisabled();
    expect(screen.getByText("External")).toBeInTheDocument();
    expect(screen.getByText("505 MiB")).toBeInTheDocument();
    expect(screen.getAllByRole("button")).toHaveLength(2);
    expect(screen.getByText("PostgreSQL")).toBeInTheDocument();
    expect(screen.getAllByText("Ready")).toHaveLength(2);
    expect(screen.getByText("Unavailable")).toBeInTheDocument();
  });

  it("stops one audio worker without changing the others", async () => {
    const active = { ...sample, whisper: { state: "ready", remaining: 85 } };
    desktopRequest
      .mockResolvedValueOnce(active)
      .mockResolvedValueOnce(sample.whisper)
      .mockResolvedValue(sample);
    render(<DesktopServices />);
    expect(
      await screen.findByText("Stops in 1m 25s if idle."),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Stop Whisper" }));
    expect(
      await screen.findByRole("button", { name: "Start Whisper" }),
    ).toBeEnabled();
    expect(desktopRequest).toHaveBeenCalledWith(
      "services/whisper/stop",
      expect.objectContaining({ method: "POST" }),
    );
    expect(screen.getByRole("button", { name: "Stop YAMNet" })).toBeDisabled();
  });

  it("reports a rejected action and refreshes the authoritative state", async () => {
    desktopRequest
      .mockResolvedValueOnce(sample)
      .mockRejectedValueOnce(new Error("Service unavailable"))
      .mockResolvedValue(sample);
    render(<DesktopServices />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Start Whisper" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Service unavailable",
    );
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Start Whisper" }),
      ).toBeEnabled(),
    );
  });

  it("refreshes model discovery after restarting managed Ollama", async () => {
    const onOllamaChange = vi.fn();
    desktopRequest
      .mockResolvedValueOnce({ ...sample, ollama: { state: "off" } })
      .mockResolvedValueOnce({ state: "ready" })
      .mockResolvedValue({ ...sample, ollama: { state: "ready" } });
    render(<DesktopServices onOllamaChange={onOllamaChange} />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Start Ollama" }),
    );
    expect(
      await screen.findByRole("button", { name: "Stop Ollama" }),
    ).toBeEnabled();
    expect(onOllamaChange).toHaveBeenCalledTimes(1);
  });
});
