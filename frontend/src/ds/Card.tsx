import { useState, type ReactNode } from 'react'

export type CardVariant = 'glass' | 'strong' | 'outline'

interface Skin {
  background: string
  borderColor: string
}

const VARIANTS: Record<CardVariant, Skin> = {
  glass: { background: 'var(--surface-panel)', borderColor: 'var(--border)' },
  strong: { background: 'var(--surface-panel)', borderColor: 'var(--border)' },
  /* Filled inset block, used for sub-panels sitting inside a frame. */
  outline: { background: 'var(--surface-thin)', borderColor: 'var(--border)' },
}

/** Optional corner registration marks retained for legacy callers. */
export function BlueprintCorners() {
  return (
    <>
      <i className="corner tl" aria-hidden />
      <i className="corner tr" aria-hidden />
      <i className="corner bl" aria-hidden />
      <i className="corner br" aria-hidden />
    </>
  )
}

export interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  padding?: string | number
  radius?: string | number
  variant?: CardVariant
  interactive?: boolean
  /** Draw corner registration marks (off by default in the NightDeal style). */
  marks?: boolean
  children?: ReactNode
}

export function Card({
  padding = 'var(--space-4)',
  radius = 6,
  variant = 'glass',
  interactive = false,
  marks,
  className,
  style,
  children,
  ...rest
}: CardProps) {
  const [hover, setHover] = useState(false)
  const v = VARIANTS[variant]
  const showMarks = marks ?? false
  return (
    <div
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      className={className}
      style={{
        position: showMarks ? 'relative' : undefined,
        borderRadius: radius,
        padding,
        borderStyle: 'solid',
        borderWidth: variant === 'outline' ? 1 : 1.5,
        borderColor: interactive && hover ? 'var(--accent)' : v.borderColor,
        background: interactive && hover ? 'var(--surface-hover)' : v.background,
        transition: 'var(--transition-control)',
        cursor: interactive ? 'pointer' : undefined,
        ...style,
      }}
      {...rest}
    >
      {showMarks && <BlueprintCorners />}
      {children}
    </div>
  )
}

/** Section heading used on every panel — bold serif display face. */
export function PanelTitle({ children, style, ...rest }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      style={{
        fontFamily: 'var(--font-display)',
        fontWeight: 700,
        fontSize: 18,
        lineHeight: 1.2,
        ...style,
      }}
      {...rest}
    >
      {children}
    </div>
  )
}

/** Uppercase micro annotation above titles and section groups. */
export function Eyebrow({ children, style, ...rest }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      style={{
        fontSize: 10,
        fontWeight: 400,
        letterSpacing: '0.04em',
        textTransform: 'uppercase',
        color: 'var(--muted)',
        ...style,
      }}
      {...rest}
    >
      {children}
    </div>
  )
}
