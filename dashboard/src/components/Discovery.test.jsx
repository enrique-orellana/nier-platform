import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import Discovery from "./Discovery";

beforeEach(() => {
  // jsdom does not implement native modal dialogs.
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
});
function openAnalysis() {
  fireEvent.click(screen.getByRole("button", { name: "Configurar análisis" }));
  fireEvent.change(screen.getByLabelText("Idioma de los textos"), {
    target: { value: "it" },
  });
}
afterEach(() => {
  cleanup();
  delete HTMLDialogElement.prototype.showModal;
  delete HTMLDialogElement.prototype.close;
  vi.unstubAllGlobals();
  sessionStorage.clear();
  localStorage.clear();
});
function mount(tasks = [], props = {}, speechDefaults = {}, projects = {}) {
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  const sent = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url, options) => {
      if (options?.body) sent.push(JSON.parse(options.body));
      return {
        ok: true,
        json: async () =>
          url.includes("?dir=")
            ? {
                root: "arthouse",
                localSpeechModel: "Systran/faster-whisper-medium",
                ...speechDefaults,
                bucket: "discovery:arthouse",
                items: url.endsWith("dir=")
                  ? [{ key: "todo", folder: true }]
                  : ["a.mp4", "b.mp4"].map((name) => ({
                      key: "todo/" + name,
                      size: 2000,
                    })),
              }
            : { tasks, projects, added: 2 },
      };
    }),
  );
  const process = vi.fn();
  render(
    <Discovery
      getHeaders={() => ({})}
      model="local"
      origin="http://localhost:11434"
      onProcess={process}
      {...props}
    />,
  );
  return { sent, process };
}
it("keeps local speech, correction and analysis independent and resets consent", async () => {
  mount(
    [],
    {
      codexConnected: true,
      codexModels: {
        models: [
          {
            id: "astra",
            supportsVision: true,
            efforts: [{ id: "high" }, { id: "medium" }],
          },
        ],
      },
    },
    { discoveryWhisper: "large", correctionModel: "astra" },
  );
  fireEvent.click(await screen.findByText("todo"));
  await screen.findByText(/a\.mp4/);
  openAnalysis();
  fireEvent.click(screen.getByText("Transcripción"));
  fireEvent.change(screen.getByLabelText("Idioma del audio"), {
    target: { value: "de" },
  });
  expect(screen.getByLabelText("Idioma de los textos")).toHaveValue("it");
  expect(screen.getByLabelText("Modelo de Whisper")).toHaveValue("large");
  expect(screen.getByLabelText("Esfuerzo de corrección")).toHaveValue("high");
  expect(screen.getByLabelText("Usar contexto visual")).toBeChecked();
  fireEvent.click(screen.getByLabelText(/Tengo derechos/));
  fireEvent.click(screen.getByLabelText("Usar contexto visual"));
  expect(screen.getByLabelText(/Tengo derechos/)).not.toBeChecked();
  fireEvent.click(screen.getByLabelText(/Tengo derechos/));
  fireEvent.click(screen.getByText("Analizar carpeta"));
  expect(fetch.mock.calls.find(([, o]) => o?.body)[1].headers).toMatchObject({
    "X-AI-Correction-Model": "astra",
    "X-AI-Correction-Effort": "high",
    "X-AI-Correction-Frames": "0",
    "X-AI-Transcription-Model": "large",
    "X-AI-Transcription-Language": "de",
    "X-AI-Provider": "ollama",
  });
  await screen.findByText("Cola de análisis");
});

