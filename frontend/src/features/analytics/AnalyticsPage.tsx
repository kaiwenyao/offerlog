import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { EChartsOption } from 'echarts'
import { Select } from '../../ds'
import { api, pageUrl } from '../../lib/api'
import { qk } from '../../lib/keys'
import { STATUS_COLORS, STATUS_LABELS, STATUS_ORDER } from '../../lib/status'
import { EVENT_TYPE_META, EVENT_TYPE_ORDER } from '../../lib/events'
import type { AnalyticsData, Status } from '../../lib/types'
import { EmptyState, ErrorBanner, PageHeader, PageSpinner } from '../../components/ui'
import { EChart } from './Chart'
import { buildSankeyData } from './sankeyData'

const CHART_FONT = '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif'

export function AnalyticsPage() {
  const [days, setDays] = useState(90)
  const { data, isPending, isError, error, refetch } = useQuery({
    queryKey: qk.analytics(days),
    queryFn: () =>
      api.get<AnalyticsData>(pageUrl('/api/analytics', { query: { days } })),
  })

  const header = (
    <PageHeader
      title="统计分析"
      subtitle="基于真实状态历史与小事件统计：当前分布、历史到达、四状态流转、五类小事件与每日活动。"
      actions={
        <Select
          label="每日活动天数"
          fullWidth={false}
          style={{ minWidth: 160 }}
          value={String(days)}
          onChange={(e) => setDays(Number(e.target.value))}
          options={[
            { value: '30', label: '近 30 天' },
            { value: '60', label: '近 60 天' },
            { value: '90', label: '近 90 天' },
            { value: '180', label: '近 180 天' },
            { value: '365', label: '近 365 天' },
          ]}
        />
      }
    />
  )

  if (isPending) {
    return (
      <div className="page">
        {header}
        <PageSpinner />
      </div>
    )
  }

  if (isError || !data) {
    return (
      <div className="page">
        {header}
        <ErrorBanner error={error} onRetry={() => refetch()} />
      </div>
    )
  }

  const currentSummary = STATUS_ORDER.map(
    (s) => `${STATUS_LABELS[s]} ${data.currentCounts[s] ?? 0}`,
  ).join(' · ')
  const reachedSummary = STATUS_ORDER.map(
    (s) => `${STATUS_LABELS[s]} ${data.reachedCounts[s] ?? 0}`,
  ).join(' · ')
  const eventSummary = EVENT_TYPE_ORDER.map(
    (t) => `${EVENT_TYPE_META[t].label} ${data.eventCounts[t] ?? 0}`,
  ).join(' · ')
  const activityTotal = data.dailyActivity.reduce((sum, d) => sum + d.count, 0)

  const currentOption: EChartsOption = {
    textStyle: { fontFamily: CHART_FONT },
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
    grid: { left: 8, right: 16, top: 32, bottom: 8, containLabel: true },
    xAxis: {
      type: 'category',
      data: STATUS_ORDER.map((s) => STATUS_LABELS[s]),
      axisLabel: { interval: 0, fontSize: 11, color: '#11292f' },
      axisLine: { lineStyle: { color: '#5f7f83' } },
    },
    yAxis: {
      type: 'value',
      minInterval: 1,
      axisLabel: { color: '#11292f' },
      axisLine: { lineStyle: { color: '#5f7f83' } },
    },
    series: [
      {
        type: 'bar',
        barMaxWidth: 48,
        data: STATUS_ORDER.map((s) => ({
          value: data.currentCounts[s] ?? 0,
          itemStyle: { color: STATUS_COLORS[s] },
        })),
        label: { show: true, position: 'top', color: '#11292f' },
      },
    ],
  }

  const funnelOption: EChartsOption = {
    textStyle: { fontFamily: CHART_FONT },
    tooltip: { trigger: 'item', formatter: '{b}：{c}' },
    series: [
      {
        type: 'funnel',
        sort: 'descending',
        left: '8%',
        width: '84%',
        minSize: '20%',
        label: { show: true, position: 'inside', fontSize: 11, formatter: '{b} {c}' },
        data: STATUS_ORDER.map((s) => ({
          name: STATUS_LABELS[s],
          value: data.reachedCounts[s] ?? 0,
          itemStyle: { color: STATUS_COLORS[s], borderColor: '#11292f', borderWidth: 1 },
          label: { color: s === 'IN_PROGRESS' ? '#11292f' : '#ffffff' },
        })),
      },
    ],
  }

  const sankeyData = buildSankeyData(data.transitions)
  const links = sankeyData.links
  const reopenLinks = sankeyData.reopenLinks
  const transitionSummary = links
    .map((l) => `${STATUS_LABELS[l.source]} → ${STATUS_LABELS[l.target]}：${l.value}`)
    .join(' · ')

  const sankeyOption: EChartsOption = {
    textStyle: { fontFamily: CHART_FONT },
    tooltip: { trigger: 'item' },
    series: [
      {
        type: 'sankey',
        nodeWidth: 18,
        nodeGap: 20,
        left: 16,
        right: 116,
        top: 20,
        bottom: 20,
        data: sankeyData.nodes,
        links: links.map((l) => ({ ...l })),
        lineStyle: { color: '#5f7f83', opacity: 0.2, curveness: 0.5 },
        label: {
          position: 'right',
          distance: 8,
          fontSize: 12,
          color: '#11292f',
          backgroundColor: '#f5f8f7',
          borderWidth: 0,
          padding: [2, 4],
          formatter: (p: { name: string }) => STATUS_LABELS[p.name as Status] ?? p.name,
        },
      },
    ],
  }

  const eventOption: EChartsOption = {
    textStyle: { fontFamily: CHART_FONT },
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
    grid: { left: 8, right: 32, top: 12, bottom: 24, containLabel: true },
    yAxis: {
      type: 'category',
      data: EVENT_TYPE_ORDER.map((t) => EVENT_TYPE_META[t].label),
      axisLabel: { fontSize: 11, color: '#11292f' },
      axisLine: { lineStyle: { color: '#5f7f83' } },
    },
    xAxis: {
      type: 'value',
      minInterval: 1,
      axisLabel: { color: '#11292f' },
      axisLine: { lineStyle: { color: '#5f7f83' } },
    },
    series: [
      {
        type: 'bar',
        barMaxWidth: 22,
        data: EVENT_TYPE_ORDER.map((t) => ({
          value: data.eventCounts[t] ?? 0,
          itemStyle: { color: EVENT_TYPE_META[t].color },
        })),
        label: { show: true, position: 'right' },
      },
    ],
  }

  const dailyOption: EChartsOption = {
    textStyle: { fontFamily: CHART_FONT },
    xAxis: {
      type: 'category',
      data: data.dailyActivity.map((d) => d.date),
      axisLabel: { formatter: (v: string) => v.slice(5), color: '#11292f' },
      axisLine: { lineStyle: { color: '#5f7f83' } },
    },
    yAxis: {
      type: 'value',
      minInterval: 1,
      axisLabel: { color: '#11292f' },
      axisLine: { lineStyle: { color: '#5f7f83' } },
    },
    tooltip: { trigger: 'axis' },
    grid: { left: 8, right: 16, top: 20, bottom: 8, containLabel: true },
    series: [
      {
        type: 'line',
        data: data.dailyActivity.map((d) => d.count),
        showSymbol: false,
        smooth: true,
        lineStyle: { color: '#1a4750', width: 2 },
        itemStyle: { color: '#1a4750' },
        areaStyle: { color: '#1a4750', opacity: 0.14 },
      },
    ],
  }

  return (
    <div className="page">
      {header}
      <p className="small muted" style={{ margin: 0 }}>
        当前状态、历史到达、流转与小事件次数为累计统计，不随天数变化；仅「每日活动趋势」随天数调整（按偏好时区聚合）。
      </p>

      <div className="grid-2">
        <section className="panel" style={{ minWidth: 0 }}>
          <h2 className="panel-title">当前状态分布</h2>
          <p className="panel-subtitle">此刻处于四个大状态的申请数量（累计口径，不随天数变化）</p>
          <EChart option={currentOption} height={300} label={`当前状态分布柱状图：${currentSummary}`} />
          <p className="small tabular" style={{ margin: '8px 0 0' }}>{currentSummary}</p>
        </section>

        <section className="panel" style={{ minWidth: 0 }}>
          <h2 className="panel-title">历史到达分布（到达漏斗）</h2>
          <p className="panel-subtitle">
            曾到达过该状态的去重申请数（重开不会抹除曾到达 Offer/已拒绝的记录；按人数降序展示）
          </p>
          <EChart option={funnelOption} height={300} label={`历史到达漏斗图：${reachedSummary}`} />
          <p className="small tabular" style={{ margin: '8px 0 0' }}>历史到达：{reachedSummary}</p>
        </section>
      </div>

      <section className="panel" style={{ minWidth: 0 }}>
        <h2 className="panel-title">大状态流转桑基图</h2>
        <p className="panel-subtitle">
          四个大状态之间的普通流转主路径（节点仅含 4 个大状态，不含初始投递记录；终态重开回流在下方单独列出）
        </p>
        {links.length === 0 ? (
          <EmptyState title="暂无普通流转记录" description="发生普通状态流转后会在这里显示流向；重开记录见下方" />
        ) : (
          <EChart
            option={sankeyOption}
            height={300}
            label={`大状态流转桑基图：${transitionSummary}`}
          />
        )}
        {(links.length > 0 || reopenLinks.length > 0) && (
          <ul className="small tabular" style={{ margin: '8px 0 0', paddingLeft: 20 }}>
            {links.map((l) => (
              <li key={`${l.source}->${l.target}`}>
                {STATUS_LABELS[l.source]} → {STATUS_LABELS[l.target]}：{l.value}
              </li>
            ))}
            {reopenLinks.map((l) => (
              <li key={`reopen-${l.source}->${l.target}`}>
                重开回流：{STATUS_LABELS[l.source]} → {STATUS_LABELS[l.target]}：{l.value}
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="grid-2">
        <section className="panel" style={{ minWidth: 0 }}>
          <h2 className="panel-title">五类小事件数量</h2>
          <p className="panel-subtitle">累计小事件次数（蓝色为 OA，金色与湖青为面试；小事件不直接改变大状态）</p>
          <EChart option={eventOption} height={280} label={`五类小事件数量条形图：${eventSummary}`} />
          <p className="small tabular" style={{ margin: '8px 0 0' }}>{eventSummary}</p>
        </section>

        <section className="panel" style={{ minWidth: 0 }}>
          <h2 className="panel-title">每日活动趋势</h2>
          <p className="panel-subtitle">所选天数内每日活动量走势（按偏好时区聚合）</p>
          <EChart
            option={dailyOption}
            height={280}
            label={`每日活动趋势折线图：所选 ${days} 天总活动量 ${activityTotal}`}
          />
          <p className="small tabular" style={{ margin: '8px 0 0' }}>
            所选 {days} 天总活动量：{activityTotal}（包含状态历史变更与事件业务时间）
          </p>
        </section>
      </div>
    </div>
  )
}
