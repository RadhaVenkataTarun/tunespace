import { useState } from 'react'
import { AudioLines } from 'lucide-react'
import { api, saveAuth } from '../api'

export default function AuthScreen({ setup, needsCode, onDone }) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async (e) => {
    e.preventDefault()
    setError('')
    if (setup && password !== confirm) return setError('The two passwords do not match.')
    setBusy(true)
    try {
      const res = await api.send(setup ? '/auth/setup' : '/auth/login', setup ? { username, password, setup_code: code } : { username, password })
      saveAuth(res)
      onDone()
    } catch (err) {
      setError(err.message)
    }
    setBusy(false)
  }

  const input = 'w-full rounded-lg bg-raised px-4 py-3 outline-none focus:ring-2 focus:ring-accent'
  return (
    <main className="min-h-dvh grid place-items-center p-6">
      <form onSubmit={submit} className="w-full max-w-sm rounded-2xl bg-surface border border-line p-7 flex flex-col gap-4">
        <div className="flex items-center gap-2 text-2xl font-extrabold tracking-tight">
          <span className="grid place-items-center w-10 h-10 rounded-xl bg-accent text-bg"><AudioLines size={22} /></span>
          TuneSpace
        </div>
        <p className="text-mute">{setup ? 'Welcome! Create the owner account for your music library.' : 'Log in to your music library.'}</p>
        <input className={input} placeholder="Username" autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} minLength={3} maxLength={40} required autoFocus />
        <input className={input} type="password" placeholder={setup ? 'Password (at least 8 characters)' : 'Password'} autoComplete={setup ? 'new-password' : 'current-password'} value={password} onChange={(e) => setPassword(e.target.value)} minLength={8} maxLength={128} required />
        {setup && <input className={input} type="password" placeholder="Repeat password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required />}
        {setup && needsCode && <input className={input} type="password" placeholder="Setup code (from your server settings)" autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} required />}
        {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
        <button disabled={busy} className="rounded-full bg-accent text-bg py-3 font-bold disabled:opacity-60">{busy ? 'Please wait…' : setup ? 'Create account' : 'Log in'}</button>
        {setup && <p className="text-xs text-mute">There is only one account. Nobody else can sign up, so keep this password safe.</p>}
      </form>
    </main>
  )
}
