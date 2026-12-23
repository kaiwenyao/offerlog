import { useEffect, useId, useRef, type ReactNode } from 'react'
import { lockScroll } from './scrollLock'

export interface DialogProps {
  open?: boolean
  title?: ReactNode
  description?: ReactNode
  onClose: () => void
  footer?: ReactNode
  width?: number
  children?: ReactNode
  ariaLabel?: string
  className?: string
}

/**
 * Native modal <dialog>: showModal() gives focus containment, inert background,
 * Escape handling, and top-layer stacking. Never override its display in CSS.
 */
export function Dialog({
  open = true,
  title,
  description,
  onClose,
  footer,
  width = 520,
  children,
  ariaLabel,
  className,
}: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const descId = useId()
  const closeRef = useRef(onClose)
  closeRef.current = onClose

  useEffect(() => {
    if (!open) return
    const d = ref.current
    const previous = (document.activeElement as HTMLElement | null) ?? null
    const release = lockScroll()
    if (d && !d.open) {
      if (typeof d.showModal === 'function') d.showModal()
      else d.setAttribute('open', '')
    }
    // Move focus to first meaningful field/control (skip close X when a field exists).
    const target =
      d?.querySelector<HTMLElement>('input:not([type="hidden"]), select, textarea, button:not([data-dialog-close]), a[href]')
    target?.focus()
    return () => {
      release()
      if (d?.open && typeof d.close === 'function') d.close()
      previous?.focus?.()
    }
  }, [open])

  if (!open) return null

  return (
    <dialog
      ref={ref}
      className={'modal' + (className ? ' ' + className : '')}
      aria-labelledby={title ? titleId : undefined}
      aria-label={title ? undefined : ariaLabel ?? '对话框'}
      aria-describedby={description ? descId : undefined}
      style={{
        width: `min(calc(100vw - 24px), ${width}px)`,
        maxWidth: 'calc(100vw - 24px)',
        padding: 0,
        border: '1px solid var(--border-strong, var(--border))',
        background: 'var(--surface-panel, var(--bg))',
        color: 'var(--text)',
        boxShadow: 'var(--shadow-pop)',
        overscrollBehavior: 'contain',
        margin: 'auto',
      }}
      onCancel={(e) => {
        e.preventDefault()
        closeRef.current()
      }}
      onClick={(e) => {
        const d = ref.current
        if (!d || e.target !== d) return
        if (e.clientX === 0 && e.clientY === 0) return
        const r = d.getBoundingClientRect()
        const outside = e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom
        if (outside) closeRef.current()
      }}
    >
      <div style={{ position: 'relative', maxHeight: 'min(90dvh, 900px)', overflowY: 'auto', padding: 'var(--space-5)' }}>
        <button
          type="button"
          aria-label="关闭弹窗"
          data-dialog-close=""
          title="关闭（Esc）"
          onClick={() => closeRef.current()}
          style={{
            position: 'absolute',
            top: 12,
            right: 12,
            width: 30,
            height: 30,
            display: 'grid',
            placeItems: 'center',
            border: '1px solid var(--border)',
            background: 'var(--surface-thin)',
            color: 'var(--text)',
            cursor: 'pointer',
            fontSize: 15,
            lineHeight: 1,
          }}
        >
          ✕
        </button>
        {title && (
          <h2 id={titleId} style={{ font: 'var(--type-h4)', margin: '0 40px var(--space-2) 0' }}>
            {title}
          </h2>
        )}
        {description && (
          <p id={descId} style={{ font: 'var(--type-body-sm)', color: 'var(--text-muted)', margin: '0 40px var(--space-4) 0' }}>
            {description}
          </p>
        )}
        {children}
        {footer && (
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              justifyContent: 'flex-end',
              gap: 'var(--space-2)',
              marginTop: 'var(--space-5)',
            }}
          >
            {footer}
          </div>
        )}
      </div>
    </dialog>
  )
}
