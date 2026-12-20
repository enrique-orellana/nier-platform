import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useVisibleSync } from "./useVisibleSync";

it("pauses when hidden, merges overlapping reads and cancels work on unmount", async () => {
  vi.useFakeTimers();
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  let finish;
  const read = vi.fn(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const { unmount } = renderHook(() => useVisibleSync(read, 5000));
  try {
    await act(async () => vi.advanceTimersByTimeAsync(0));
    window.dispatchEvent(new Event("focus"));
    await act(async () => vi.advanceTimersByTimeAsync(15000));
    expect(read).toHaveBeenCalledTimes(1);
    await act(async () => finish());
    await act(async () => vi.advanceTimersByTimeAsync(5000));
    expect(read).toHaveBeenCalledTimes(2);
    hidden.mockReturnValue(true);
    document.dispatchEvent(new Event("visibilitychange"));
    await act(async () => finish());
    await act(async () => vi.advanceTimersByTimeAsync(15000));
    expect(read).toHaveBeenCalledTimes(2);
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event("visibilitychange"));
    expect(read).toHaveBeenCalledTimes(3);
    unmount();
    expect(read.mock.calls[2][0].aborted).toBe(true);
    await act(async () => finish());
    window.dispatchEvent(new Event("online"));
    await act(async () => vi.advanceTimersByTimeAsync(15000));
    expect(read).toHaveBeenCalledTimes(3);
  } finally {
    unmount();
    hidden.mockRestore();
    vi.useRealTimers();
  }
});
