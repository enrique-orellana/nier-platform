import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { setLocalTranscriptionLanguage } from "./components/local-editor/localEditorAi";

describe("App settings layout", () => {
  beforeEach(() => {
    window.history.pushState({}, "", "/settings");
    localStorage.clear();
    localStorage.setItem("ai_provider_v1", "openai-codex");
    vi.stubGlobal(
      "fetch",
      vi.fn((url) => {
        if (String(url).includes("/api/ai/openai-codex/status")) {
          return Promise.resolve({
            ok: true,
            json: async () => ({ connected: true, pending: false }),
          });
        }
        if (String(url).includes("/api/ai/openai-codex/models")) {
          return Promise.resolve({
            ok: true,
            json: async () => ({
              models: [
                { id: "gpt-5.4", label: "GPT-5.4", supportsVision: true },
              ],
              defaultModel: "gpt-5.4",
            }),
          });
        }
        return Promise.resolve({ ok: true, json: async () => ({}) });
      }),
    );
  });

  afterEach(() => {
    window.history.pushState({}, "", "/");
    localStorage.clear();
    vi.unstubAllGlobals();
  });

  it("does not nest block grids inside paragraph elements", () => {
    const { container } = render(<App />);

    expect(container.querySelectorAll("p > div")).toHaveLength(0);
  });

  it("keeps the OpenShorts name without duplicating the sidebar logo", () => {
    const { container } = render(<App />);
    const sidebarHeader = container.querySelector(
      '[data-slot="sidebar-header"]',
    );

    expect(sidebarHeader).not.toBeNull();
    expect(sidebarHeader.querySelector("img")).toBeNull();
    expect(sidebarHeader.textContent).toContain("OpenShorts");
  });

  it("places Performance immediately before Settings", () => {
    render(<App />);

    const performanceButton = screen.getByText("Performance").closest("button");
    const settingsButton = screen.getByRole("button", { name: "Settings" });
    expect(performanceButton.querySelector("svg")).toHaveClass(
      "lucide-activity",
    );
    expect(
      performanceButton.compareDocumentPosition(settingsButton) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("renders the Performance view from its direct route", async () => {
    window.history.pushState({}, "", "/performance");

    render(<App />);

    expect(
      await screen.findByRole("heading", { name: "Performance" }),
    ).toBeInTheDocument();
  });

  it("makes the idle clip generator content vertically scrollable", () => {
    window.history.pushState({}, "", "/");
    const { container } = render(<App />);

    expect(
      container.querySelector('[data-testid="dashboard-scroll-container"]'),
    ).toBeInTheDocument();
  });

  it("covers the projects view while a direct editor route is loading", () => {
    window.history.pushState(
      {},
      "",
      "/projects/project-1/clips/13/editor?version=version-1#app",
    );

    render(<App />);

    expect(screen.getByTestId("editor-route-loading")).toBeInTheDocument();
  });

  it("loads the account-available Codex models after the connection is ready", async () => {
    render(<App />);

    expect(
      await screen.findAllByRole("option", { name: "GPT-5.4" }),
    ).toHaveLength(3);
  });

  it("updates transcription language when changed from the Local Editor", async () => {
    render(<App />);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Audio" }), {
      button: 0,
    });

    const languageSelect = await screen.findByRole("combobox", {
      name: "Transcription source language",
    });
    expect(languageSelect).toHaveValue("auto");

    act(() => {
      setLocalTranscriptionLanguage("it");
    });

    expect(languageSelect).toHaveValue("it");
    expect(localStorage.getItem("ai_transcription_language_v1")).toBe("it");
  });

  it("defaults connected Codex text, clip, and vision settings to GPT-6 Luna High", async () => {
    vi.mocked(fetch).mockImplementation((url) => {
      if (String(url).includes("/api/ai/openai-codex/status")) {
        return Promise.resolve({
          ok: true,
          json: async () => ({ connected: true, pending: false }),
        });
      }
      if (String(url).includes("/api/ai/openai-codex/models")) {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            models: [
              {
                id: "gpt-6-luna",
                label: "GPT-6-Luna",
                supportsVision: true,
                efforts: [{ id: "high", label: "High" }],
              },
            ],
            defaultModel: "gpt-6-luna",
          }),
        });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });

    render(<App />);

    await screen.findAllByRole("option", { name: "GPT-6-Luna" });
    expect(screen.getByRole("combobox", { name: "Text Model" })).toHaveValue(
      "gpt-6-luna",
    );
    expect(
      screen.getByRole("combobox", { name: "Clip Analysis Model" }),
    ).toHaveValue("gpt-6-luna");
    expect(screen.getByRole("combobox", { name: "Vision Model" })).toHaveValue(
      "gpt-6-luna",
    );
    expect(screen.getByRole("combobox", { name: "Text Effort" })).toHaveValue(
      "high",
    );
    expect(
      screen.getByRole("combobox", { name: "Clip Analysis Effort" }),
    ).toHaveValue("high");
    expect(screen.getByRole("combobox", { name: "Vision Effort" })).toHaveValue(
      "high",
    );
  });

  it("preserves a persisted Codex model when the account catalog still provides it", async () => {
    localStorage.setItem("ai_text_model_v1", "gpt-5.4");
    render(<App />);

    await screen.findAllByRole("option", { name: "GPT-5.4" });
    expect(screen.getByRole("combobox", { name: "Text Model" })).toHaveValue(
      "gpt-5.4",
    );
  });

  it("clears Ollama discovery when its configured URL changes", async () => {
    const ollamaBaseUrl = "http://host.docker.internal:11434";
    const visionModel = "qwen3-vl:8b-instruct-q4_K_M";
    localStorage.setItem("local_ollama_base_url_v1", ollamaBaseUrl);
    localStorage.setItem("local_ollama_vision_model_v1", visionModel);
    vi.mocked(fetch).mockImplementation((url) => {
      if (String(url).includes("/api/ai/ollama/discover")) {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            available: true,
            models: [{ id: visionModel, label: visionModel }],
            visionModels: [{ id: visionModel, label: visionModel }],
          }),
        });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });

    render(<App />);

    expect(
      await screen.findByText("Ollama is reachable. 1 vision model available."),
    ).toBeInTheDocument();
    fireEvent.change(screen.getByRole("textbox", { name: "Ollama URL" }), {
      target: { value: "http://127.0.0.1:11434" },
    });

    expect(screen.getByRole("status")).toHaveTextContent(
      "Ollama has not been checked yet.",
    );
  });

  it("does not poll a restored clips-ready session", async () => {
    vi.useFakeTimers();
    const jobId = "stale-job";
    localStorage.setItem(
      "openshorts_session",
      JSON.stringify({
        jobId,
        status: "clips-ready",
        results: null,
        clipRenderJobs: {},
        timestamp: Date.now(),
      }),
    );

    render(<App />);

    await act(async () => {
      vi.advanceTimersByTime(2500);
      await Promise.resolve();
    });

    expect(
      vi
        .mocked(fetch)
        .mock.calls.some(([url]) =>
          String(url).includes(`/api/status/${jobId}`),
        ),
    ).toBe(false);

    vi.useRealTimers();
  });
});
