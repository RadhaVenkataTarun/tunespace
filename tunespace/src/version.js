// When this version of the app was built, and a way to load the newest version.
/* global __BUILD_TIME__ */
export const BUILD_TIME = typeof __BUILD_TIME__ !== 'undefined' ? __BUILD_TIME__ : null
export const buildLabel = () => (BUILD_TIME ? new Date(BUILD_TIME).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'development')

// Throws away the stored copy of the app itself (never your songs, downloads or login) and loads the newest version.
export async function loadLatest() {
  try {
    const keys = await caches.keys()
    await Promise.all(keys.filter((k) => k.startsWith('tunespace-shell-')).map((k) => caches.delete(k)))
    await (await navigator.serviceWorker?.getRegistration())?.update()
  } catch {}
  window.location.reload()
}
