import { previewPathPrefix } from "@/lib/preview-path-prefix";

/** Keep SSE fetches on the same prefix the preview host uses for the app. */
export function apiUrl(path: string): string {
  if (typeof window === "undefined") return path;
  const prefix = previewPathPrefix(window.location.hostname, window.location.pathname);
  return prefix ? `${prefix}${path}` : path;
}
