// Small hover/focus tooltip that explains what a control does.
export default function Tip({ label, children, className = '' }) {
  return (
    <span className={`relative inline-flex group/tip ${className}`}>
      {children}
      <span
        role="tooltip"
        className="pointer-events-none absolute bottom-full left-1/2 -translate-x-1/2 mb-2 z-50 whitespace-nowrap rounded-md bg-ink px-2.5 py-1 text-xs font-semibold text-bg opacity-0 transition-opacity delay-100 group-hover/tip:opacity-100 group-focus-within/tip:opacity-100"
      >
        {label}
      </span>
    </span>
  )
}
