import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { desktopRequest } from "../desktop";
import { connectStudio } from "../studio";
import HyperFramesStudio from "./HyperFramesStudio";

vi.mock("../desktop", () => ({ desktopRequest: vi.fn() }));
vi.mock("../studio", () => ({ connectStudio: vi.fn() }));
afterEach(() => {
  window.history.replaceState({}, "");
  vi.resetAllMocks();
});

async function start() {
  const request = vi.fn().mockResolvedValue({
    scene: { duration: 3 },
    version: "before",
    canUndo: false,
  });
  connectStudio.mockResolvedValue({
    origin: "http://localhost:12345",
    projects: [{ id: "one", title: "Sample clip" }],
    request,
  });
  desktopRequest.mockResolvedValue({
    summary: "Title added",
    operations: [{ op: "addText", text: "Title" }],
  });
  render(
    <HyperFramesStudio
      provider="example"
      models={[{ id: "test-local" }]}
      ollamaBaseUrl="http://127.0.0.1:11555"
      getAiHeaders={() => ({ "X-AI-Api-Key": "private" })}
    />,
  );
  fireEvent.click(await screen.findByText("Sample clip"));
  fireEvent.change(await screen.findByLabelText("AI edit"), {
    target: { value: "Add a title" },
  });
  return request;
}
it("sends no frames by default and keeps credentials out of Studio, including on undo", async () => {
  const request = await start();
  request
    .mockResolvedValueOnce({ scene: { duration: 3 }, version: "before" })
    .mockResolvedValueOnce({ canUndo: true });
  fireEvent.click(screen.getByText("Apply edit"));
  await screen.findByText("Title added");
  expect(desktopRequest.mock.calls[0][1].body).toMatchObject({
    frames: [],
    config: { "X-AI-Api-Key": "private" },
  });
  expect(request).toHaveBeenCalledWith(
    "one/edit",
    "POST",
    expect.objectContaining({ version: "before", undo: false }),
  );
  request.mockResolvedValueOnce({ version: "after" });
  fireEvent.click(screen.getByText("Undo AI edit"));
  await screen.findByText("Last AI edit undone.");
  expect(request).toHaveBeenCalledWith(
    "one/edit",
    "POST",
    expect.objectContaining({ version: "after", undo: true }),
  );
  expect(JSON.stringify(request.mock.calls)).not.toContain("private");
});
it("uses the chosen local model, asks for frames only on opt-in, preserves prompt on conflict", async () => {
  const request = await start();
  fireEvent.change(screen.getByLabelText("AI model"), {
    target: { value: "test-local" },
  });
  fireEvent.click(screen.getByLabelText("Include 4 source frames"));
  request
    .mockResolvedValueOnce({ scene: {}, version: "v1" })
    .mockResolvedValueOnce(["frame"])
    .mockRejectedValueOnce(new Error("Project changed"));
  fireEvent.click(screen.getByText("Apply edit"));
  await waitFor(() =>
    expect(screen.getByRole("alert")).toHaveTextContent("Project changed"),
  );
  expect(desktopRequest.mock.calls[0][1].body).toEqual({
    frames: ["frame"],
    instruction: "Add a title",
    scene: {},
    config: {
      "X-AI-Provider": "ollama",
      "X-AI-Model": "test-local",
      "X-AI-Base-Url": "http://127.0.0.1:11555",
    },
  });
  expect(screen.getByLabelText("AI edit")).toHaveValue("Add a title");
});
it("allows manual repair if the saved composition cannot be parsed for AI", async () => {
  connectStudio.mockResolvedValue({
    origin: "http://localhost:12345",
    projects: [{ id: "one", title: "Manual edit" }],
    request: vi
      .fn()
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(new Error("Missing main")),
  });
  render(<HyperFramesStudio />);
  fireEvent.click(await screen.findByText("Manual edit"));
  expect(await screen.findByRole("alert")).toHaveTextContent("Missing main");
  expect(screen.getByTitle("HyperFrames Studio")).toBeInTheDocument();
  expect(screen.getByLabelText("AI edit")).toBeDisabled();
});
it("ignores a malformed summary after a successful edit", async () => {
  await start();
  desktopRequest.mockResolvedValue({
    summary: { bad: true },
    operations: [{ op: "addText", text: "Title" }],
  });
  fireEvent.click(screen.getByText("Apply edit"));
  expect(await screen.findByText("Edit applied.")).toBeInTheDocument();
});
