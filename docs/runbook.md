# OfferLog 后端运维手册（重写后）

## 重要前提

新后端只面向全新空库建表，不做旧表迁移、数据回填或旧 API 兼容。现有旧数据卷不会被自动删除。当前仓库前端未改接新 `/api`，旧页面不能直接驱动新后端；请用 `api/openapi.yaml`、HTTP 客户端或验收脚本测试 API。

## 本地开发（直接跑 Go）

需要 Go 1.25+、一个全新空的 PostgreSQL 数据库。

```bash
# 可选：启动或复用开发用 PostgreSQL（容器存在时只 start，从不删除）
scripts/dev-postgres.sh

export DATABASE_URL='postgres://offerlog:offerlog@localhost:5433/offerlog?sslmode=disable'
export CSRF_SECRET='replace-with-random-secret-at-least-32-chars'
export PUBLIC_BASE='http://localhost:8080'
export APP_TIMEZONE='Asia/Shanghai'
export REGISTRATION_OPEN=true
export OBJECTSTORE_PROVIDER=local
export OBJECTSTORE_LOCAL_DIR=/tmp/offerlog-objects

# 可选：先手动迁移；api / worker / api-admin 启动时也会幂等执行迁移
cd backend
go run ./cmd/admin create-user -email admin@example.com -password 'change-me-password-123' -name Admin
go run ./cmd/api
# 另一个终端：
cd backend && go run ./cmd/worker
```

如果连接到残留旧业务表的非空库，迁移会安全报错并停止，不会删表或覆盖旧数据。请为新版配置一个全新的空库（本地 `make up` 已默认使用独立的新卷 `pgdata_v2`）。

## 本地 Docker Compose

```bash
cp .env.example .env
make up
```

- 启动 postgres、api、worker，创建全新 `offerlog-local_pgdata_v2` 和 `offerlog-local_objects_v2` 命名卷；旧 `pgdata_local` / `objects_local` 卷保持原样。
- 自动创建 `.env` 中 `SEED_USER_*` 指定的测试账号（默认 `demo@offerlog.local` / `offerlog-demo-1234`），`-if-not-exists` 不会重置已有密码。
- 健康检查：`GET /health/live`、`GET /health/ready`。
- 冒烟测试（纯后端新 API）：
  ```bash
  node scripts/smoke.cjs
  ```
- `make down` 会停止并删除当前 Compose 文件声明的卷（含新数据，不可恢复），不会删除未声明的旧卷。不要用删除旧卷的方式做“迁移”。

## 闭门建号与密码规则

- 密码长度 10–72 字节（bcrypt 原生上限），使用 bcrypt 哈希；邮箱规范化小写并唯一。
- 自助注册开关：`REGISTRATION_OPEN=true|false`（本地默认 true，`deploy/.env.example` 默认 false）。
- 容器内建号：
  ```bash
  docker compose exec api /app/api-admin create-user \
    -email admin@example.com -password 'change-me-password-123' -name Admin
  ```
- `-if-not-exists`：邮箱已存在时退出 0 且不修改密码。

## Cookie、CSRF 与 Origin

1. 调用 `POST /api/auth/register` 或 `POST /api/auth/login`，保存返回的 HttpOnly cookie 和响应里的 `csrfToken`（`GET /api/me` 也返回 `csrfToken`）。
2. 后续所有已登录的非 GET 请求携带 cookie 和请求头 `X-CSRF-Token: <csrfToken>`。
3. 浏览器跨源写请求还会校验 `Origin` 必须匹配 `PUBLIC_BASE` 或 `DEV_ALLOWED_ORIGINS`（逗号分隔，仅开发环境配置）。登录/注册不强制 CSRF header，但仍受 Origin 白名单保护。
4. 退出登录 `POST /api/auth/logout` 删除服务端会话并清除 cookie。

## S3 / 附件

- `OBJECTSTORE_PROVIDER=local`：对象写入 `OBJECTSTORE_LOCAL_DIR`（Compose 使用 `objects_v2` 卷）。
- `OBJECTSTORE_PROVIDER=s3`：配置 `S3_ENDPOINT`（AWS 可留空）、`S3_REGION`、`S3_BUCKET`、`S3_ACCESS_KEY`、`S3_SECRET_KEY`；启动时检查/创建 bucket。
- 单文件上限 `MAX_FILE_BYTES`（默认 20 MiB），每用户总配额 `FILE_QUOTA_BYTES`（默认 2 GiB）。按扩展名校验真实内容特征（PDF 头、图片 magic、文本 UTF-8 无 NUL、doc/docx 文件头），下载强制 attachment 与 `nosniff`。

## 搜索与 CSV 导入导出

- `GET /api/search?q=...&status=...`：按用户隔离，对资料字段和事件备注做字面大小写不敏感搜索；`%`、`_`、`\` 按普通字符处理。
- `POST /api/transfers/import`（multipart `file`）：CSV 最多 5 MiB / 5000 行，必填 `company,position`，可选 `job_url,job_description,notes`；不允许状态列。整批在一个事务里创建为 `APPLIED` 并写初始历史，任一行失败全部回滚。
- `GET /api/transfers/export`：UTF-8 CSV 导出，文本单元格防表格公式注入。

## 提醒与 worker

- 只有 `INTERVIEW_SCHEDULED` 事件能创建提醒；提醒保存 `leadSeconds`（提前秒数，0–6048000）。
- 后台 worker 默认每 `WORKER_INTERVAL_SECONDS` 秒（默认 30）处理一次到期提醒并清理过期会话；用 `SKIP LOCKED` 和唯一 `dedupe_key` 保证多实例不重复发通知。
- 修改约定面试时间自动改变提醒触发时间；把事件改成其他类型或删除事件会删除对应提醒。

## 测试与 CI

```bash
cd backend
gofmt -l .                # 应为空
go vet ./...
go test ./...             # 未设置 TEST_DATABASE_URL 时数据库测试自动 skip
go build ./...
```

设置 `TEST_DATABASE_URL` 指向一次性空 PostgreSQL 后，数据库与 HTTP 集成测试会实际执行：

```bash
docker compose -f deploy/compose.test.yaml --profile integration run --build --rm integration
docker compose -f deploy/compose.test.yaml --profile integration down -v --remove-orphans

# 启动测试 api + 2 秒间隔 worker，并在 Node 容器里跑端到端验收：
docker compose -f deploy/compose.test.yaml --profile e2e up --build -d postgres api worker
# 等服务 healthy 后：
docker compose -f deploy/compose.test.yaml --profile e2e run --rm e2e
docker compose -f deploy/compose.test.yaml --profile e2e down -v --remove-orphans
```

CI 保留 gofmt、go vet、build、Go 测试、Docker 集成测试、前端自身检查和 OpenAPI Redocly lint。旧的双目录迁移同步检查已删除，因为 SQL 只存在 `backend/db/migrations/` 一份并由 `backend/db/migrate.go` 嵌入。

## 备份、恢复与回滚

- 新库用 `pg_dump -Fc` 备份，同时备份匹配的对象存储（本地对象卷或 S3 bucket）。
- 恢复只能到相同版本的新环境并核对申请状态与历史条数、事件数和附件摘要。
- 代码回滚到重写前版本只能搭配重写前旧库；新 schema 不支持旧后端，切勿让旧代码连接新库。数据库迁移在单事务执行，失败自动回滚该版本。
