import { AUTH_INFO_KEY } from "../login.js";

/**
 * What both drivers read from a page at the UPCommons origin: only the web
 * app's `dsAuthInfo` entries in local and session storage.
 */
export const STORAGE_EXPRESSION = `[localStorage.getItem(${JSON.stringify(AUTH_INFO_KEY)}), sessionStorage.getItem(${JSON.stringify(AUTH_INFO_KEY)})]`;

/** True if a cookie with this `domain` attribute is sent to `origin`. */
export function cookieMatchesOrigin(domain: string, origin: string): boolean {
  const host = new URL(origin).hostname;
  const d = domain.replace(/^\./, "").toLowerCase();
  return host === d || host.endsWith("." + d);
}

/** True for a page whose URL is on the UPCommons origin. */
export function isOnOrigin(url: string, origin: string): boolean {
  return url.startsWith(origin + "/") || url === origin;
}
