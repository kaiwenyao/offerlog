export type ApplicationLayout = 'list' | 'grid'

const STORAGE_KEY = 'offerlog.applications.layout'

export function readApplicationLayout(
  getItem: (key: string) => string | null = (k) => window.localStorage.getItem(k),
): ApplicationLayout {
  try {
    return getItem(STORAGE_KEY) === 'grid' ? 'grid' : 'list'
  } catch {
    return 'list'
  }
}

export function storeApplicationLayout(
  layout: ApplicationLayout,
  setItem: (key: string, value: string) => void = (k, v) => window.localStorage.setItem(k, v),
): void {
  try {
    setItem(STORAGE_KEY, layout)
  } catch {
    // 存储不可用（如隐私模式）时仅本次会话生效
  }
}
