// Talks to the FastAPI backend and keeps the login. Change the address with VITE_API_ORIGIN in a .env file when you deploy.
export const API_ORIGIN = import.meta.env.VITE_API_ORIGIN || 'http://localhost:8000'
const BASE = `${API_ORIGIN}/api`
const KEY = 'tunespace_auth'

let auth = null
try { auth = JSON.parse(localStorage.getItem(KEY)) } catch {}
let onLogout = () => {}

export const setLogoutHandler = (f) => { onLogout = f }
export const getAuth = () => auth
export const hasAuth = () => !!auth?.token
export const saveAuth = (a) => {
  auth = a
  try { a ? localStorage.setItem(KEY, JSON.stringify(a)) : localStorage.removeItem(KEY) } catch {}
}
// The audio element cannot send headers, so the song link carries a limited "media" token.
export const mediaUrl = (u) => (auth?.media_token ? `${u}${u.includes('?') ? '&' : '?'}mt=${encodeURIComponent(auth.media_token)}` : u)

async function req(path, opts = {}) {
  const headers = { ...(opts.headers || {}) }
  if (auth?.token) headers.Authorization = `Bearer ${auth.token}`
  let res
  try {
    res = await fetch(BASE + path, { ...opts, headers })
  } catch {
    throw new Error('server not reachable')
  }
  if (res.status === 401 && !path.startsWith('/auth/login') && !path.startsWith('/auth/setup')) {
    saveAuth(null)
    onLogout()
    throw new Error('please log in again')
  }
  if (!res.ok) {
    let msg = res.statusText
    try { msg = (await res.json()).detail || msg } catch {}
    const err = new Error(typeof msg === 'string' ? msg : msg?.message || 'invalid request')
    err.status = res.status
    if (msg && typeof msg === 'object') err.detail = msg // e.g. { code: 'similar', token, match } for "same song?"
    throw err
  }
  return res.status === 204 ? null : res.json()
}

const json = (method, p, body) => req(p, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

export const api = {
  get: (p) => req(p),
  post: (p) => req(p, { method: 'POST' }),
  put: (p) => req(p, { method: 'PUT' }),
  del: (p) => req(p, { method: 'DELETE' }),
  send: (p, body) => json('POST', p, body),
  patch: (p, body) => json('PATCH', p, body),
  putJson: (p, body) => json('PUT', p, body),
  upload: (p, formData) => req(p, { method: 'POST', body: formData }),
  putForm: (p, formData) => req(p, { method: 'PUT', body: formData }),
}