it("keeps running work first, keeps pending jobs FIFO and links completed clips", async () => {
  const task = (id, state) => ({
    id,
    state,
    item: { key: "folder/" + id + ".mp4", size: 5000 },
    spec: { mode: "vision", profile: "Demo" },
  });
  mount([
    task("one", "running"),
    task("two", "queued"),
    task("three", "queued"),
    {
      ...task("four", "done"),
      fps: 25,
      duration: 5,
      clips: [{ start: 0, end: 1, score: 80, title: "Test result" }],
    },
    task("five", "failed"),
  ]);
  await screen.findByText("todo");
  fireEvent.click(screen.getByText("Actividad"));
  const progress = await screen.findByRole("progressbar", { name: /one.mp4/ });
  expect(progress).not.toHaveAttribute("aria-valuenow");
  expect(
    screen
      .getAllByRole("article")
      .map((row) => row.querySelector("h3").textContent),
  ).toEqual(["one.mp4", "two.mp4", "three.mp4", "five.mp4", "four.mp4"]);
  expect(screen.getByText("Reintentar")).toBeEnabled();
  fireEvent.click(screen.getByText("1 momento"));
  expect(await screen.findByText("Test result")).toBeInTheDocument();
});

it("keeps the queue current and recovers automatically after reconnecting", async () => {
  const task = {
    id: "work",
    state: "running",
    item: { key: "work.mp4" },
    spec: { mode: "vision", profile: "Test" },
  };
  mount([task]);
  await screen.findByText("todo");
  fireEvent.click(screen.getByText("Actividad"));
  await screen.findByRole("progressbar");
  fetch.mockRejectedValueOnce(new Error("offline"));
  expect(screen.queryByLabelText("Actualizar cola")).not.toBeInTheDocument();
  fireEvent(window, new Event("focus"));
  await screen.findByText("Sin actualizar");
  expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
  expect(screen.getByText("Pausar después del actual")).toBeDisabled();
  fireEvent(window, new Event("online"));
  expect(await screen.findByRole("progressbar")).toBeInTheDocument();
});

it("keeps the previous folder on failure and ignores late responses after navigation", async () => {
  mount();
  await screen.findByText("todo");
  expect(screen.queryByLabelText("Actualizar")).not.toBeInTheDocument();
  const normal = fetch.getMockImplementation();
  let release;
  fetch.mockImplementation((url, options) => {
    if (!url.endsWith("?dir=")) return normal(url, options);
    if (!release) return Promise.reject(new Error("offline"));
    return new Promise((resolve) => {
      release = resolve;
    });
  });
  fireEvent(window, new Event("focus"));
  await screen.findByText(/Sin conexión. Reintentando/);
  release = true;
  fireEvent(window, new Event("online"));
  fireEvent.click(screen.getByText("todo"));
  await screen.findByLabelText("Reproducir a.mp4");
  await act(async () =>
    release({
      ok: true,
      json: async () => ({ items: [{ key: "stale", folder: true }] }),
    }),
  );
  expect(screen.queryByText("stale")).not.toBeInTheDocument();
  expect(screen.getByLabelText("Reproducir a.mp4")).toBeInTheDocument();
});

