import type { CSSProperties, ReactNode } from 'react'

export type Tone = 'neutral' | 'accent' | 'positive' | 'warning' | 'danger' | 'info'

/* Soft tonal tags with a hairline border (previous OfferLog status colors). */
const TONES: Record<Tone, [string, string, string]> = {
  neutral: ['var(--neutral-100)', 'var(--neutral-800)', 'var(--border)'],
  accent: ['var(--accent-100)', 'var(--accent-800)', 'var(--accent-200)'],
  info: ['var(--info-soft)', 'var(--info-strong)', 'var(--accent-200)'],
  positive: ['var(--positive-soft)', 'var(--positive-strong)', '#bfe0d0'],
  warning: ['var(--warning-soft)', 'var(--warning-strong)', '#ebd59b'],
  danger: ['var(--danger-soft)', 'var(--danger-strong)', '#ecc5c2'],
}

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  tone?: Tone
  dot?: boolean
  children?: ReactNode
}

export function Badge({ tone = 'neutral', dot = false, style, children, ...rest }: BadgeProps) {
  const [bg, fg, border] = TONES[tone] ?? TONES.neutral
  const base: CSSProperties = {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    height: 22,
    padding: '0 8px',
    borderRadius: 4,
    border: '1px solid ' + border,
    background: bg,
    color: fg,
    fontSize: 12,
    fontWeight: 600,
    letterSpacing: 0,
    lineHeight: 1,
  }
  return (
    <span style={{ ...base, ...style }} {...rest}>
      {dot && (
        <span
          aria-hidden
          style={{ width: 6, height: 6, background: 'currentColor', flex: '0 0 auto' }}
        />
      )}
      {children}
    </span>
  )
}

export interface TagProps extends React.HTMLAttributes<HTMLSpanElement> {
  selected?: boolean
  onRemove?: (e: React.MouseEvent) => void
}

export function Tag({ selected = false, onRemove, onClick, style, children, ...rest }: TagProps) {
  return (
    <span className="ds-tag" data-selected={selected || undefined}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 'var(--space-2)',
        height: 28,
        padding: '0 11px',
        borderRadius: 4,
        background: selected ? 'var(--accent)' : 'var(--surface-panel)',
        color: selected ? '#ffffff' : 'var(--text)',
        border: '1px solid ' + (selected ? 'var(--accent)' : 'var(--border-input)'),
        fontSize: 12,
        cursor: onClick ? 'pointer' : 'default',
        transition: 'var(--transition-control)',
        ...style,
      }}
      {...rest}
    >
      {onClick ? (
        <button
          type="button"
          aria-pressed={selected}
          onClick={onClick as unknown as React.MouseEventHandler<HTMLButtonElement>}
          style={{
            all: 'unset',
            cursor: 'pointer',
            color: 'inherit',
            font: 'inherit',
          }}
        >
          {children}
        </button>
      ) : (
        children
      )}
      {onRemove && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            onRemove(e)
          }}
          aria-label="移除"
          style={{
            all: 'unset',
            cursor: 'pointer',
            opacity: 0.5,
            // all:unset 不重置继承的 line-height（Noto Sans SC ≈ 1.55），14px
            // 字号的行盒高 ~17px，会溢出 14×14 的格子把 × 顶偏。lineHeight:1
            // 让行盒回到字号大小，grid 居中才真正居中。
            display: 'grid',
            placeItems: 'center',
            width: 16,
            height: 16,
            fontSize: 13,
            lineHeight: 1,
            flex: '0 0 auto',
            borderRadius: 4,
          }}
        >
          ×
        </button>
      )}
    </span>
  )
}
