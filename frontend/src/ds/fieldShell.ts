// Shared visual shell for every form control (Input / Textarea / Select /
// Listbox). Kept in one place so a custom popover trigger is pixel-identical to
// a native field: white rounded well with an ink/lake-strong edge and azure
// focus ring.
import type { CSSProperties } from 'react'
import type { ControlSize } from './Button'

export const CONTROL_HEIGHTS: Record<ControlSize, string> = {
  sm: 'var(--control-h-sm)',
  md: 'var(--control-h-md)',
  lg: 'var(--control-h-lg)',
}

export function labelStyle(): CSSProperties {
  return {
    fontSize: 13,
    fontWeight: 600,
    color: 'var(--muted)',
  }
}

/** Rounded well: white fill, ink edge on focus and a soft azure focus ring. */
export function shellStyle(focus: boolean, invalid: boolean): CSSProperties {
  const edge = invalid ? 'var(--gules)' : focus ? 'var(--ink)' : 'var(--line-strong)'
  return {
    background: 'var(--surface-input)',
    borderRadius: 6,
    border: '1.5px solid ' + edge,
    boxShadow: focus ? '0 0 0 3px rgba(42, 95, 174, 0.18)' : 'none',
    transition: 'var(--transition-control)',
  }
}

export const FIELD_RESET: CSSProperties = {
  all: 'unset',
  flex: 1,
  minWidth: 0,
  font: 'var(--type-body-sm)',
  color: 'var(--text)',
  caretColor: 'var(--lake)',
}