it("browses and submits only the checked Nextcloud videos", async () => {
  const { sent } = mount();
  fireEvent.click(await screen.findByText("todo"));
  fireEvent.click(await screen.findByText(/a\.mp4/));
  fireEvent.click(screen.getByText(/b\.mp4/));
  fireEvent.click(screen.getByRole("button", { name: "Configurar análisis" }));
  expect(screen.getByLabelText("Idioma de los textos")).toHaveValue("");
  fireEvent.click(screen.getByLabelText(/Tengo derechos/));
  expect(
    screen.getByRole("button", { name: "Analizar selección" }),
  ).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Idioma de los textos"), {
    target: { value: "it" },
  });
  fireEvent.click(screen.getByLabelText(/Tengo derechos/));
  fireEvent.click(screen.getByRole("button", { name: "Analizar selección" }));
  await waitFor(() =>
    expect(sent[0]).toMatchObject({
      keys: ["todo/a.mp4", "todo/b.mp4"],
      spec: { mode: "vision", dir: "todo", output_language: "it" },
    }),
  );
});
it("keeps identical signatures in separate sources and shows one project link per video", async () => {
  const { process } = mount(
    [60, 95].map((score) => ({
      id: String(score),
      project_key: String(score),
      spec: { profile: "BTS" },
      duration: 10,
      fps: 25,
      item: { key: "todo/" + score + ".mp4" },
      clips: [
        {
          start: 1,
          end: 8,
          state: "approved",
          title: "Cut " + score,
          score,
          signature: "a".repeat(48),
        },
        { start: 8, end: 9, state: "approved", title: "Next", score: 45 },
      ],
    })),
    {},
    {},
    {
      95: { state: "ready", job_id: "project95", count: 2 },
      60: { state: "pending", count: 2 },
    },
  );
  await screen.findByText("todo");
  fireEvent.click(screen.getByText("Bandeja"));
  fireEvent.change(screen.getByLabelText("Estado"), {
    target: { value: "approved" },
  });
  expect(screen.queryByText(/Ver tomas similares/)).not.toBeInTheDocument();
  expect(screen.getByText("95.mp4")).toBeInTheDocument();
  expect(screen.getByText("60.mp4")).toBeInTheDocument();
  expect(screen.queryByText("Crear proyecto")).not.toBeInTheDocument();
  expect(screen.getAllByText("2 cortes aprobados")).toHaveLength(2);
  expect(screen.getByRole("progressbar", { name: /60.mp4/ })).toBeVisible();
  expect(screen.getByRole("link", { name: "Ver proyecto" })).toHaveAttribute(
    "href",
    "/projects/project95#app",
  );
  expect(process).not.toHaveBeenCalled();
});

it("keeps the empty state when the filter has no moments or project update", async () => {
  mount();
  await screen.findByText("todo");
  fireEvent.click(screen.getByText("Bandeja"));
  expect(screen.getByText("No hay momentos en esta vista.")).toBeVisible();
  expect(screen.queryByRole("progressbar")).toBeNull();
  expect(screen.queryByText("Ver cortes aprobados")).toBeNull();
});

it("replaces the last review with live project progress, then links to the ready project", async () => {
  const task = {
    id: "a",
    project_key: "video",
    item: { key: "todo/master.mp4" },
    duration: 10,
    fps: 25,
    spec: { profile: "BTS" },
    clips: [{ start: 1, end: 3, title: "One", score: 90 }],
  };
  const projects = {};
  const { sent } = mount([task], {}, {}, projects);
  await screen.findByText("todo");
  fireEvent.click(screen.getByText("Bandeja"));
  const pause = vi
    .spyOn(HTMLMediaElement.prototype, "pause")
    .mockImplementation(() => {});
  try {
    fetch.mockImplementationOnce(async (_, options) => {
      sent.push(JSON.parse(options.body));
      task.clips[0].state = "approved";
      projects.video = { state: "pending", count: 1 };
      return { ok: true, json: async () => ({}) };
    });
    fireEvent.click(screen.getByText("Aprobar corte"));
    const progress = await screen.findByRole("progressbar", {
      name: /master.mp4/,
    });
    expect(progress).not.toHaveAttribute("aria-valuenow");
    expect(screen.getByText("1 corte aprobado")).toBeVisible();
    expect(screen.queryByText("No hay momentos en esta vista.")).toBeNull();
    expect(screen.queryByRole("link", { name: "Ver proyecto" })).toBeNull();
    fetch.mockRejectedValueOnce(new Error("offline"));
    fireEvent(window, new Event("focus"));
    await screen.findByText(/Sin conexión/);
    expect(screen.queryByRole("progressbar")).toBeNull();
    projects.video = { state: "ready", job_id: "ready1", count: 1 };
    fireEvent(window, new Event("online"));
    expect(
      await screen.findByRole("link", { name: "Ver proyecto" }),
    ).toHaveAttribute("href", "/projects/ready1#app");
    expect(screen.queryByText("No hay momentos en esta vista.")).toBeNull();
    fireEvent.click(screen.getByText("Ver cortes aprobados"));
    expect(screen.getByText("One")).toBeVisible();
    expect(screen.getAllByRole("link", { name: "Ver proyecto" })).toHaveLength(
      1,
    );
    expect(sent).toHaveLength(1);
  } finally {
    pause.mockRestore();
  }
});

