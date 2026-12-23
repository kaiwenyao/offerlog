# OfferLog 求职追踪系统（后端 clean-room 重写版）

本轮按全新领域模型重写了**整个 Go 后端和 PostgreSQL schema**，没有沿用旧数据库、旧状态机或旧 `/api/v1` 接口。

> **前后端边界**：按要求本轮未修改前端代码。仓库里的现有 React 前端仍调用旧 `/api/v1` 接口，因此还不能直接操作新后端；前端改接需要作为下一轮单独任务完成。后端验收请使用 `api/openapi.yaml`、HTTP 客户端以及 `scripts/smoke.cjs` / `scripts/e2e.cjs`。

## 新领域模型

### 状态（大状态）

- `APPLIED`（已投递）：新申请的强制初始状态。
- `IN_PROGRESS`（有进展）：唯一可以新增小事件的状态。
- `REJECTED`（已拒绝）
- `OFFER`（收到 Offer）

规则：

- 普通流转仅允许：`APPLIED → IN_PROGRESS | REJECTED`，`IN_PROGRESS → OFFER | REJECTED`。
- `REJECTED` 和 `OFFER` 只能通过显式重开（`/api/applications/{id}/reopen`）回到 `IN_PROGRESS`。
- 每次状态变化都在同一事务里追加一条不可修改的历史记录；创建时也写入初始 `NULL → APPLIED` 记录。
- 并发流转通过申请行锁与请求中的 `fromStatus` 校验防止旧状态覆盖。

### 事件（小事件）

固定五种类型，每种不限次数（多轮 OA / 多轮面试就是重复添加对应类型的事件）：

- `OA_RECEIVED`：收到 OA 的时间
- `OA_COMPLETED`：做完 OA 的时间
- `INTERVIEW_INVITED`：收到面试邀请的时间
- `INTERVIEW_SCHEDULED`：与 HR 约好的面试时间（唯一允许未来时间的类型）
- `INTERVIEW_COMPLETED`：实际完成面试的时间

添加事件不会自动改大状态。非 `IN_PROGRESS` 禁止新增事件，但允许编辑、删除已有事件来更正历史，且不会改动状态。

## 后端能力

- 多用户注册、登录、退出、bcrypt 密码、数据库会话、HttpOnly SameSite cookie、CSRF Token 与 Origin 校验、全链路 `user_id` 数据隔离。
- 申请资料管理、状态流转、显式重开、只读状态历史、五类事件 CRUD（游标分页）。
- 附件（本地 / S3 对象存储、类型/大小/配额、归属隔离）、面试日历（仅约定面试）、面试提醒、通知与后台 worker（幂等去重、事件编辑/删除联动）。
- 活动流、首页摘要、基于新状态/历史/事件的统计、用户偏好、片段库、保存视图（只理解新状态与事件）。
- 跨字段搜索（字面匹配，防 `%` 通配符放大）、CSV 导入（整批原子且强制 `APPLIED` + 初始历史，禁止导入状态列）与 CSV 导出（防表格公式注入）。
- 职位文本 / URL 解析（只给预填建议，不自动建申请或事件）。

## 快速启动本地 Docker 栈

前置：Docker（含 Compose），不需要本机 Go/Node。

```bash
cp .env.example .env
make up
```

- 服务地址：<http://localhost:8080>（健康检查 `/health/live`、`/health/ready`）。
- 默认测试账号：`demo@offerlog.local` / `offerlog-demo-1234`（可在 `.env` 修改 `SEED_USER_*`，`SEED_USER=0` 关闭自动建号）。
- 新后端默认使用全新的 `pgdata_v2` / `objects_v2` 卷；不会删除或读取旧的 `pgdata_local` 数据。
- `make down` 会删除当前 Compose 声明的数据卷（含新数据，不可恢复），不会动未声明的旧卷。

运行后端冒烟测试（无需浏览器）：

```bash
node scripts/smoke.cjs
```

## API 文档与本地 Go 开发

- 唯一接口契约：[`api/openapi.yaml`](api/openapi.yaml)（OpenAPI 3.0.3，前缀 `/api`）。
- 架构说明：[`docs/architecture.md`](docs/architecture.md)。
- 本地运行、建号、S3、提醒、备份和测试命令：[`docs/runbook.md`](docs/runbook.md)。

```bash
cd backend
go vet ./...
go test ./...
go build ./...
```

## 目录

```
├── backend/            全新 Go API、worker、api-admin、嵌入式 SQL 迁移与测试
├── api/openapi.yaml    唯一 API 契约
├── deploy/             Docker Compose、镜像和 CI 测试环境
├── frontend/           未修改的现有 React 前端（尚未适配新 API）
└── scripts/            新后端 HTTP smoke / E2E 验收脚本
```

> 仓库中的 `docs/` 历史方案文档和 `OfferLog-全栈开发计划.md` 仅作历史记录，不代表重写后的后端规则；当前规则以本 README、`docs/architecture.md` 和 `api/openapi.yaml` 为准。
