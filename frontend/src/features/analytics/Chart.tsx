import { useEffect, useRef, useState } from 'react'
import * as echarts from 'echarts'
import type { EChartsOption } from 'echarts'
import { ErrorBanner } from '../../components/ui'

export function EChart({
  option,
  height = 300,
  label,
}: {
  option: EChartsOption
  height?: number
  label: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  const chartRef = useRef<echarts.ECharts | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    let chart: echarts.ECharts | null = null
    try {
      chart = echarts.init(el)
      chartRef.current = chart
    } catch (err) {
      setError(err instanceof Error ? err.message : '图表初始化失败')
      return
    }
    const ro =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            try {
              if (chart && !chart.isDisposed()) chart.resize()
            } catch {
              // Ignore resize after dispose.
            }
          })
        : null
    ro?.observe(el)
    return () => {
      ro?.disconnect()
      if (chart && !chart.isDisposed()) chart.dispose()
      chartRef.current = null
    }
  }, [])

  useEffect(() => {
    const chart = chartRef.current
    if (!chart) return
    try {
      // Instant render: avoids slow Sankey wipe/label-fade leaving half-drawn charts
      // (and respects reduced-motion users).
      chart.setOption({ animation: false, ...option }, true)
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : '图表渲染失败')
    }
  }, [option])

  return (
    <div>
      {error && <ErrorBanner error={`图表渲染提示：${error}（下方明细数据仍然完整可用）`} />}
      <div ref={ref} role="img" aria-label={label} style={{ width: '100%', height, minWidth: 0 }} />
    </div>
  )
}
