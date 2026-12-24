import { useState, type CSSProperties, type ReactNode } from 'react'

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'on-dark'
export type ControlSize = 'sm' | 'md' | 'lg'

/** Steel-blue buttons on the refreshed layout: solid accent primary, bordered secondary. */
const BASE: CSSProperties = {
  fontFamily: 'var(--font-ui)',
  fontWeight: 600,
  letterSpacing: 0,
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 6,
  border: '1px solid var(--border)',
  borderRadius: 6,
  cursor: 'pointer',
  transition: 'var(--transition-control)',
  whiteSpace: 'nowrap',
  textDecoration: 'none',
}

const SIZES: Record<ControlSize, CSSProperties> = {
  sm: { height: 'var(--control-h-sm)', padding: '0 10px', fontSize: 12 },
  md: { height: 'var(--control-h-md)', padding: '0 var(--space-4)', fontSize: 14 },
  lg: { height: 'var(--control-h-lg)', padding: '0 var(--space-5)', fontSize: 16 },
}

/** Fill/edge pairs for each variant, resolved against hover + press state. */
function skin(variant: ButtonVariant, hover: boolean, press: boolean, _size: ControlSize): CSSProperties {
  switch (variant) {
    case 'primary':
      return {
        background: press ? 'var(--accent-700)' : hover ? 'var(--accent-hover)' : 'var(--accent)',
        borderColor: press ? 'var(--accent-700)' : hover ? 'var(--accent-hover)' : 'var(--accent)',
        color: '#ffffff',
      }
    case 'secondary':
      return {
        background: press ? 'var(--accent-200)' : hover ? 'var(--surface-hover)' : 'var(--surface-panel)',
        borderColor: 'var(--border-input)',
        color: 'var(--text)',
      }
    case 'ghost':
      return {
        background: press ? 'var(--accent-200)' : hover ? 'var(--accent-100)' : 'transparent',
        borderColor: 'transparent',
        color: 'var(--accent-700)',
      }
    case 'danger':
      return {
        background: hover ? 'var(--danger-hover)' : 'var(--danger)',
        borderColor: hover ? 'var(--danger-hover)' : 'var(--danger)',
        color: '#ffffff',
      }
    case 'on-dark':
      return {
        background: press ? 'rgba(255,255,255,0.2)' : hover ? 'rgba(255,255,255,0.12)' : 'transparent',
        borderColor: 'var(--accent-300)',
        color: '#ffffff',
      }
  }
}

export interface ButtonProps
  extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'type'> {
  variant?: ButtonVariant
  size?: ControlSize
  fullWidth?: boolean
  iconLeft?: ReactNode
  iconRight?: ReactNode
  type?: 'button' | 'submit' | 'reset'
}

export function Button({
  variant = 'primary',
  size = 'md',
  disabled = false,
  fullWidth = false,
  iconLeft,
  iconRight,
  type = 'button',
  style,
  children,
  ...rest
}: ButtonProps) {
  const [hover, setHover] = useState(false)
  const [press, setPress] = useState(false)

  return (
    <button
      type={type}
      disabled={disabled}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => {
        setHover(false)
        setPress(false)
      }}
      onMouseDown={() => setPress(true)}
      onMouseUp={() => setPress(false)}
      style={{
        ...BASE,
        ...SIZES[size],
        ...skin(variant, hover, press, size),
        translate: press && !disabled ? '0 2px' : undefined,
        width: fullWidth ? '100%' : undefined,
        opacity: disabled ? 0.5 : 1,
        cursor: disabled ? 'default' : 'pointer',
        ...style,
      }}
      {...rest}
    >
      {iconLeft}
      {children}
      {iconRight}
    </button>
  )
}

export interface LinkButtonProps
  extends React.AnchorHTMLAttributes<HTMLAnchorElement> {
  variant?: ButtonVariant
  size?: ControlSize
  fullWidth?: boolean
  iconLeft?: ReactNode
  iconRight?: ReactNode
}

/** Anchor sharing the Button skin — for real navigations and downloads. */
export function LinkButton({
  variant = 'secondary',
  size = 'md',
  fullWidth = false,
  iconLeft,
  iconRight,
  style,
  children,
  ...rest
}: LinkButtonProps) {
  const [hover, setHover] = useState(false)
  return (
    <a
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
        ...BASE,
        ...SIZES[size],
        ...skin(variant, hover, false, size),
        width: fullWidth ? '100%' : undefined,
        ...style,
      }}
      {...rest}
    >
      {iconLeft}
      {children}
      {iconRight}
    </a>
  )
}

const ICON_DIM: Record<ControlSize, number> = { sm: 32, md: 38, lg: 46 }

export interface IconButtonProps extends Omit<ButtonProps, 'iconLeft' | 'iconRight'> {
  label: string
}

export function IconButton({ variant = 'secondary', size = 'md', label, style, children, ...rest }: IconButtonProps) {
  return (
    <Button
      variant={variant}
      size={size}
      aria-label={label}
      title={label}
      style={{ width: ICON_DIM[size], padding: 0, ...style }}
      {...rest}
    >
      {children}
    </Button>
  )
}
