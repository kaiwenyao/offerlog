# OfferLog 后端全量重写规划

## Context

现有数据库、后端业务逻辑和 API 契约全部推翻。此次只依据新产品需求做 clean-room 设计，不读取或复用旧业务代码、旧迁移和旧 OpenAPI 内容。

新核心模型只有两个词汇：

- **状态**：申请当前所处的大阶段。
- **事件**：申请过程中发生的 OA、面试等具体活动。

实施范围是整个后端：全部产品能力重新实现，支持多用户严格隔离，使用全新空库，不迁移旧数据。本阶段不修改前端。

## Approach

### 1. 技术边界

- 沿用 Go 1.25、Gin、pgx/v5、PostgreSQL、AWS S3 和 Go 测试工具链。
- 使用模块化单体，不拆微服务，不引入消息总线、通用事件溯源或自定义事件插件系统。
- 保留 gofmt、go vet、`go test`、构建及 Docker 集成测试入口。
- 旧数据库和旧数据卷不会被自动删除；新迁移只面向空库，不包含旧表升级或数据回填。

### 2. 申请状态机

| 状态 | 含义 |
| --- | --- |
| `APPLIED` / 已投递 | 新申请的强制初始状态 |
| `IN_PROGRESS` / 有进展 | 可以新增 OA、面试事件 |
| `REJECTED` / 已拒绝 | 申请被拒绝 |
| `OFFER` / 收到 Offer | 已收到 Offer |

只允许：

| 当前状态 | 操作 | 下一状态 |
| --- | --- | --- |
| `APPLIED` | 普通流转 | `IN_PROGRESS` 或 `REJECTED` |
| `IN_PROGRESS` | 普通流转 | `OFFER` 或 `REJECTED` |
| `REJECTED` | 显式重开 | `IN_PROGRESS` |
| `OFFER` | 显式重开 | `IN_PROGRESS` |

规则：

- 其他跳转、原地跳转、通过普通资料修改接口改状态，全部拒绝。
- 新增事件不会自动改变状态；状态只能由用户显式流转或重开。
- 每次变化追加一条状态历史，包含原状态、新状态、服务端变更时间和可选备注。
- 创建申请时也写入一条 `NULL -> APPLIED` 的初始历史。
- 历史只追加，不提供修改或删除 API；重开不会删除曾经的拒绝或 Offer 历史。
- 状态更新和历史插入在同一事务中完成，并通过行锁或条件更新校验请求中的 `fromStatus`，防止并发请求基于旧状态连续跳转。

### 3. 申请事件模型

固定五种类型，不开放自定义类型；每种不限次数，以重复事件表达多轮 OA 和多轮面试，不另建“轮次”实体。

| 类型 | 业务含义 | `occurredAt` 的含义 | 未来时间 |
| --- | --- | --- | --- |
| `OA_RECEIVED` | 收到 OA | 实际收到时间 | 不允许 |
| `OA_COMPLETED` | 完成 OA | 实际完成时间 | 不允许 |
| `INTERVIEW_INVITED` | 收到面试邀请 | 实际收到时间 | 不允许 |
| `INTERVIEW_SCHEDULED` | 与 HR 约定面试 | 约定的面试开始时间 | 允许 |
| `INTERVIEW_COMPLETED` | 已进行 / 完成一场面试 | 该场实际面试时间 | 不允许 |

规则：

- 只有 `IN_PROGRESS` 可以**新增**事件；新增与状态检查在同一事务中完成，避免与终态流转竞争。
- 编辑、删除已有事件不受状态限制，用于更正历史录入；不会改变申请状态或状态历史。
- 编辑事件时重新执行同样的类型和时间校验。
- 不强制“完成 OA 前必须先收到 OA”或“完成面试前必须先有约定面试”，避免错误匹配不同轮次。
- 事件按 `(occurredAt, id)` 确定性排序，不按创建先后推断业务顺序。
- API 使用带时区的 RFC 3339 时间，PostgreSQL 使用 `TIMESTAMPTZ`；面试约定和实际面试始终是不同事件。
- 每条事件只有申请 ID、类型、业务时间、可选备注和时间戳，不增加通用 JSON payload。

### 4. 全新持久化模型

核心表：

- `users`：用户 ID、规范化且唯一的邮箱、密码哈希、显示名、时间戳。
- `sessions`：会话令牌哈希、用户 ID、过期时间；浏览器只保存随机会话令牌。
- `applications`：申请 ID、用户 ID、公司、职位、职位链接、职位描述、备注、当前状态、当前状态变更时间、创建 / 更新时间。
- `application_status_changes`：申请 ID、原状态、新状态、变更时间、可选备注；初始记录原状态为 NULL。
- `application_events`：事件 ID、申请 ID、固定类型、`occurred_at`、可选备注、创建 / 更新时间。

