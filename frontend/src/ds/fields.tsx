import { useId, useState, type CSSProperties, type ReactNode } from 'react'
import type { ControlSize } from './Button'
import { CONTROL_HEIGHTS as HEIGHTS, FIELD_RESET, labelStyle, shellStyle } from './fieldShell'

export interface InputProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'size'> {
  label?: ReactNode
  size?: ControlSize
  invalid?: boolean
  iconLeft?: ReactNode
  hint?: ReactNode
  error?: ReactNode
  fullWidth?: boolean
  shellStyleOverride?: CSSProperties
}

function describedBy(hint: ReactNode, error: ReactNode, hintId: string, errId: string): string | undefined {
  const ids = [hint ? hintId : '', error ? errId : ''].filter(Boolean)
  return ids.length ? ids.join(' ') : undefined
}

export function Input({
  label,
  size = 'md',
  invalid = false,
  disabled = false,
  iconLeft,
  hint,
  error,
  fullWidth = true,
  shellStyleOverride,
  style,
  id,
  required,
  onFocus,
  onBlur,
  ...rest
}: InputProps) {
  const autoId = useId()
  const inputId = id ?? autoId
  const hintId = `${inputId}-hint`
  const errId = `${inputId}-error`
  const [focus, setFocus] = useState(false)
  const hasError = Boolean(invalid || error)

  return (
    <div
      className="ds-field"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 'var(--space-1)',
        width: fullWidth ? '100%' : undefined,
        minWidth: 0,
        opacity: disabled ? 0.6 : 1,
        ...style,
      }}
    >
      {label && (
        <label htmlFor={inputId} style={labelStyle()}>
          {label}
          {required && (
            <span aria-hidden="true" style={{ color: 'var(--danger)' }}>
              {' '}
              *
            </span>
          )}
        </label>
      )}
      <span
        className="ds-control-shell"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 'var(--space-2)',
          height: HEIGHTS[size],
          padding: '0 10px',
          ...shellStyle(focus, hasError),
          ...shellStyleOverride,
        }}
      >
        {iconLeft}
        <input
          id={inputId}
          disabled={disabled}
          required={required}
          aria-invalid={hasError ? true : undefined}
          aria-describedby={describedBy(hint, error, hintId, errId)}
          onFocus={(e) => {
            setFocus(true)
            onFocus?.(e)
          }}
          onBlur={(e) => {
            setFocus(false)
            onBlur?.(e)
          }}
          style={FIELD_RESET}
          {...rest}
        />
      </span>
      {hint && (
        <span id={hintId} style={{ font: 'var(--type-caption)', fontWeight: 400, color: 'var(--text-muted)' }}>
          {hint}
        </span>
      )}
      {error && (
        <span id={errId} style={{ font: 'var(--type-caption)', fontWeight: 500, color: 'var(--danger)' }}>
          {error}
        </span>
      )}
    </div>
  )
}

export interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: ReactNode
  hint?: ReactNode
  error?: ReactNode
  invalid?: boolean
}

export function Textarea({
  label,
  hint,
  error,
  invalid = false,
  disabled,
  style,
  id,
  required,
  onFocus,
  onBlur,
  ...rest
}: TextareaProps) {
  const autoId = useId()
  const inputId = id ?? autoId
  const hintId = `${inputId}-hint`
  const errId = `${inputId}-error`
  const [focus, setFocus] = useState(false)
  const hasError = Boolean(invalid || error)

  return (
    <div
      className="ds-field"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 'var(--space-1)',
        width: '100%',
        minWidth: 0,
        opacity: disabled ? 0.6 : 1,
        ...style,
      }}
    >
      {label && (
        <label htmlFor={inputId} style={labelStyle()}>
          {label}
          {required && (
            <span aria-hidden="true" style={{ color: 'var(--danger)' }}>
              {' '}
              *
            </span>
          )}
        </label>
      )}
      <span className="ds-control-shell" style={{ display: 'flex', padding: '8px 10px', ...shellStyle(focus, hasError) }}>
        <textarea
          id={inputId}
          disabled={disabled}
          required={required}
          aria-invalid={hasError ? true : undefined}
          aria-describedby={describedBy(hint, error, hintId, errId)}
          onFocus={(e) => {
            setFocus(true)
            onFocus?.(e)
          }}
          onBlur={(e) => {
            setFocus(false)
            onBlur?.(e)
          }}
          style={{ ...FIELD_RESET, resize: 'vertical', lineHeight: 1.5, minHeight: 84 }}
          {...rest}
        />
      </span>
      {hint && (
        <span id={hintId} style={{ font: 'var(--type-caption)', fontWeight: 400, color: 'var(--text-muted)' }}>
          {hint}
        </span>
      )}
      {error && (
        <span id={errId} style={{ font: 'var(--type-caption)', fontWeight: 500, color: 'var(--danger)' }}>
          {error}
        </span>
      )}
    </div>
  )
}

export type SelectOption = string | { value: string; label: string }

export interface SelectProps extends Omit<React.SelectHTMLAttributes<HTMLSelectElement>, 'size'> {
  label?: ReactNode
  options: SelectOption[]
  size?: ControlSize
  fullWidth?: boolean
  invalid?: boolean
  hint?: ReactNode
  error?: ReactNode
}

