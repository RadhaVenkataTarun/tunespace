import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import { X } from 'lucide-react'
import { useSelection } from '../selection'

export const SHORTCUTS = [
  ['Space', 'Play / pause'],
  ['→  /  ←', 'Forward / back 10 seconds'],
  ['Shift + →  /  ←   or   N / P', 'Next / previous song'],
  ['↑  /  ↓', 'Volume up / down'],
  ['M', 'Mute / unmute'],
  ['L', 'Like / unlike the song playing'],
  ['S', 'Shuffle on / off'],
  ['R', 'Repeat: off → all → one'],
  ['Q', 'Open / close the queue'],
  ['/   or   Ctrl + K', 'Search'],
  ['?', 'Show these shortcuts'],
  ['Esc', 'Close panels, stop selecting'],
]

const typing = (el) => !!el?.closest?.('input, textarea, select, [contenteditable="true"]')

// Keyboard shortcuts for computers. Ignored while you type in a box.
export function useShortcuts(ctx, showHelp) {
  const nav = useNavigate()
  const sel = useSelection()
  const live = useRef({})
  live.current = { ctx, sel, showHelp, nav }
  const unmuted = useRef(0.7)

  useEffect(() => {
    const onKey = (e) => {
      const { ctx, sel, showHelp, nav } = live.current
      if (e.altKey || e.repeat && e.key === ' ') return
      if (typing(e.target)) { if (e.key === 'Escape') e.target.blur?.(); return }
      const k = e.key
      const lower = k.length === 1 ? k.toLowerCase() : k
      const plain = !e.ctrlKey && !e.metaKey
      const go = (fn) => { e.preventDefault(); fn() }
      if (k === ' ' && plain) return go(() => ctx.toggle())
      if (k === 'ArrowRight' && plain) return go(() => (e.shiftKey ? ctx.next() : ctx.seek(Math.min((ctx.duration || 0) - 1, (ctx.time || 0) + 10))))
      if (k === 'ArrowLeft' && plain) return go(() => (e.shiftKey ? ctx.prev() : ctx.seek(Math.max(0, (ctx.time || 0) - 10))))
      if (k === 'ArrowUp' && plain) return go(() => ctx.setVolume(Math.min(1, Math.round(((ctx.volume || 0) + 0.1) * 10) / 10)))
      if (k === 'ArrowDown' && plain) return go(() => ctx.setVolume(Math.max(0, Math.round(((ctx.volume || 0) - 0.1) * 10) / 10)))
      if ((k === '/' && plain) || (lower === 'k' && (e.ctrlKey || e.metaKey))) {
        return go(() => {
          const box = document.getElementById('app-search')
          if (box && box.offsetParent !== null) box.focus()
          else { nav('/search'); setTimeout(() => document.getElementById('app-search')?.focus(), 50) }
        })
      }
      if (k === '?') return go(() => showHelp(true))
      if (k === 'Escape') { showHelp(false); ctx.setQueueOpen?.(false); sel.clear(); return }
      if (!plain || e.shiftKey) return
      if (lower === 'n') return go(() => ctx.next())
      if (lower === 'p') return go(() => ctx.prev())
      if (lower === 'm') return go(() => { if (ctx.volume > 0) { unmuted.current = ctx.volume; ctx.setVolume(0) } else ctx.setVolume(unmuted.current || 0.7) })
      if (lower === 'l' && ctx.current?.id) return go(() => ctx.toggleFav(ctx.current.id))
      if (lower === 's') return go(() => ctx.toggleShuffle())
      if (lower === 'r') return go(() => ctx.cycleRepeat())
      if (lower === 'q') return go(() => ctx.setQueueOpen?.(!ctx.queueOpen))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}

export function ShortcutsHelp({ open, onClose }) {
  if (!open) return null
  return createPortal(
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div role="dialog" aria-label="Keyboard shortcuts" className="w-full max-w-md rounded-xl border border-line bg-raised p-5 shadow-2xl">
        <div className="mb-3 flex items-center justify-between">
          <p className="text-lg font-bold">Keyboard shortcuts</p>
          <button onClick={onClose} aria-label="Close" className="rounded-full p-1.5 text-mute hover:bg-line hover:text-ink"><X size={18} /></button>
        </div>
        <ul className="space-y-1.5 text-sm">
          {SHORTCUTS.map(([keys, what]) => (
            <li key={keys} className="flex items-center justify-between gap-4">
              <kbd className="rounded-md border border-line bg-bg px-2 py-0.5 font-mono text-xs whitespace-pre">{keys}</kbd>
              <span className="text-right text-mute">{what}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>,
    document.body,
  )
}