it("submits only the review on approval and offers a retry for an unavailable project", async () => {
  const { sent, process } = mount(
    [
      {
        id: "a",
        project_key: "video",
        item: { key: "video.mp4" },
        duration: 10,
        fps: 25,
        spec: { profile: "BTS" },
        clips: [{ start: 1, end: 3, title: "One", score: 90 }],
      },
    ],
    {},
    {},
    { video: { state: "failed" } },
  );
  await screen.findByText("todo");
  fireEvent.click(screen.getByText("Bandeja"));
  fireEvent.click(screen.getByText("Reintentar"));
  await waitFor(() => expect(screen.getByText("Aprobar corte")).toBeEnabled());
  const pause = vi
    .spyOn(HTMLMediaElement.prototype, "pause")
    .mockImplementation(() => {});
  try {
    fireEvent.click(screen.getByText("Aprobar corte"));
    await waitFor(() =>
      expect(sent).toEqual([
        { action: "retry-project", id: "video" },
        {
          action: "review",
          id: "a",
          index: 0,
          start: 1,
          end: 3,
          state: "approved",
        },
      ]),
    );
    expect(process).not.toHaveBeenCalled();
  } finally {
    pause.mockRestore();
  }
});

it("preserves source frames through editing, validation, collapse and saving", async () => {
  const { sent } = mount([
    {
      id: "source",
      item: { key: "folder/master.mov" },
      spec: { profile: "BTS" },
      duration: 101.36,
      fps: 25,
      clips: [
        {
          title: "Lower",
          start: 0,
          end: 7,
          score: 30,
          signature: "a".repeat(48),
        },
        {
          title: "Higher",
          start: 81.28,
          end: 98.28,
          score: 92,
          signature: "a".repeat(48),
        },
      ],
    },
  ]);
  await screen.findByText("todo");
  fireEvent.click(screen.getByText("Bandeja"));
  expect(screen.getByText("00:01:41:09")).toBeInTheDocument();
  expect(screen.getByText(/Ver tomas similares/)).toBeInTheDocument();
  const start = screen.getAllByLabelText("Inicio")[0];
  const end = screen.getAllByLabelText("Fin")[0];
  expect(start).toHaveValue("00:01:21:07");
  expect(end).toHaveValue("00:01:38:07");
  const pause = vi
    .spyOn(HTMLMediaElement.prototype, "pause")
    .mockImplementation(() => {});
  try {
    fireEvent.change(start, { target: { value: "00:01:21:25" } });
    expect(screen.getAllByText("Aprobar corte")[0]).toBeDisabled();
    fireEvent.change(start, { target: { value: "00:01:38:07" } });
    expect(screen.getAllByText("Probar corte")[0]).toBeDisabled();
    fireEvent.change(start, { target: { value: "00:01:20:24" } });
    fireEvent.click(screen.getAllByLabelText("Inicio más un fotograma")[0]);
    fireEvent.click(screen.getByText("master.mov"));
    fireEvent.click(screen.getByText("master.mov"));
    expect(start).toHaveValue("00:01:21:00");
    fireEvent.keyDown(end, { key: "ArrowDown" });
    expect(end).toHaveValue("00:01:38:06");
    fireEvent.click(screen.getAllByText("Guardar")[0]);
    await waitFor(() =>
      expect(sent[0]).toMatchObject({
        index: 1,
        id: "source",
        start: 81,
        end: 98.24,
        state: "saved",
      }),
    );
  } finally {
    pause.mockRestore();
  }
});

