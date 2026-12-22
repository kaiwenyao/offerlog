import type { Attachment } from './types'

export const MAX_FILE_BYTES = 20 * 1024 * 1024
export const ALLOWED_EXTENSIONS = ['.pdf', '.txt', '.md', '.doc', '.docx', '.png', '.jpg', '.jpeg', '.webp']

export function previewUrl(fileId: string): string {
  return `/api/files/${encodeURIComponent(fileId)}/preview`
}

export function downloadUrl(fileId: string): string {
  return `/api/files/${encodeURIComponent(fileId)}/download`
}

export type PreviewKind = 'pdf' | 'image' | 'text' | 'unsupported'

export function previewKind(file: Pick<Attachment, 'filename' | 'contentType'>): PreviewKind {
  const base = (file.contentType || '').split(';')[0].trim().toLowerCase()
  const ext = file.filename.slice(file.filename.lastIndexOf('.')).toLowerCase()
  if (base === 'application/pdf' || ext === '.pdf') return 'pdf'
  if (['image/png', 'image/jpeg', 'image/webp'].includes(base) || ['.png', '.jpg', '.jpeg', '.webp'].includes(ext)) {
    return 'image'
  }
  if (['text/plain', 'text/markdown'].includes(base) || ext === '.txt' || ext === '.md') return 'text'
  return 'unsupported'
}

/** Client-side pre-check for UX; backend still validates magic bytes and size. */
export function validateFileCandidate(file: { name: string; size: number }): string | null {
  if (file.size <= 0) return `文件「${file.name}」为空文件`
  if (file.size > MAX_FILE_BYTES) return `文件「${file.name}」超过 20 MiB 大小上限`
  const lower = file.name.toLowerCase()
  const ok = ALLOWED_EXTENSIONS.some((ext) => lower.endsWith(ext))
  return ok ? null : `文件「${file.name}」类型不支持，允许：${ALLOWED_EXTENSIONS.join(' ')}`
}
