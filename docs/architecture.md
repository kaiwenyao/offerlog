# OfferLog 后端架构（clean-room 重写版）

## 边界

本轮重写了整个 Go 后端与数据库 schema，不兼容也不读取旧业务模型。旧数据库和旧 Docker 数据卷不会被自动删除或迁移；新迁移只面向空 PostgreSQL 数据库。

- 技术栈：Go 1.25、Gin、pgx/v5、PostgreSQL 17、AWS S3（或本地对象目录）、模块化单体。
- 唯一 API 契约：`api/openapi.yaml`，所有接口前缀 `/api`，不存在旧 `/api/v1` 兼容层。
- 当前前端未在本轮改接：仓库内旧 React 页面仍调用旧接口，不能直接驱动新后端，需后续单独前端改造。

## 核心模型

### 大状态（`status`）

- `APPLIED`：创建申请时的强制初始状态。
- `IN_PROGRESS`：有进展，唯一允许**新增**小事件的状态。
- `REJECTED`：已拒绝。
- `OFFER`：收到 Offer。

合法流转：

- 普通流转：`APPLIED -> IN_PROGRESS | REJECTED`；`IN_PROGRESS -> OFFER | REJECTED`。
- 显式重开：`REJECTED | OFFER -> IN_PROGRESS`，只能调用 `/reopen`，请求体不接受 `toStatus`。
- 创建、普通流转、显式重开都在同一事务里更新 `applications` 并向 `application_status_changes` 追加记录（初始记录 `from_status = NULL`）。状态历史不提供写/改/删接口。
- 每次流转校验客户端提交的 `fromStatus`，并对申请行加 `FOR UPDATE` 锁，避免基于过期状态的并发跳转。

### 小事件（`application_events`）

固定五种类型，每种不限次数，不建轮次实体：

| 类型 | `occurredAt` | 允许未来时间 |
| --- | --- | --- |
| `OA_RECEIVED` | 收到 OA 的时间 | 否 |
| `OA_COMPLETED` | 做完 OA 的时间 | 否 |
| `INTERVIEW_INVITED` | 收到面试邀请的时间 | 否 |
| `INTERVIEW_SCHEDULED` | 与 HR 约定的面试开始时间 | 是 |
| `INTERVIEW_COMPLETED` | 实际完成面试的时间 | 否 |

- 只有 `IN_PROGRESS` 可新增事件，事件新增与终态流转通过申请行锁串行化。
- 添加、编辑、删除事件从不自动改变大状态。
- 非 `IN_PROGRESS` 状态禁止新增，但仍可编辑/删除已有事件以更正录入。
- 不强制跨事件先后顺序；事件按 `(occurredAt, id)` 确定性排序。

## 模块与依赖方向

```
HTTP handler -> module service (事务、校验、user_id 归属) -> pgx / PostgreSQL
                                                   └─────-> ObjectStore (local | S3)
worker -> PostgreSQL reminders / notifications（去重键幂等）
```

- `internal/identity`：bcrypt 密码、数据库会话（只存 token 哈希）、HttpOnly SameSite cookie、`CSRF_SECRET` 绑会话 HMAC、Origin 白名单。
- `internal/applications`：状态机、五类事件校验、事务与行锁、游标分页。
- `internal/files`：本地与 S3 适配器、扩展名/MIME/大小/用户配额校验、申请归属和级联清理。
- `internal/calendar`：只查询 `INTERVIEW_SCHEDULED`。
- `internal/reminders`：挂在 `INTERVIEW_SCHEDULED` 事件上，存提前秒数，`remindAt` 动态计算；事件改时间自动改提醒时间，改类型或删事件删除提醒。
- `internal/worker`：周期扫描到期提醒，`FOR UPDATE SKIP LOCKED` 领取，通知表唯一 `dedupe_key` 防重，同时清理过期会话。
- `internal/activities`、`home`、`analytics`、`views`：只读新模型做时间线、摘要、统计和保存筛选。
- `internal/snippets`、`prefs`、`jdparse`：片段、偏好、只做预填建议的 JD 解析（SSRF/重定向/大小/Content-Type 防护）。
- `internal/search`：跨 company / position / notes / jobDescription / event note 的字面 ILIKE 搜索（转义 `%`、`_`、`\`），只接受四种状态过滤和游标分页。
- `internal/transfers`：CSV 导入校验列名/列数/大小/行数后在单个事务里批量创建（全部 `APPLIED` + 初始历史，拒绝 `status` 列，任一行错误则整批不入库）；CSV 导出按用户隔离并对 `= + - @` 前缀文本加 `'` 防公式注入。
- `db/migrate.go`：内嵌 `backend/db/migrations/*.sql` 唯一一份 SQL，advisory lock + `schema_migrations` 版本表在事务中迁移。

## 多用户隔离

所有核心查询在 SQL 的 `WHERE` 中包含 `user_id`（或先验证父申请归属），子表有指向用户/申请的外键和 `ON DELETE CASCADE`。跨用户访问一律返回 404。集成测试同时运行不同用户与不同 package 的数据，不使用全局 TRUNCATE 隔离。