export function Select({
  label,
  options,
  size = 'md',
  disabled = false,
  fullWidth = true,
  invalid = false,
  hint,
  error,
  style,
  id,
  required,
  onFocus,
  onBlur,
  children,
  ...rest
}: SelectProps) {
  const autoId = useId()
  const inputId = id ?? autoId
  const hintId = `${inputId}-hint`
  const errId = `${inputId}-error`
  const [focus, setFocus] = useState(false)
  const hasError = Boolean(invalid || error)

  return (
    <div
      className="ds-field"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 'var(--space-1)',
        width: fullWidth ? '100%' : undefined,
        minWidth: 0,
        opacity: disabled ? 0.6 : 1,
        ...style,
      }}
    >
      {label && (
        <label htmlFor={inputId} style={labelStyle()}>
          {label}
          {required && (
            <span aria-hidden="true" style={{ color: 'var(--danger)' }}>
              {' '}
              *
            </span>
          )}
        </label>
      )}
      <span
        className="ds-control-shell"
        style={{
          position: 'relative',
          display: 'flex',
          alignItems: 'center',
          height: HEIGHTS[size],
          ...shellStyle(focus, hasError),
        }}
      >
        <select
          id={inputId}
          disabled={disabled}
          required={required}
          aria-invalid={hasError ? true : undefined}
          aria-describedby={describedBy(hint, error, hintId, errId)}
          onFocus={(e) => {
            setFocus(true)
            onFocus?.(e)
          }}
          onBlur={(e) => {
            setFocus(false)
            onBlur?.(e)
          }}
          style={{
            flex: 1,
            minWidth: 0,
            height: '100%',
            border: 0,
            background: 'transparent',
            padding: '0 28px 0 10px',
            font: 'var(--type-body-sm)',
            color: 'var(--text)',
            cursor: disabled ? 'default' : 'pointer',
            outline: 'none',
          }}
          {...rest}
        >
          {children}
          {options.map((o) => {
            const v = typeof o === 'string' ? o : o.value
            const l = typeof o === 'string' ? o : o.label
            return (
              <option key={v} value={v}>
                {l}
              </option>
            )
          })}
        </select>
        <span aria-hidden style={{ position: 'absolute', right: 10, color: 'var(--muted)', fontSize: 10, pointerEvents: 'none' }}>
          ▾
        </span>
      </span>
      {hint && (
        <span id={hintId} style={{ font: 'var(--type-caption)', fontWeight: 400, color: 'var(--text-muted)' }}>
          {hint}
        </span>
      )}
      {error && (
        <span id={errId} style={{ font: 'var(--type-caption)', fontWeight: 500, color: 'var(--danger)' }}>
          {error}
        </span>
      )}
    </div>
  )
}

export interface SwitchProps {
  label?: ReactNode
  ariaLabel?: string
  checked?: boolean
  onChange?: (next: boolean) => void
  disabled?: boolean
  style?: CSSProperties
}

export function Switch({ label, ariaLabel, checked = false, onChange, disabled = false, style }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel ?? (typeof label === 'string' ? label : undefined)}
      disabled={disabled}
      onClick={() => onChange?.(!checked)}
      className="ds-switch"
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 'var(--space-2)',
        padding: 0,
        border: 0,
        background: 'transparent',
        color: 'var(--text)',
        cursor: disabled ? 'default' : 'pointer',
        opacity: disabled ? 0.5 : 1,
        font: 'var(--type-body-sm)',
        ...style,
      }}
    >
      <span
        aria-hidden="true"
        style={{
          width: 52,
          height: 30,
          flex: '0 0 auto',
          boxSizing: 'border-box',
          borderRadius: 15,
          border: '1.5px solid ' + (checked ? 'var(--accent)' : 'var(--border-strong)'),
          background: checked ? 'var(--accent)' : 'var(--neutral-200)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: checked ? 'flex-end' : 'flex-start',
          padding: '0 3px',
          transition: 'var(--transition-control)',
        }}
      >
        <span
          style={{
            display: 'block',
            width: 18,
            height: 18,
            borderRadius: '50%',
            background: checked ? '#ffffff' : 'var(--neutral-500)',
            flexShrink: 0,
          }}
        />
      </span>
      {label && <span>{label}</span>}
    </button>
  )
}

export interface CheckboxProps {
  label?: ReactNode
  checked?: boolean
  onChange?: (next: boolean) => void
  disabled?: boolean
  'aria-label'?: string
  style?: CSSProperties
}

export function Checkbox({ label, checked = false, onChange, disabled = false, 'aria-label': ariaLabel, style }: CheckboxProps) {
  return (
    <label
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 'var(--space-2)',
        cursor: disabled ? 'default' : 'pointer',
        opacity: disabled ? 0.6 : 1,
        font: 'var(--type-body-sm)',
        color: 'var(--text)',
        minHeight: 28,
        ...style,
      }}
    >
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        aria-label={ariaLabel}
        onChange={(e) => onChange?.(e.target.checked)}
        style={{ width: 18, height: 18, accentColor: 'var(--accent)', margin: 0, flex: '0 0 auto' }}
      />
      {label && <span>{label}</span>}
    </label>
  )
}
