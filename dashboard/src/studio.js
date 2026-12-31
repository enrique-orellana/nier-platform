import { desktopRequest } from "./desktop";

export async function connectStudio(signal) {
  const { origin, key } = await desktopRequest("studio", { signal });
  async function request(path, method = "GET", body) {
    const response = await fetch(origin + "/bridge/" + path, {
      method,
      credentials: "include",
      signal,
      headers: { "X-OpenShorts-Studio": key },
      body: body instanceof Blob ? body : JSON.stringify(body),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok)
      throw new Error(
        result.error ||
          "Studio request failed. Reopen HyperFrames and try again.",
      );
    return result;
  }
  const { projects } = await request("session", "POST");
  return { origin, projects, request };
}

export async function sendToStudio(video, name) {
  let blob = video;
  if (typeof video === "string") {
    const response = await fetch(video);
    if (!response.ok) throw new Error("Could not read the exported video.");
    blob = await response.blob();
  }
  const { request } = await connectStudio();
  const { id, projects } = await request(
    "import?name=" + encodeURIComponent(name),
    "PUT",
    blob,
  );
  window.history.pushState(
    { studioProject: id, studioProjects: projects },
    "",
    "/hyperframes#app",
  );
  window.dispatchEvent(
    new CustomEvent("openshorts:studio-open-project", {
      detail: { id, projects },
    }),
  );
  window.dispatchEvent(new PopStateEvent("popstate"));
}