约束与索引：

- 所有申请及其子资源必须通过 `user_id` 归属校验；跨用户访问统一返回 404，避免泄露资源是否存在。
- 状态和事件类型同时使用 Go 枚举校验与 PostgreSQL `CHECK` 约束。
- 外键保证事件、历史不能脱离申请存在；删除申请时明确级清理其 owned 数据。
- 为申请列表 `(user_id, current_status)`、事件 `(application_id, occurred_at, id)`、历史 `(application_id, changed_at, id)` 建索引。
- 长列表采用游标分页，不因“不限事件次数”而一次性返回无限数据。

### 5. 全新 HTTP API

统一使用 `/api`，不保留旧路径或旧响应兼容层。

**账号**

- `POST /api/auth/register`
- `POST /api/auth/login`
- `POST /api/auth/logout`
- `GET /api/me`

**申请与状态**

- `POST /api/applications`：服务端强制写入 `APPLIED`，请求体不暴露初始状态。
- `GET /api/applications`：按四种大状态过滤并分页。
- `GET/PATCH/DELETE /api/applications/{id}`：基础资料管理；`PATCH` 不接受状态字段。
- `POST /api/applications/{id}/transitions`：提交 `fromStatus`、`toStatus`、可选备注。
- `POST /api/applications/{id}/reopen`：提交 `fromStatus`、可选备注，只能回到 `IN_PROGRESS`。
- `GET /api/applications/{id}/status-history`：完整、只读的状态历史。

**事件**

- `POST /api/applications/{id}/events`
- `GET /api/applications/{id}/events`
- `PATCH/DELETE /api/applications/{applicationId}/events/{eventId}`

错误语义：格式 / 时间校验失败返回 400，未认证返回 401，跨用户或不存在返回 404，非法或过期状态流转返回 409。全新 `api/openapi.yaml` 是唯一的接口契约来源。

### 6. 身份与安全

- 使用现有 `x/crypto` 做安全密码哈希；登录、注册、退出及会话过期全部重新实现。
- 使用 HttpOnly、SameSite 会话 cookie，并沿用配置中的 CSRF Origin 校验和允许 Origin 机制。
- 所有 repository 查询都带用户归属条件，而不只依赖 transport 层先查一次。
- 附件、URL 抓取等信任边界重新做类型、大小、超时、重定向和 SSRF 校验。

### 7. 外围能力全部重新实现

| 模块 | 新实现及与新核心的关系 |
| --- | --- |
| 附件 `files` | 用户申请级附件上传、下载、删除，使用 S3；严格校验申请归属 |
| 日历 `calendar` | 从 `INTERVIEW_SCHEDULED` 读取约定面试，不把实际完成面试误当成未来日程 |
| 提醒、通知、worker | 基于约定面试和用户提醒生成通知；编辑 / 删除事件后同步调整，避免重复发送 |
| 活动与首页 `activities`、`home` | 合并状态历史和五类事件形成时间线；展示当前状态和即将到来的约定面试 |
| 统计 `analytics` | 只基于四种状态、状态历史和五类事件重新计算；重开不复制申请，也不清除曾到达阶段 |
| 偏好、片段 `prefs`、`snippets` | 每用户独立管理，所有读写做归属隔离 |
| 保存视图 `views` | 新过滤器只理解四种状态和五类事件，不保留旧子状态概念 |
| JD 解析 `jdparse` | 重新实现职位 URL / 文本解析，结果仅供预填，不自动创建状态或事件 |
| 启动与健康检查 `bootstrap` | 全新依赖装配、空库迁移、API / worker 启动及 readiness 检查 |

外围模块可以读取核心模型，但不能绕过申请 service 直接修改状态或伪造历史。

## Files to modify

实施时替换整个后端实现，关键路径如下：

- `backend/cmd/`：全新 API、worker、管理命令入口。
- `backend/internal/applications/`：状态机、事件校验、事务 service、pgx repository、HTTP handler 和测试。
- `backend/internal/identity/`：用户、会话、注册登录、密码和所有权校验。
- `backend/internal/{activities,analytics,calendar,files,home,jdparse,notifications,prefs,reminders,snippets,views,worker}/`：按上表全部重写。
- `backend/internal/bootstrap/`：全新配置、数据库、S3、路由和 worker 装配。
- `backend/db/migrations/`：移除旧迁移文件，建立全新初始 schema；不执行任何旧库删除语句。
- `backend/tests/`：全新集成及端到端测试。
- `backend/go.mod`、`backend/go.sum`：沿用现有依赖，移除重写后不再使用的模块，不随意新增框架。
- `api/openapi.yaml`：全新 API 契约。
- `deploy/`、`Makefile`、`backend/Jenkinsfile`：仅在全新迁移、启动或测试流程需要时调整。

