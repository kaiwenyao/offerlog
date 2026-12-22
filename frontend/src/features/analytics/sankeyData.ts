import { STATUS_COLORS, canTransition } from '../../lib/status'
import type { Status } from '../../lib/types'

export interface SankeyNode {
  name: Status
  itemStyle: { color: string }
}

export interface SankeyFlow {
  source: Status
  target: Status
  value: number
}

export interface SankeyDataResult {
  nodes: SankeyNode[]
  /** DAG-safe normal transition links (ECharts Sankey runs Kahn topological sort and throws on cycles). */
  links: SankeyFlow[]
  /** Reopen back-edges (REJECTED/OFFER -> IN_PROGRESS) reported separately so none are hidden or lost. */
  reopenLinks: SankeyFlow[]
}

const ORDER: Status[] = ['APPLIED', 'IN_PROGRESS', 'OFFER', 'REJECTED']

export function buildSankeyData(
  transitions: readonly { fromStatus: Status; toStatus: Status; count: number }[],
): SankeyDataResult {
  const normal = new Map<string, SankeyFlow>()
  const reopen = new Map<string, SankeyFlow>()
  for (const t of transitions) {
    if (!t.fromStatus || !t.toStatus || t.fromStatus === t.toStatus || t.count <= 0) continue
    const target = canTransition(t.fromStatus, t.toStatus) ? normal : reopen
    const key = `${t.fromStatus}->${t.toStatus}`
    const prev = target.get(key)
    if (prev) prev.value += t.count
    else target.set(key, { source: t.fromStatus, target: t.toStatus, value: t.count })
  }
  const sortFlows = (a: SankeyFlow, b: SankeyFlow) =>
    ORDER.indexOf(a.source) - ORDER.indexOf(b.source) || ORDER.indexOf(a.target) - ORDER.indexOf(b.target)

  return {
    // Depth is computed by ECharts topological layout on our guaranteed DAG `links`.
    nodes: (['APPLIED', 'IN_PROGRESS', 'REJECTED', 'OFFER'] as Status[]).map((s) => ({
      name: s,
      itemStyle: { color: STATUS_COLORS[s] },
    })),
    links: [...normal.values()].sort(sortFlows),
    reopenLinks: [...reopen.values()].sort(sortFlows),
  }
}
