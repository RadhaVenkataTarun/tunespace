import { useEffect } from 'react'

const HEIGHTS = [70, 125, 170, 135, 95, 60] // the six bars of the logo, in pixels
const WORD = 'TuneSpace'

// The opening animation. It ends by itself after about 3 seconds, and a tap skips it.
export default function Splash({ onDone }) {
  useEffect(() => {
    const t = setTimeout(onDone, 3100)
    return () => clearTimeout(t)
  }, [onDone])
  return (
    <div className="intro" onClick={onDone} aria-hidden="true">
      <div className="intro-stage">
        <div className="intro-glow" />
        <div className="intro-bars">
          {HEIGHTS.map((h, i) => (
            <div key={i} className="intro-bar" style={{ height: h, '--i': i }}>
              <i className="f" /><i className="r" /><i className="t" />
            </div>
          ))}
        </div>
        <div className="intro-word">
          {[...WORD].map((c, i) => <span key={i} style={{ '--i': i }}>{c}</span>)}
        </div>
      </div>
    </div>
  )
}
