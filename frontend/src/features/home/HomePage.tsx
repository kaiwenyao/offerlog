import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router-dom'
import { Plus } from 'lucide-react'
import { Badge, Button } from '../../ds'
import { api, fetchAllPages } from '../../lib/api'
import { formatDateTime } from '../../lib/datetime'
import { qk } from '../../lib/keys'
import { STATUS_COLORS, STATUS_LABELS, STATUS_META, STATUS_ORDER } from '../../lib/status'
import type { ActivityItem, HomeData, Status } from '../../lib/types'
import { ApplicationList } from '../../components/ApplicationList'
import {
  EmptyState,
  ErrorBanner,
  EventTypeBadge,
  NoticeBanner,
  PageHeader,
  PageSpinner,
} from '../../components/ui'

const STATUS_SHORT_NOTES: Record<Status, string> = {
  APPLIED: '刚投递，等待首次进展',
  IN_PROGRESS: 'OA 与面试推进中',
  REJECTED: '终态 · 可显式重开',
  OFFER: '已收到 Offer',
}

export function HomePage() {
  const navigate = useNavigate()
  const homeQuery = useQuery({
    queryKey: qk.home,
    queryFn: () => api.get<HomeData>('/api/home'),
  })
  const activitiesQuery = useQuery({
    queryKey: qk.activities,
    queryFn: () => fetchAllPages<ActivityItem>('/api/activities', { limit: 50, maxPages: 1 }),
  })

  const data = homeQuery.data
  const now = Date.now()

  return (
    <div className="page">
      <PageHeader
        title="首页概览"
        subtitle="大状态显式流转，小事件如实记录进展；添加小事件不会自动改变大状态。"
        actions={
          <>
            <Button variant="secondary" onClick={() => navigate('/applications')}>
              查看申请库
            </Button>
            <Button iconLeft={<Plus size={14} aria-hidden="true" />} onClick={() => navigate('/applications?new=1')}>
              新建申请
            </Button>
          </>
        }
      />

      {homeQuery.isPending && <PageSpinner />}
      {homeQuery.isError && <ErrorBanner error={homeQuery.error} onRetry={() => homeQuery.refetch()} />}

      {data && (
        <>
          <section className="lake-banner home-status-banner" aria-label="大状态概览">
            <div className="home-status-grid">
              {STATUS_ORDER.map((s) => (
                <Link
                  key={s}
                  to={`/applications?status=${s}`}
                  className="home-status-card"
                  title={STATUS_META[s].description}
                >
                  <span className="home-status-square" style={{ background: STATUS_COLORS[s] }}>
                    {data.statusCounts?.[s] ?? 0}
                  </span>
                  <span className="home-status-label">{STATUS_LABELS[s]}</span>
                  <span className="home-status-note">{STATUS_SHORT_NOTES[s]}</span>
                </Link>
              ))}
            </div>
          </section>

          {data.unreadNotifications > 0 ? (
            <NoticeBanner tone="info">
              <div className="row-between">
                <span>你有 {data.unreadNotifications} 条未读通知</span>
                <Link to="/notifications">前往通知</Link>
              </div>
            </NoticeBanner>
          ) : (
            <p className="small muted" style={{ margin: 0 }}>
              当前没有未读通知 · <Link to="/notifications">查看通知</Link>
            </p>
          )}

          <div className="home-overview-grid">
            <section className="panel">
              <div className="panel-header">
                <div>
                  <h2 className="panel-title">即将到来的约定面试</h2>
                  <p className="panel-subtitle">已约定开始时间的面试安排</p>
                </div>
                <div className="panel-actions">
                  <Link to="/calendar" className="small">
                    查看日历
                  </Link>
                </div>
              </div>
              {data.upcomingInterviews.length === 0 ? (
                <EmptyState
                  title="暂无约定的面试"
                  description="在「有进展」申请中添加「与 HR 约定面试」事件后会出现在这里"
                  action={
                    <Button variant="secondary" onClick={() => navigate('/applications?status=IN_PROGRESS')}>
                      查看有进展的申请
                    </Button>
                  }
                />
              ) : (
                <ul className="entity-list">
                  {data.upcomingInterviews.map((item) => (
                    <li key={item.eventId} className="entity-row">
                      <div className="entity-main stack-sm">
                        <div className="row">
                          <strong>{item.company}</strong>
                          <span>/</span>
                          <span>{item.position}</span>
                          {Date.parse(item.startsAt) > now && <Badge tone="warning">未来约定</Badge>}
                        </div>
                        <div className="small muted">约定的面试时间：{formatDateTime(item.startsAt)}</div>
                        {item.note && <div className="small break-word">备注：{item.note}</div>}
                        <div>
                          <Link to={`/applications/${item.applicationId}`}>查看申请</Link>
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="panel">
              <div className="panel-header">
                <div>
                  <h2 className="panel-title">最近申请</h2>
                </div>
                <div className="panel-actions">
                  <Link to="/applications" className="small">
                    查看全部申请
                  </Link>
                </div>
              </div>
              <ApplicationList
                items={data.recentApplications.slice(0, 8)}
                emptyTitle="暂无申请"
                emptyDescription="新建第一条申请后会显示在这里。"
              />
            </section>

            <section className="panel home-activity-col">
              <div className="panel-header">
                <div>
                  <h2 className="panel-title">近期活动流</h2>
                  <p className="panel-subtitle">按业务时间倒序显示最近 12 条</p>
                </div>
              </div>
              {activitiesQuery.isPending && <PageSpinner />}
              {activitiesQuery.isError && (
                <ErrorBanner error={activitiesQuery.error} onRetry={() => activitiesQuery.refetch()} />
              )}
              {activitiesQuery.data &&
                (activitiesQuery.data.length === 0 ? (
                  <EmptyState title="暂无近期活动" description="创建申请、流转大状态或添加小事件后会出现在这里。" />
                ) : (
                  <ul className="timeline">
                    {activitiesQuery.data.slice(0, 12).map((item) => (
                      <li key={item.id} className="timeline-item">
                        <div className="timeline-head">
                          <div className="row min-w-0">
                            {item.kind === 'STATUS_CHANGE' ? (
                              <span>
                                <Link to={`/applications/${item.applicationId}`}>
                                  <strong>{item.company}</strong>
                                </Link>
                                <span className="muted"> · </span>
                                {item.fromStatus === null
                                  ? '初始创建 → '
                                  : `${STATUS_LABELS[item.fromStatus]} → `}
                                {item.toStatus !== null ? STATUS_LABELS[item.toStatus] : ''}
                              </span>
                            ) : (
                              <span className="row">
                                {item.eventType ? (
                                  <EventTypeBadge type={item.eventType} />
                                ) : (
                                  <Badge tone="neutral">小事件</Badge>
                                )}
                                <Link to={`/applications/${item.applicationId}`}>
                                  <strong>{item.company}</strong>
                                </Link>
                              </span>
                            )}
                          </div>
                          <span className="small muted">{formatDateTime(item.occurredAt)}</span>
                        </div>
                        {item.note && (
                          <div className="small muted break-word" style={{ marginTop: 2 }}>
                            备注：{item.note}
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                ))}
            </section>
          </div>
        </>
      )}
    </div>
  )
}
