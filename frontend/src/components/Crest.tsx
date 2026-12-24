import { useId, type CSSProperties, type ReactNode } from 'react'
import type { Status } from '../lib/types'

// Shield silhouette adapted from NightDeal (MIT) — shared by brand and status emblems.
const OUTLINE = 'M3 3H61V39C61 56 48 67 32 73C16 67 3 56 3 39Z'

export type CrestVariant = 'brand' | Status

const FILLS: Record<CrestVariant, { bg: string; fg: string }> = {
  brand: { bg: '#f2b632', fg: '#11292f' },
  APPLIED: { bg: '#f5f8f7', fg: '#11292f' },
  IN_PROGRESS: { bg: '#f2b632', fg: '#11292f' },
  OFFER: { bg: '#2a5fae', fg: '#ffffff' },
  REJECTED: { bg: '#b5302a', fg: '#ffffff' },
}

export interface CrestProps {
  variant: CrestVariant
  size?: number
  children?: ReactNode
  className?: string
  style?: CSSProperties
}

/** Heraldic shield emblem for the brand and the four top-level statuses only. */
export function Crest({ variant, size = 56, children, className, style }: CrestProps) {
  const clipId = useId().replace(/:/g, '')
  const { bg, fg } = FILLS[variant] ?? FILLS.APPLIED
  const content =
    children ??
    (variant === 'brand' ? (
      <svg
        viewBox="0 0 64 64"
        width={Math.round(size * 0.46)}
        height={Math.round(size * 0.46)}
        aria-hidden="true"
      >
        <path
          d="M17 33l10 10 20-22"
          fill="none"
          stroke="#11292f"
          strokeWidth={6.5}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    ) : null)
  const textChild = typeof content === 'string' || typeof content === 'number'
  const textLen = textChild ? String(content).length : 0
  const fontSize = textLen >= 2 ? size * 0.32 : size * 0.48

  return (
    <span
      className={className}
      style={{
        position: 'relative',
        display: 'inline-block',
        width: size,
        height: (size * 76) / 64,
        flex: '0 0 auto',
        verticalAlign: 'middle',
        ...style,
      }}
    >
      <svg viewBox="0 0 64 76" aria-hidden="true" style={{ display: 'block', width: '100%', height: '100%' }}>
        <defs>
          <clipPath id={clipId}>
            <path d={OUTLINE} />
          </clipPath>
        </defs>
        <g clipPath={`url(#${clipId})`}>
          <rect x="0" y="0" width="64" height="80" fill={bg} />
          {variant === 'brand' && <rect x="0" y="0" width="64" height="17" fill="#1a4750" />}
        </g>
        <path d={OUTLINE} fill="none" stroke="#11292f" strokeWidth={3} strokeLinejoin="round" />
      </svg>
      {content !== null && content !== undefined && (
        <span
          style={{
            position: 'absolute',
            inset: '3% 0 13%',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: fg,
            fontFamily: 'var(--font-display)',
            fontWeight: 900,
            fontSize: textChild ? fontSize : undefined,
            lineHeight: 1,
          }}
        >
          {content}
        </span>
      )}
    </span>
  )
}