it("combines runs of the same version and keeps low-rate frames editable", async () => {
  mount(
    ["one", "two", "three"].map((id, i) => ({
      id,
      item: { key: "timelapse.mov", etag: i === 2 ? "v2" : "v1" },
      spec: { profile: id },
      duration: 80,
      fps: 0.25,
      clips: [{ title: id, start: 4, end: 20, score: 90 - i }],
    })),
  );
  await screen.findByText("todo");
  fireEvent.click(screen.getByText("Bandeja"));
  expect(screen.getAllByText("timelapse.mov")).toHaveLength(2);
  expect(screen.getByText("2 análisis")).toBeInTheDocument();
  expect(screen.getAllByLabelText("Inicio")[0]).toHaveValue("00:00:04:00");
  expect(screen.getAllByText("Guardar")[0]).toBeEnabled();
});

it("uses the original fractional frame rate for legacy jobs", async () => {
  mount([
    {
      id: "old",
      item: { key: "old.mov" },
      spec: { profile: "Test" },
      duration: 120,
      clips: [{ title: "Shot", start: 60.06, end: 90.09, score: 60 }],
    },
  ]);
  await screen.findByText("todo");
  fetch.mockResolvedValueOnce({
    ok: true,
    json: async () => ({ fps: 30000 / 1001 }),
  });
  fireEvent.click(screen.getByText("Bandeja"));
  expect(await screen.findByLabelText("Inicio")).toHaveValue("00:01:00:00");
  expect(screen.getByLabelText("Fin")).toHaveValue("00:01:30:00");
  const pause = vi
    .spyOn(HTMLMediaElement.prototype, "pause")
    .mockImplementation(() => {});
  try {
    fireEvent.click(screen.getByLabelText("Inicio menos un fotograma"));
    expect(screen.getByLabelText("Inicio")).toHaveValue("00:00:59:29");
    fireEvent.click(screen.getByLabelText("Inicio más un fotograma"));
    expect(screen.getByLabelText("Inicio")).toHaveValue("00:01:00:00");
  } finally {
    pause.mockRestore();
  }
});

it("uses the current Codex text model's efforts and ignores stale choices", async () => {
  localStorage.setItem("discovery-text-effort-astra", "stale");
  mount([], {
    codexConnected: true,
    codexModels: {
      models: [
        {
          id: "astra",
          defaultEffort: "medium",
          efforts: [{ id: "medium" }, { id: "ultra" }],
        },
        { id: "other" },
      ],
    },
  });
  fireEvent.click(await screen.findByText("todo"));
  await screen.findByText(/a\.mp4/);
  openAnalysis();
  fireEvent.click(screen.getByText("Transcripción"));
  fireEvent.change(screen.getByLabelText("Análisis del texto"), {
    target: { value: "openai-codex" },
  });
  const label = "Esfuerzo de razonamiento";
  expect(screen.getByLabelText(label)).toHaveValue("medium");
  fireEvent.change(screen.getByLabelText(label), {
    target: { value: "ultra" },
  });
  const model = screen.getByLabelText("Modelo de texto");
  fireEvent.change(model, { target: { value: "other" } });
  expect(screen.queryByLabelText(label)).toBeNull();
  fireEvent.change(model, { target: { value: "astra" } });
  fireEvent.click(screen.getByLabelText(/Tengo derechos/));
  fireEvent.click(screen.getByText("Analizar carpeta"));
  expect(
    fetch.mock.calls.find(([, o]) => o?.body)[1].headers[
      "X-AI-Analyze-Reasoning-Effort"
    ],
  ).toBe("ultra");
  await screen.findByText("Cola de análisis");
});