## Reuse

- **不复用**：旧业务代码、数据库结构、状态 / 子状态定义、迁移、API 契约及其测试夹具。
- **只沿用工具链和依赖**：Go、Gin、pgx、PostgreSQL、S3、x/crypto、Go 测试、CI / Docker 入口。
- 规划阶段只读取了 `backend/go.mod`、`Makefile`、`.env.example` 和 CI 配置；未读取旧业务实现、旧迁移或旧 OpenAPI 内容。

## Steps

- [x] 清理旧后端实现与旧迁移，建立全新模块化单体骨架和空库初始 schema。
- [x] 实现多用户注册、登录、退出、会话、安全中间件和 repository 级数据隔离。
- [x] 用表驱动单元测试先固定四种状态的合法 / 非法流转及五类事件时间规则。
- [x] 实现申请、状态历史、事件的 PostgreSQL repository 和事务 / 并发保护。
- [x] 实现申请、状态流转、显式重开、状态历史和事件 API，并重写 OpenAPI。
- [x] 重新实现附件、日历、提醒、通知、活动、首页、统计、偏好、片段、视图、JD 解析及 worker。
- [x] 清理旧依赖和无效配置，接通全新的本地启动、迁移和 CI 流程。
- [x] 在一次性空库上运行单元、集成、权限和端到端验证。

## Verification

### 核心单元与集成测试

1. 新申请只能为 `APPLIED`，并产生一条初始历史。
2. 遍历全部状态组合，仅状态机表中的流转成功；其余返回 409。
3. `APPLIED` 可直接拒绝，`OFFER` 只能由 `IN_PROGRESS` 进入；两个终态只能显式重开到 `IN_PROGRESS`。
4. 每次流转和重开都追加历史，旧历史永不修改；两个并发流转不能基于同一旧状态同时成功。
5. 五类事件均可重复添加；没有次数或轮次限制。
6. `IN_PROGRESS` 之外新增事件失败，但编辑、删除历史事件仍成功且不改变状态。
7. `INTERVIEW_SCHEDULED` 可保存未来约定时间；`INTERVIEW_COMPLETED` 等其他事件拒绝未来时间。
8. 面试邀请、约定面试、实际面试分别存储；多轮事件不会因顺序校验而互相误匹配。
9. 非 owner 对申请、历史、事件、附件的读取和写入全部返回 404。
10. 事件新增与终态流转并发时，不会出现终态下新增事件。

### 外围与端到端验收

- 在一次性空 PostgreSQL / S3 测试环境完成：注册 → 登录 → 登记申请 → 进入有进展 → 添加多轮 OA → 添加面试邀请、未来约定、实际面试 → 收到 Offer → 重开 → 已拒绝。
- 日历和提醒只把 `INTERVIEW_SCHEDULED` 当作约定面试；编辑、删除后同步更新。
- 首页、活动、统计和保存视图只展示新状态 / 事件语义，重开前后数据一致。
- 另一个用户无法访问上述任何资源；退出后会话失效。
- 执行 `gofmt`、`go vet ./...`、`go test ./...`、`go build ./...` 及现有 Docker 集成测试门禁，全部通过。
- 使用新 OpenAPI 做独立 API 冒烟验证，不调用任何旧后端接口，不读取旧业务数据。

## 执行完成记录

- 8 个实施步骤全部完成。执行时额外发现旧后端还有 `search` 与 `transfers` 两个顶层模块，已按新模型一并重写（字面搜索；CSV 原子导入强制 `APPLIED`、禁止状态列，导出防公式注入）。
- 已通过：本机 `gofmt` / `go vet` / `go build`、完整 `go test -race ./...`（对一次性 PostgreSQL 17 + SeaweedFS S3 运行）、官方 Docker integration 门禁、真实 `api` + 独立 `worker` 容器 E2E、宿主机 `smoke.cjs`、OpenAPI 枚举驱动独立冒烟、Redocly lint（零告警）、Gin 路由与 OpenAPI 路径集合完全一致测试、前端 `tsc` / `vitest` / `build`。
- 已验证对含旧 `users` 表的非空库执行迁移会拒绝启动，且表清单和原有行零改动。
- 按要求未修改前端或 `.env`；现有旧前端仍调用旧 `/api/v1`，后续需单独改接到新 `/api` 契约。
