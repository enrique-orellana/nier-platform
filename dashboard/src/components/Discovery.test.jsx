import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import Discovery from "./Discovery";

afterEach(() => {
  vi.unstubAllGlobals();
  sessionStorage.clear();
  localStorage.clear();
});
function mount(tasks = [], props = {}, failFirst = false) {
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
      if (failFirst && url.includes("?dir=")) {
        failFirst = false;
        return {
          ok: false,
          json: async () => ({ detail: "Carpeta no disponible" }),
        };
      }
      if (options?.body) sent.push(JSON.parse(options.body));
      return {
        ok: true,
        json: async () =>
          url.includes("?dir=")
            ? {
                root: "arthouse",
                bucket: "discovery:arthouse",
                items: url.endsWith("dir=")
                  ? [{ key: "todo", folder: true }]
                  : ["a.mp4", "b.mp4"].map((name) => ({
                      key: "todo/" + name,
                      size: 2000,
                    })),
              }
            : { tasks, added: 2 },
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
it("browses and submits only the checked Nextcloud videos", async () => {
  const { sent } = mount();
  fireEvent.click(await screen.findByText("todo"));
  fireEvent.click(await screen.findByText(/a\.mp4/));
  fireEvent.click(screen.getByText(/b\.mp4/));
  fireEvent.click(screen.getByLabelText(/Tengo derechos/));
  fireEvent.click(screen.getByRole("button", { name: "Analizar selección" }));
  await waitFor(() =>
    expect(sent[0]).toMatchObject({
      keys: ["todo/a.mp4", "todo/b.mp4"],
      spec: { mode: "vision", dir: "todo" },
    }),
  );
});
it("groups similar takes, keeps the higher score and passes an approved range by identity", async () => {
  const { process } = mount(
    [60, 95].map((score) => ({
      id: String(score),
      spec: { profile: "BTS" },
      duration: 10,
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
      ],
    })),
  );
  await screen.findByText("todo");
  fireEvent.click(screen.getByText("Bandeja"));
  fireEvent.change(screen.getByLabelText("Estado"), {
    target: { value: "approved" },
  });
  expect(screen.getByText(/Ver tomas similares/)).toBeInTheDocument();
  fireEvent.click(screen.getAllByText("Crear proyecto")[0]);
  expect(process).toHaveBeenCalledWith(
    expect.objectContaining({
      discoveryId: "95",
      discoveryIndex: 0,
      payload: { bucket: "discovery:arthouse", key: "todo/95.mp4" },
    }),
  );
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

it("does not submit an empty folder and keeps recursive analysis explicit", async () => {
  const { sent } = mount();
  await screen.findByText("todo");
  expect(screen.queryByText(/Seleccionar visibles/)).toBeNull();
  fireEvent.click(screen.getByLabelText(/Tengo derechos/));
  expect(screen.getByText("Analizar carpeta")).toBeDisabled();
  fireEvent.click(screen.getByLabelText("Incluir subcarpetas"));
  expect(screen.getByLabelText(/Tengo derechos/)).not.toBeChecked();
  fireEvent.click(screen.getByLabelText(/Tengo derechos/));
  fireEvent.click(screen.getByText("Analizar carpeta"));
  await waitFor(() => expect(sent[0].spec.recursive).toBe(true));
});
it("restores filtered files and keeps the selected video when changing views", async () => {
  mount();
  fireEvent.click(await screen.findByText("todo"));
  fireEvent.click(await screen.findByText(/a\.mp4/));
  fireEvent.change(screen.getByLabelText("Buscar en esta carpeta"), {
    target: { value: "nothing" },
  });
  fireEvent.click(screen.getByText("Quitar filtros"));
  fireEvent.click(screen.getByLabelText("Lista"));
  expect(screen.getByRole("button", { name: /^a\.mp4/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

it("clears the folder error after retrying successfully", async () => {
  mount([], {}, true);
  await screen.findByText("Carpeta no disponible");
  fireEvent.click(screen.getByText("Reintentar"));
  await screen.findByText("todo");
  expect(screen.queryByText("Carpeta no disponible")).toBeNull();
});
