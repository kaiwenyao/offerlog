import type { CSSProperties } from 'react'

export type TabItem = string | { value: string; label: string }

export interface TabsProps {
  items: TabItem[]
  value: string
  onChange: (value: string) => void
  size?: 'sm' | 'md'
  fullWidth?: boolean
  disabled?: boolean
  ariaLabel?: string
  style?: CSSProperties
}

/** Segmented filter control in the blueprint idiom; scrolls inside itself if narrow. */
export function Tabs({ items, value, onChange, size = 'md', fullWidth = false, disabled = false, ariaLabel, style }: TabsProps) {
  const h = size === 'sm' ? 30 : 36
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      aria-disabled={disabled || undefined}
      style={{
        display: 'inline-flex',
        maxWidth: '100%',
        overflowX: 'auto',
        border: '1px solid var(--border)',
        width: fullWidth ? '100%' : undefined,
        opacity: disabled ? 0.45 : undefined,
        ...style,
      }}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return
        const btns = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button[role="tab"]:not(:disabled)'))
        const idx = btns.indexOf(document.activeElement as HTMLButtonElement)
        if (idx < 0) return
        e.preventDefault()
        const next = btns[(idx + (e.key === 'ArrowRight' ? 1 : -1) + btns.length) % btns.length]
        next?.focus()
      }}
    >
      {items.map((it, i) => {
        const v = typeof it === 'string' ? it : it.value
        const l = typeof it === 'string' ? it : it.label
        const on = v === value
        return (
          <button
            key={v}
            type="button"
            role="tab"
            aria-selected={on}
            disabled={disabled}
            tabIndex={on ? 0 : -1}
            onClick={() => onChange(v)}
            style={{
              flex: fullWidth ? 1 : '0 0 auto',
              textAlign: 'center',
              height: h,
              padding: '0 var(--space-3)',
              fontFamily: 'var(--font-display)',
              fontWeight: 600,
              letterSpacing: '.03em',
              fontSize: size === 'sm' ? 12 : 13,
              cursor: disabled ? 'default' : 'pointer',
              background: on ? 'var(--accent)' : 'transparent',
              color: on ? 'var(--text-on-accent)' : 'var(--text)',
              border: 0,
              borderLeft: i === 0 ? undefined : '1px solid var(--border)',
              transition: 'var(--transition-control)',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
              whiteSpace: 'nowrap',
            }}
          >
            {l}
          </button>
        )
      })}
    </div>
  )
}
