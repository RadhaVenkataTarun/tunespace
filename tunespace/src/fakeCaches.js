// Test helper: a stand-in for the phone's app storage (the browser "Cache" storage), kept in memory.
// In a real browser, file data and responses come from the same place; in the test browser they do not,
// so a simple stand-in Response is used while the fake storage is installed.
class FakeResponse {
  constructor(body, init = {}) { this.body = body; this.headers = init.headers || {}; this.ok = true }
  async blob() { return this.body }
}
let realResponse
export function installFakeCaches() {
  const stores = new Map()
  realResponse ??= globalThis.Response
  globalThis.Response = FakeResponse
  const store = (name) => {
    if (!stores.has(name)) stores.set(name, new Map())
    const m = stores.get(name)
    return {
      match: async (key) => (m.has(key) ? new FakeResponse(m.get(key)) : undefined),
      put: async (key, res) => { m.set(key, await res.blob()) },
      delete: async (key) => m.delete(key),
      keys: async () => [...m.keys()].map((url) => ({ url })),
    }
  }
  globalThis.caches = { open: async (name) => store(name), delete: async (name) => stores.delete(name), keys: async () => [...stores.keys()] }
  return { files: (name = 'tunespace-songs-v1') => [...(stores.get(name)?.keys() ?? [])] }
}
export const removeFakeCaches = () => { delete globalThis.caches; if (realResponse) globalThis.Response = realResponse }
