export const desktop = import.meta.env.VITE_OPENSHORTS_DESKTOP === "1";

export async function desktopRequest(
  path,
  { method = "GET", signal, body } = {},
) {
  const response = await fetch(`http://localhost:18100/${path}`, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: { "X-OpenShorts": "desktop" },
    signal,
    cache: "no-store",
  });
  const result = await response.json();
  if (!response.ok)
    throw new Error(result.error || "Desktop services are unavailable.");
  return result;
}

export function attachDesktopWindow() {
  const match = /^#desktop-([a-f0-9]{32})$/.exec(window.location.hash);
  if (!desktop || !match) return;
  // The launcher needs to identify this HWND even when Brave shares a process.
  document.title = `OpenShorts Desktop · ${match[1]}`;
  window.history.replaceState({}, "", "/#app");
  let attempts = 0;
  async function check() {
    try {
      if (
        (await desktopRequest("window", { signal: AbortSignal.timeout(2000) }))
          .attached
      ) {
        document.title = "OpenShorts";
        return;
      }
    } catch {
      // The local gateway may still be starting.
    }
    if (++attempts < 90) window.setTimeout(check, 500);
    else document.title = "OpenShorts";
  }
  check();
}
