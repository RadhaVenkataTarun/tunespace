// TuneSpace Doctor: if a screen crashes, show a friendly message instead of a blank page, and report it.
import { Component } from 'react'
import { reportError } from '../errorReporter'

export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props)
    this.state = { broken: false }
  }

  static getDerivedStateFromError() {
    return { broken: true }
  }

  componentDidCatch(error, info) {
    reportError('crash', error, { componentStack: info?.componentStack })
  }

  render() {
    if (!this.state.broken) return this.props.children
    return (
      <main role="alert" className="min-h-dvh grid place-items-center p-6 text-center">
        <div className="max-w-sm">
          <h1 className="text-2xl font-extrabold">Something went wrong</h1>
          <p className="mt-2 text-mute">This screen ran into a problem. It has been reported. Your songs and playlists are safe.</p>
          <button onClick={() => window.location.reload()} className="mt-5 rounded-full bg-accent text-bg px-6 py-2.5 font-bold">Reload TuneSpace</button>
        </div>
      </main>
    )
  }
}
