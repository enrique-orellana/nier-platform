// Configuration for API endpoints
// If VITE_API_URL is set (e.g. in production), use it.
// Otherwise, default to empty string which means relative paths (proxied in dev).

export const API_BASE_URL =
  import.meta.env.VITE_OPENSHORTS_DESKTOP === "1"
    ? ""
    : import.meta.env.VITE_API_URL || "";

// Keep saved ports when moving a local model endpoint out of a container.
export function localModelUrl(value) {
  if (typeof value !== "string") return value;
  return import.meta.env.VITE_OPENSHORTS_DESKTOP === "1"
    ? value.replace(
        /^http:\/\/host\.docker\.internal(?=[:/]|$)/i,
        "http://127.0.0.1",
      )
    : value;
}

export const getApiUrl = (path) => {
  if (typeof path !== "string" || path.length === 0) return "";
  if (path.startsWith("http")) return path;
  // Ensure path starts with / if not present
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  return `${API_BASE_URL}${normalizedPath}`;
};
