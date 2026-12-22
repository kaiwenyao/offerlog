function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

/** `datetime-local` wall-clock string ("2026-12-24T17:00") -> RFC3339 UTC ISO. */
export function localInputToIso(value: string): string {
  const trimmed = value.trim()
  if (!trimmed) return ''
  const d = new Date(trimmed)
  if (Number.isNaN(d.getTime())) return ''
  return d.toISOString()
}

/** RFC3339 timestamp -> value for `<input type="datetime-local">` in local time. */
export function isoToLocalInput(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return (
    `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}` +
    `T${pad2(d.getHours())}:${pad2(d.getMinutes())}`
  )
}

/** Current local time formatted for `datetime-local` (plus optional offset minutes). */
export function nowLocalInput(offsetMinutes = 0): string {
  return isoToLocalInput(new Date(Date.now() + offsetMinutes * 60_000).toISOString())
}

export function isValidLocalInput(value: string): boolean {
  return value.trim() !== '' && !Number.isNaN(new Date(value).getTime())
}

export function formatDateTime(iso: string | null | undefined, timeZone?: string): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  try {
    return new Intl.DateTimeFormat('zh-CN', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      ...(timeZone ? { timeZone } : {}),
    }).format(d)
  } catch {
    return '—'
  }
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—'
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB']
  let v = bytes / 1024
  let i = 0
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i++
  }
  return `${v >= 100 ? Math.round(v) : v.toFixed(1)} ${units[i]}`
}

export function leadSecondsLabel(seconds: number): string {
  if (!seconds) return '准时提醒（面试开始时）'
  const fmt = (n: number, unit: string) => `提前 ${n} ${unit}`
  if (seconds % 86400 === 0) return fmt(seconds / 86400, '天')
  if (seconds % 3600 === 0) return fmt(seconds / 3600, '小时')
  if (seconds % 60 === 0) return fmt(seconds / 60, '分钟')
  return fmt(seconds, '秒')
}
