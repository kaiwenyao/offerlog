import { describe, expect, it } from 'vitest'
import { buildSankeyData } from '../src/features/analytics/sankeyData'
import { canTransition } from '../src/lib/status'
import type { Status } from '../src/lib/types'

describe('Sankey transition graph (cycle safety on reopen back-edges)', () => {
  it('produces an acyclic normal-flow DAG for links and keeps reopen back-edges in reopenLinks with only 4 status nodes', () => {
    const transitions = [
      { fromStatus: 'APPLIED' as Status, toStatus: 'IN_PROGRESS' as Status, count: 6 },
      { fromStatus: 'IN_PROGRESS' as Status, toStatus: 'OFFER' as Status, count: 2 },
      { fromStatus: 'OFFER' as Status, toStatus: 'IN_PROGRESS' as Status, count: 2 }, // reopen cycle with IN_PROGRESS->OFFER!
      { fromStatus: 'IN_PROGRESS' as Status, toStatus: 'REJECTED' as Status, count: 1 },
      { fromStatus: 'REJECTED' as Status, toStatus: 'IN_PROGRESS' as Status, count: 3 }, // reopen cycle with IN_PROGRESS->REJECTED!
      { fromStatus: 'APPLIED' as Status, toStatus: 'IN_PROGRESS' as Status, count: 1 }, // duplicate pair aggregated
    ]
    const res = buildSankeyData(transitions)

    expect(res.nodes.map((n) => n.name).sort()).toEqual(['APPLIED', 'IN_PROGRESS', 'OFFER', 'REJECTED'])
    // Every link passed to ECharts Sankey is a legal NORMAL transition -> guaranteed DAG.
    for (const l of res.links) expect(canTransition(l.source, l.target)).toBe(true)
    expect(res.links.find((l) => l.source === 'APPLIED' && l.target === 'IN_PROGRESS')?.value).toBe(7)

    // Reopen back-edges are never lost or hidden — reported in reopenLinks.
    expect(res.reopenLinks).toContainEqual({ source: 'OFFER', target: 'IN_PROGRESS', value: 2 })
    expect(res.reopenLinks).toContainEqual({ source: 'REJECTED', target: 'IN_PROGRESS', value: 3 })

    // Explicit Kahn topological verification on links only: no cycle.
    const adj = new Map<string, string[]>()
    const indeg = new Map<string, number>()
    for (const n of res.nodes) {
      adj.set(n.name, [])
      indeg.set(n.name, 0)
    }
    for (const l of res.links) {
      adj.get(l.source)!.push(l.target)
      indeg.set(l.target, (indeg.get(l.target) ?? 0) + 1)
    }
    const queue = [...indeg.entries()].filter(([, d]) => d === 0).map(([n]) => n)
    let visited = 0
    while (queue.length) {
      const cur = queue.shift()!
      visited++
      for (const next of adj.get(cur)!) {
        const d = (indeg.get(next) ?? 0) - 1
        indeg.set(next, d)
        if (d === 0) queue.push(next)
      }
    }
    expect(visited).toBe(4)
  })
})
