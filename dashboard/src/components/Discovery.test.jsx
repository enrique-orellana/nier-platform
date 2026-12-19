import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import Discovery from "./Discovery";

afterEach(() => {
  vi.unstubAllGlobals();
  sessionStorage.clear();
});
function mount(tasks = []) {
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
