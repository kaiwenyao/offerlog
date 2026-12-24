// Shared visual shell for every form control (Input / Textarea / Select /
// Listbox). Kept in one place so a custom popover trigger is pixel-identical to
// a native field: white well with grey border and steel-blue focus accent.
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
    color: 'var(--text-muted)',
  }
}

export function shellStyle(focus: boolean, invalid: boolean): CSSProperties {
  const edge = invalid ? 'var(--danger)' : focus ? 'var(--accent)' : 'var(--border-input)'
  return {
    background: 'var(--surface-input)',
    borderRadius: 6,
    border: '1.5px solid ' + edge,
    boxShadow: focus ? '0 0 0 3px rgba(47, 97, 143, 0.15)' : 'none',
    transition: 'var(--transition-control)',
  }
}

export const FIELD_RESET: CSSProperties = {
  all: 'unset',
  flex: 1,
  minWidth: 0,
  font: 'var(--type-body-sm)',
  color: 'var(--text)',
  caretColor: 'var(--accent)',
}