it("lets visual Codex analysis choose and submit a reasoning effort", async () => {
  localStorage.setItem("discovery-text-effort-astra", "low");
  const { sent } = mount([], {
    codexConnected: true,
    codexModels: {
      models: [
        {
          id: "astra",
          supportsVision: true,
          defaultEffort: "medium",
          efforts: [{ id: "low" }, { id: "medium" }, { id: "high" }],
        },
        { id: "other", supportsVision: true, efforts: [{ id: "high" }] },
      ],
    },
  });
  fireEvent.click(await screen.findByText("todo"));
  await screen.findByText(/a\.mp4/);
  openAnalysis();
  fireEvent.change(screen.getByLabelText("Proveedor visual"), {
    target: { value: "openai-codex" },
  });

  const effort = screen.getByLabelText("Esfuerzo de razonamiento");
  expect(effort).toHaveValue("medium");
  fireEvent.change(effort, { target: { value: "high" } });
  fireEvent.click(screen.getByLabelText(/Tengo derechos/));
  fireEvent.click(screen.getByText("Analizar carpeta"));

  await waitFor(() => expect(sent).toHaveLength(1));
  const post = fetch.mock.calls.find(([, options]) => options?.body)[1];
  expect(post.headers).toMatchObject({
    "X-AI-Provider": "openai-codex",
    "X-AI-Vision-Model": "astra",
    "X-AI-Analyze-Reasoning-Effort": "high",
  });
  await screen.findByText("Cola de análisis");
});

it("sends the chosen ChatGPT model without forwarding unrelated credentials", async () => {
  const { sent } = mount([], {
    settingsProvider: "openrouter",
    getHeaders: () => ({ "X-AI-Api-Key": "private" }),
    codexConnected: true,
    codexModels: { models: [{ id: "first" }, { id: "second" }] },
  });
  fireEvent.click(await screen.findByText("todo"));
  await screen.findByText(/a\.mp4/);
  openAnalysis();
  fireEvent.change(screen.getByLabelText("Proveedor visual"), {
    target: { value: "openai-codex" },
  });
  fireEvent.change(screen.getByLabelText("Modelo visual"), {
    target: { value: "second" },
  });
  fireEvent.click(screen.getByLabelText(/Tengo derechos/));
  fireEvent.click(screen.getByText("Analizar carpeta"));
  await waitFor(() => expect(sent).toHaveLength(1));
  const post = fetch.mock.calls.find(([, o]) => o?.body)[1];
  expect(post.headers).toEqual({
    "Content-Type": "application/json",
    "X-AI-Provider": "openai-codex",
    "X-AI-Vision-Model": "second",
  });
  expect(post.body).not.toContain("private");
});
it("requires a provider-specific key and clears consent when switching", async () => {
  mount([], {
    settingsProvider: "gemini",
    getHeaders: () => ({ "X-Gemini-Key": "private" }),
  });
  fireEvent.click(await screen.findByText("todo"));
  await screen.findByText(/a\.mp4/);
  openAnalysis();
  fireEvent.click(screen.getByLabelText(/Tengo derechos/));
  fireEvent.change(screen.getByLabelText("Proveedor visual"), {
    target: { value: "gemini" },
  });
  expect(screen.getByLabelText(/Tengo derechos/)).not.toBeChecked();
  fireEvent.click(screen.getByLabelText(/Tengo derechos/));
  expect(screen.getByText("Analizar carpeta")).toBeDisabled();
  fireEvent.change(screen.getByLabelText(/Clave de Gemini/), {
    target: { value: "test-key" },
  });
  expect(screen.getByText("Analizar carpeta")).toBeEnabled();
  expect(JSON.stringify(localStorage)).not.toContain("test-key");
});

