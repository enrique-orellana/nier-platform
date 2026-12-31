import { desktop } from "./desktop";

const getTabPaths = (isDesktop) => ({
  dashboard: "/",
  "ai-agent": "/ai-agent",
  ...(isDesktop ? { hyperframes: "/hyperframes" } : { editor: "/editor" }),
  projects: "/projects",
  performance: "/performance",
  ...(isDesktop ? { services: "/services" } : {}),
  settings: "/settings",
});

export const getPathForTab = (tab, isDesktop = desktop) => {
  if (isDesktop && tab === "editor") return "/hyperframes";
  const paths = getTabPaths(isDesktop);
  return paths[tab] || paths.dashboard;
};

export const getTabFromPath = (pathname, isDesktop = desktop) => {
  const normalizedPath = pathname.replace(/\/$/, "") || "/";
  if (isDesktop && normalizedPath === "/editor") return "hyperframes";
  if (normalizedPath === "/projects" || normalizedPath.startsWith("/projects/"))
    return "projects";
  const entry = Object.entries(getTabPaths(isDesktop)).find(
    ([, path]) => path === normalizedPath,
  );
  return entry?.[0] || "dashboard";
};

export const buildProjectPath = (projectId) =>
  `/projects/${encodeURIComponent(projectId)}`;

export const buildEditorPath = (projectId, clipIndex, versionId = null) => {
  const path = `${buildProjectPath(projectId)}/clips/${encodeURIComponent(clipIndex)}/editor`;
  return versionId ? `${path}?version=${encodeURIComponent(versionId)}` : path;
};

export const parseRoute = (
  input = window.location.href,
  isDesktop = desktop,
) => {
  const url = new URL(input, window.location.origin);
  const segments = url.pathname.split("/").filter(Boolean);
  const isProjectsRoute = segments[0] === "projects";
  const isEditorRoute =
    !isDesktop &&
    isProjectsRoute &&
    segments[2] === "clips" &&
    segments[4] === "editor";
  const hasProjectId = isProjectsRoute && segments.length >= 2;

  return {
    tab: getTabFromPath(url.pathname, isDesktop),
    projectId: hasProjectId ? decodeURIComponent(segments[1]) : null,
    clipIndex:
      isEditorRoute && /^\d+$/.test(segments[3]) ? Number(segments[3]) : null,
    editor: isEditorRoute,
    versionId: isEditorRoute ? url.searchParams.get("version") : null,
    fullVideoEditor:
      !isDesktop &&
      hasProjectId &&
      !isEditorRoute &&
      url.searchParams.get("fullVideoEditor") === "1",
  };
};
