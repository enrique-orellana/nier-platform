import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { connectStudio } from "../studio";
import HyperFramesStudio from "./HyperFramesStudio";

vi.mock("../studio", () => ({ connectStudio: vi.fn() }));

afterEach(() => {
  window.history.replaceState({}, "");
  vi.resetAllMocks();
});

it("opens saved projects in native Studio without an OpenShorts AI editor", async () => {
  window.history.replaceState({ studioProject: "one" }, "");
  const request = vi.fn().mockResolvedValue({});
  connectStudio.mockResolvedValue({
    origin: "http://localhost:12345",
    projects: [{ id: "one", title: "Sample clip" }],
    request,
  });

  render(<HyperFramesStudio />);

  const iframe = await screen.findByTitle("HyperFrames Studio");
  await waitFor(() =>
    expect(iframe).toHaveAttribute(
      "src",
      "http://localhost:12345/#project/one",
    ),
  );
  expect(request).toHaveBeenCalledWith("one/open", "POST");
  expect(screen.queryByLabelText("AI edit")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Apply edit" })).toBeNull();
});

it("imports a video and opens the resulting HyperFrames project", async () => {
  const imported = { id: "imported", title: "sample.mp4" };
  const request = vi
    .fn()
    .mockResolvedValueOnce({ id: "imported", projects: [imported] })
    .mockResolvedValueOnce({});
  connectStudio.mockResolvedValue({
    origin: "http://localhost:12345",
    projects: [],
    request,
  });

  render(<HyperFramesStudio />);

  const input = await screen.findByLabelText("Import video");
  await waitFor(() => expect(input).not.toBeDisabled());
  const file = new File(["video"], "sample.mp4", { type: "video/mp4" });
  fireEvent.change(input, { target: { files: [file] } });

  await waitFor(() =>
    expect(request).toHaveBeenNthCalledWith(
      1,
      "import?name=sample.mp4",
      "PUT",
      file,
    ),
  );
  expect(request).toHaveBeenCalledWith("imported/open", "POST");
  expect(await screen.findByTitle("HyperFrames Studio")).toHaveAttribute(
    "src",
    "http://localhost:12345/#project/imported",
  );
});

it("switches an already open Studio tab to a clip sent from OpenShorts", async () => {
  window.history.replaceState({ studioProject: "one" }, "");
  const request = vi.fn().mockResolvedValue({});
  connectStudio.mockResolvedValue({
    origin: "http://localhost:12345",
    projects: [{ id: "one", title: "First project" }],
    request,
  });

  render(<HyperFramesStudio />);

  const iframe = await screen.findByTitle("HyperFrames Studio");
  await waitFor(() =>
    expect(iframe).toHaveAttribute(
      "src",
      "http://localhost:12345/#project/one",
    ),
  );
  await act(async () => {
    window.dispatchEvent(
      new CustomEvent("openshorts:studio-open-project", {
        detail: {
          id: "two",
          projects: [
            { id: "one", title: "First project" },
            { id: "two", title: "Imported clip" },
          ],
        },
      }),
    );
  });

  await waitFor(() =>
    expect(iframe).toHaveAttribute(
      "src",
      "http://localhost:12345/#project/two",
    ),
  );
  expect(request).toHaveBeenCalledWith("two/open", "POST");
});