it("requires explicit recursive scope and new consent when the folder only contains subfolders", async () => {
  const { sent } = mount();
  await screen.findByText("todo");
  openAnalysis();
  fireEvent.click(screen.getByLabelText(/Tengo derechos/));
  expect(screen.getByText("Analizar carpeta")).toBeDisabled();
  fireEvent.click(screen.getByLabelText("Incluir subcarpetas"));
  expect(screen.getByLabelText(/Tengo derechos/)).not.toBeChecked();
  fireEvent.click(screen.getByLabelText(/Tengo derechos/));
  fireEvent.click(screen.getByText("Analizar carpeta"));
  await waitFor(() =>
    expect(sent[0]).toMatchObject({
      keys: [],
      spec: { recursive: true, dir: "" },
    }),
  );
});
it("only selects filtered files and returns to browsing when the last selection is removed", async () => {
  const { sent } = mount();
  fireEvent.click(await screen.findByText("todo"));
  await screen.findByText("a.mp4");
  fireEvent.change(screen.getByLabelText("Buscar en la carpeta"), {
    target: { value: "b.mp4" },
  });
  fireEvent.click(screen.getByText("Seleccionar visibles (1)"));
  fireEvent.click(screen.getByLabelText("Borrar búsqueda"));
  fireEvent.click(screen.getByLabelText("Lista"));
  expect(screen.getByRole("button", { name: /^b\.mp4/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  openAnalysis();
  fireEvent.click(screen.getByText("Ver selección (1)"));
  fireEvent.click(screen.getByLabelText("Quitar todo/b.mp4"));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(sent).toHaveLength(0);
});
it("navigates previews and selects the current video without starting an analysis", async () => {
  const { sent } = mount();
  fireEvent.click(await screen.findByText("todo"));
  fireEvent.click(await screen.findByLabelText("Reproducir a.mp4"));
  expect(screen.getByLabelText("Vídeo anterior")).toBeDisabled();
  fireEvent.click(screen.getByLabelText("Vídeo siguiente"));
  expect(screen.getByLabelText("Vídeo siguiente")).toBeDisabled();
  fireEvent.click(screen.getByText("Seleccionar vídeo"));
  fireEvent.click(screen.getByLabelText("Cerrar"));
  expect(screen.getByRole("button", { name: /^b\.mp4/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  expect(sent).toHaveLength(0);
});
it("retains edited instructions after a rejected request", async () => {
  mount();
  fireEvent.click(await screen.findByText("todo"));
  await screen.findByText("a.mp4");
  openAnalysis();
  fireEvent.change(screen.getByLabelText("Qué buscar"), {
    target: { value: "Solo el final" },
  });
  fireEvent.click(screen.getByLabelText(/Tengo derechos/));
  fetch.mockResolvedValueOnce({
    ok: false,
    json: async () => ({ detail: "Error de prueba" }),
  });
  fireEvent.click(screen.getByText("Analizar carpeta"));
  await screen.findByText("Error de prueba");
  expect(screen.getByLabelText("Qué buscar")).toHaveValue("Solo el final");
  expect(screen.getByText("Analizar carpeta")).toBeEnabled();
});

it("locks the current selection until the pending scan finishes", async () => {
  mount();
  fireEvent.click(await screen.findByText("todo"));
  fireEvent.click(await screen.findByText("a.mp4"));
  openAnalysis();
  fireEvent.click(screen.getByText("Ver selección (1)"));
  fireEvent.click(screen.getByLabelText(/Tengo derechos/));
  let finish;
  fetch.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  fireEvent.click(screen.getByText("Analizar selección"));
  expect(screen.getByLabelText("Quitar todo/a.mp4")).toBeDisabled();
  expect(screen.getByLabelText("Proveedor visual")).toBeDisabled();
  expect(screen.getByLabelText(/Tengo derechos/)).toBeDisabled();
  expect(screen.getByLabelText("Cerrar")).toBeDisabled();
  finish({
    ok: false,
    json: async () => ({ detail: "Reintenta el análisis" }),
  });
  await screen.findByText("Reintenta el análisis");
  expect(screen.getByLabelText("Quitar todo/a.mp4")).toBeEnabled();
  expect(screen.getByText("Analizar selección")).toBeEnabled();
});

it("keeps favorite paths in their own tab and opens a saved folder", async () => {
  localStorage.setItem("discovery-stars", JSON.stringify([""]));
  mount();
  await screen.findByText("todo");
  fireEvent.click(screen.getByLabelText("Favorito: todo"));
  expect(screen.getAllByText("todo")).toHaveLength(1);
  expect(screen.getAllByText("arthouse")).toHaveLength(1);
  fireEvent.click(screen.getByText("Favoritos"));
  expect(screen.getByText("/arthouse/todo")).toBeInTheDocument();
  fireEvent.click(screen.getByLabelText("Favorito: /arthouse"));
  expect(JSON.parse(localStorage.getItem("discovery-stars"))).toEqual(["todo"]);
  fireEvent.click(screen.getByText("/arthouse/todo"));
  await screen.findByText("a.mp4");
  expect(screen.getByText("Explorer")).toHaveAttribute("aria-pressed", "true");
});
it("defaults to Whisper and Ollama with no remote credentials", async () => {
  const { sent } = mount([], {
    getHeaders: () => ({ "X-AI-Api-Key": "secret" }),
    ollamaTextModels: [{ id: "text-only" }],
  });
  fireEvent.click(await screen.findByText("todo"));
  await screen.findByText("a.mp4");
  openAnalysis();
  fireEvent.click(screen.getByText("Transcripción"));
  expect(screen.getByLabelText("Proveedor de transcripción")).toHaveValue(
    "local",
  );
  expect(screen.getByLabelText("Análisis del texto")).toHaveValue("ollama");
  fireEvent.change(screen.getByLabelText("Modelo de texto"), {
    target: { value: "text-only" },
  });
  fireEvent.click(screen.getByText("Visión"));
  expect(screen.getByLabelText("Modelo visual")).toHaveValue("local");
  fireEvent.click(screen.getByText("Transcripción"));
  fireEvent.click(screen.getByLabelText(/Tengo derechos/));
  fireEvent.click(screen.getByText("Analizar carpeta"));
  await waitFor(() => expect(sent[0].spec.mode).toBe("transcript"));
  const post = fetch.mock.calls.find(([, o]) => o?.body)[1];
  expect(post.headers).toEqual({
    "Content-Type": "application/json",
    "X-AI-Provider": "ollama",
    "X-AI-Transcription-Provider": "local",
    "X-AI-Transcription-Language": "auto",
    "X-Clip-Ollama-Base-Url": "http://localhost:11434",
    "X-Clip-Ollama-Model": "text-only",
  });
  expect(post.body).not.toContain("secret");
});
it("keeps OpenRouter speech and Gemini analysis keys separate and clears consent", async () => {
  mount();
  fireEvent.click(await screen.findByText("todo"));
  await screen.findByText("a.mp4");
  openAnalysis();
  fireEvent.click(screen.getByText("Transcripción"));
  fireEvent.click(screen.getByLabelText(/Tengo derechos/));
  fireEvent.change(screen.getByLabelText("Proveedor de transcripción"), {
    target: { value: "openrouter" },
  });
  expect(screen.getByLabelText(/Tengo derechos/)).not.toBeChecked();
  fireEvent.change(screen.getByLabelText("Análisis del texto"), {
    target: { value: "gemini" },
  });
  fireEvent.change(screen.getByLabelText(/Clave de OpenRouter/), {
    target: { value: "voice-key" },
  });
  fireEvent.click(screen.getByLabelText(/Tengo derechos/));
  expect(screen.getByText("Analizar carpeta")).toBeDisabled();
  fireEvent.change(screen.getByLabelText(/Clave de Gemini/), {
    target: { value: "text-key" },
  });
  fireEvent.click(screen.getByText("Analizar carpeta"));
  const post = fetch.mock.calls.find(([, o]) => o?.body)[1];
  expect(post.headers).toMatchObject({
    "X-AI-Provider": "gemini",
    "X-AI-Transcription-Provider": "openrouter",
    "X-Gemini-Key": "text-key",
    "X-AI-Api-Key": "voice-key",
  });
  expect(JSON.stringify(localStorage) + post.body).not.toMatch(
    /voice-key|text-key/,
  );
  await screen.findByText("Cola de análisis");
});
