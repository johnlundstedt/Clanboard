// App-launcher badge via the Badging API: shows a count on the installed app's
// icon (Chromium PWAs on Android/desktop). No-op everywhere else — the API is
// absent (Safari/Firefox), requires the app to be installed, and some engines
// reject the call without a focus gesture, so every operation is feature-
// detected and errors are swallowed. Zero badge means "clear".
export function updateAppBadge(count) {
  if (!("setAppBadge" in navigator) || !("clearAppBadge" in navigator)) return;
  const value = Number(count) || 0;
  const op = value > 0 ? navigator.setAppBadge(value) : navigator.clearAppBadge();
  if (op && typeof op.catch === "function") op.catch(() => {});
}
// Before the app moved under /app, the service worker was registered with
// scope "/" and answered every navigation (the marketing homepage included)
// with the app shell. The current worker is scoped to /app, which is a
// separate registration, so the old one would otherwise live on. Remove it;
// if it just served this app shell for a page outside /app, reload so the
// real page comes from the network.
export async function removeRootServiceWorker(location = window.location) {
  if (!("serviceWorker" in navigator)) return;
  try {
    const rootScope = `${location.origin}/`;
    const registrations = await navigator.serviceWorker.getRegistrations();
    const stale = registrations.filter((registration) => registration.scope === rootScope);
    if (stale.length === 0) return;
    await Promise.all(stale.map((registration) => registration.unregister()));
    const inApp = location.pathname === "/app" || location.pathname.startsWith("/app/");
    if (!inApp) location.reload();
  } catch {
    // Best effort: a browser that refuses leaves the old worker until it is
    // cleared by hand, which is no worse than before.
  }
}
