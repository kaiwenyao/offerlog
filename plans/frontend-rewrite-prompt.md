# 任务：把 OfferLog 正式 React 前端重做/改接到已重写的 Go 后端（新 `/api` 契约）

工作目录：`/Users/kaiwenyao/Documents/offerlog`。请先读完本提示词并阅读 `api/openapi.yaml`（唯一 API 契约）、`backend/internal/` 下相关 handler 的返回结构，然后再动手。不要凭旧前端类型猜接口。

## 0. 硬边界与现场保护（重要）

1. **只修改 `frontend/` 目录**（必要时可检查/调整 `frontend/vite.config.ts` 的代理，但不要动后端）。**不要修改** `backend/`、`api/openapi.yaml`、`db` 迁移、`.env`、`Makefile`。
2. **绝对不要执行 `make down`、`docker compose down -v` 或删除任何 Docker 数据卷**。本地已有正在运行的 `offerlog-local` 栈和用户的 mock 数据（`pgdata_v2` 卷里 `demo` 账号有 7 条申请），必须保留。
3. 后端接口契约是 OpenAPI 和当前 Go handler 的真实行为，**没有任何 `/api/v1` 兼容接口**，也没有 `/api/v1/meta/status-model`。所有旧接口调用都要清掉。
4. 不要新装不必要的依赖。沿用现有 React 18、react-router-dom v6、TanStack Query v5、`@tanstack/react-table`、ECharts、lucide-react、Vite、Vitest 和现有 `src/ds/*` 组件。

## 1. 当前运行环境与测试账号

本地 Docker 栈已在运行（PostgreSQL 17 + api + worker）：

- 后端直连：<http://localhost:8080>（健康检查 `GET /health/ready`）
- Vite 开发代理：`npm run dev` 后访问 <http://localhost:5173>；现有 `frontend/vite.config.ts` 已把 `/api` 代理到 `http://localhost:8080` 并把转发 `Origin` 改成 `http://localhost:8080`，符合后端 Origin 校验，请保留这一行为。
- 测试账号：邮箱 `demo@offerlog.local`，密码 `offerlog-demo-1234`（账号里已有 7 条 mock 记录，不要清空或删除这些原始 mock 数据；你新增的测试数据可以保留，但结束前把状态流转测试产生的多余临时记录清理掉）。

完成后要让正式前端能在 **根路径 `/`** 正常服务：执行 `make up`（只跑 `up --build`，绝不跑 `down`）。它会重新构建 `deploy/api.Dockerfile` 里的前端并重建 `api` 容器；原先临时挂载的 `/srv/preview.html` 挂载被替换掉是正常的，最终用户看 `http://localhost:8080/`。

## 2. 新领域模型（这是产品核心，不能做成旧模型的变体）

只有两个核心词汇：**大状态（status）** 和 **小事件（event）**。

### 大状态：固定四种，显式改变

| 枚举值 | 中文 | 说明 |
| --- | --- | --- |
| `APPLIED` | 已投递 | 新申请的强制初始状态 |
| `IN_PROGRESS` | 有进展 | 唯一允许**新增**小事件的状态 |
| `REJECTED` | 已拒绝 | 终态，可显式重开 |
| `OFFER` | 收到 Offer | 终态（含义就是“收到 Offer”，不要画蛇添足拆成已接受等旧状态），可显式重开 |

规则：

- **普通流转**（`/transitions`）只允许：
  - `APPLIED → IN_PROGRESS`、`APPLIED → REJECTED`
  - `IN_PROGRESS → OFFER`、`IN_PROGRESS → REJECTED`
- **显式重开**只能走 `/reopen`，把 `REJECTED` 或 `OFFER` 变回 `IN_PROGRESS`。
- 不能原地跳转，不能跳任意其他状态，不能通过 PATCH 申请资料改状态。
- 每次创建、流转、重开都追加一条只读状态历史（创建时 `fromStatus: null, toStatus: "APPLIED"`）。历史没有修改/删除接口。
- **添加、编辑、删除小事件都不会改变大状态**。UI 里绝不能写“加了面试事件就自动变成面试中”之类的逻辑。

### 小事件：固定五种，每种不限次数

| 枚举值 | 中文标签 | `occurredAt` 含义 | 时间限制 |
| --- | --- | --- | --- |
| `OA_RECEIVED` | 收到 OA | 实际收到 OA 的时间 | 不得晚于当前时间 |
| `OA_COMPLETED` | 完成 OA | 实际做完 OA 的时间 | 不得晚于当前时间 |
| `INTERVIEW_INVITED` | 收到面试邀请 | 实际收到邀请的时间 | 不得晚于当前时间 |
| `INTERVIEW_SCHEDULED` | 与 HR 约定面试 | 约定的面试开始时间 | **允许未来时间**（也允许过去） |
| `INTERVIEW_COMPLETED` | 实际完成面试 | 该场面试实际完成的时间 | 不得晚于当前时间 |

规则：

- 每种事件都不限次数，多轮 OA / 多轮面试就是重复添加对应类型事件，**不要建轮次实体或伪造轮次外键**。可以用标签/筛选/分组辅助阅读，但数据模型仍是扁平事件列表。
- 三类面试时间分开：**邀请时间 ≠ 与 HR 约定的时间 ≠ 实际面试时间**，必须清晰展示 `occurredAt` 的业务含义。
- 不强制“先收到 OA 才能记完成 OA”或“先约定面试才能完成面试”，不要在前端拦截合法补录。
- 新增事件仅限 `IN_PROGRESS`（表单在未处于该状态时禁用并给出明确指引，引导先流转或重开）。
- **事件时间必须允许用户修改（用户明确要求）**：例如用户把自己“完成 OA 的时间”填错了，必须能在每条事件上点「编辑」直接修改这个时间，不能只改备注或只能删除重加。每条事件卡片上都要有清晰可见的「编辑」按钮，打开预填了当前 `type`、`occurredAt`、备注的编辑弹窗（或内联表单），时间预填当前业务时间 `occurredAt`（不要预填成 `createdAt` 或当前时间），保存时调 `PATCH /api/applications/{id}/events/{eventId}` 提交 `{type, occurredAt, note}`（`occurredAt` 由 `datetime-local` 转 `toISOString()`），保存成功后按新时间重新排序并刷新显示，**且不改变大状态、不追加状态历史**。未来 `occurredAt` 仍只允许 `INTERVIEW_SCHEDULED` 类型（非未来类型填了未来时间时要展示后端错误提示用户改成实际时间）。
- 编辑、删除已有事件**在任何状态下都允许**（包括 REJECTED / OFFER / APPLIED），用来更正历史，且不改变大状态。
- 事件接口默认按 `(occurredAt, id)` 升序返回（按业务时间排，不按录入先后排）。
- UX 细节：编辑事件时如果把 `INTERVIEW_SCHEDULED` 改成非未来允许的类型（如 `INTERVIEW_COMPLETED`），必须在同一个 PATCH 里同时把 `occurredAt` 改成非未来时间，否则后端会返回 400。

## 3. 认证、CSRF、HTTP 客户端与严格 JSON 规则（最容易踩坑）

1. **会话 cookie**：后端设置 HttpOnly、SameSite=Lax 的 cookie `offerlog_session`。前端 JS 读不到 cookie，不要试图读它。所有 fetch 使用 `credentials: 'same-origin'`（同源默认可用，也显式写上）。
2. **CSRF Token**：
   - `POST /api/auth/login`、`POST /api/auth/register` 和 `GET /api/me` 都返回 `{ user: { id, email, name, createdAt, updatedAt }, csrfToken: string }`。
   - 把 `csrfToken` 存在内存（React context / 模块变量）即可。**刷新页面时用 `GET /api/me` 恢复会话并同时拿到新的 `csrfToken`**，然后再发任何写请求（不要刷新后丢失 CSRF 导致 403）。
   - 所有已登录的非 GET 请求（POST / PATCH / PUT / DELETE，包括 logout、文件上传）必须带请求头 `X-CSRF-Token: <csrfToken>`。
   - 不再使用 localStorage `offerlog.csrf` 的旧逻辑。
3. **没有公开的配置接口**：
   - 后端**没有** `/api/auth/config`，也**没有** `/api/meta/status-model`。
   - 删掉 `frontend/src/main.tsx` 启动时强依赖 `/api/v1/meta/status-model` 的 `hydrateStatusModel` 逻辑，不要在启动阶段阻塞等待不存在的元数据接口。
   - 登录/注册页直接渲染。注册若因闭门返回 `403` 且 `error.code === 'registration_closed'`，提示“当前实例未开放自助注册，请联系管理员建号”。
4. **严格 JSON 校验（`DisallowUnknownFields`）**：
   - 后端拒绝未知字段，返回 `400` `invalid_json`。**绝对不要 `...application` 或 `...event` 展开整个对象去 PATCH**，必须显式列出允许提交的字段。
   - 所有 `id` 都是 **UUID 字符串**（不是 number）。清理类型和代码里残留的 `id: number`。
   - 时间字段必须是带时区的 RFC3339 字符串：来自 `<input type="datetime-local">` 的值要先 `new Date(value).toISOString()` 再发给后端，不能直接发 `"2026-12-24T17:00"`。
5. **multipart 文件上传**：上传附件/CSV 用 `FormData` 时，**不要手动设置 `Content-Type`**（让浏览器生成 boundary），但仍要带 `X-CSRF-Token`。
6. **统一错误响应**：`{ "error": { "code": "...", "message": "..." } }`。
   - `400`：参数、未知字段或事件时间非法（例如非 scheduled 类型用了未来时间）→ 在表单内显示错误。
   - `401`：未登录或会话过期 → 显示登录页（登录接口本身的 401 提示“邮箱或密码错误”）。
   - `403`：CSRF 缺失/错误、Origin 被拒或注册关闭 → 尝试重新 `GET /api/me` 刷新 CSRF 后提示用户重试，或展示具体原因。
   - `404`：不存在，或者属于其他用户（跨用户也返回 404）。
   - `409`：状态冲突。常见 `code`：`stale_status`（`fromStatus` 与当前不符，提示并重新拉取详情）、`invalid_transition`、`invalid_reopen`、`events_require_in_progress`、`duplicate_view_name`、`quota_exceeded`、`email_taken`。
   - 切换状态时请求里的 `fromStatus` 取当前详情里的 `status`；收到 409 时重新加载该申请详情。

## 4. 分页约定

- 除 `/api/calendar`、`/api/home`、认证和 CRUD 单对象外，列表接口返回统一结构：
  ```json
  { "items": [], "nextCursor": null }
  ```
- `nextCursor` 是不透明字符串，翻页时 `?cursor=${encodeURIComponent(nextCursor)}` 原样传回；不要再传页码 `page` 或 `offset`。
- `limit` 范围 1–200，默认 50。对单申请的事件和状态历史详情页，传 `limit=200` 并在有 `nextCursor` 时支持“加载更多”或循环取完（小数据量循环取完最省事）。列表筛选状态用 `GET /api/applications?status=IN_PROGRESS,OFFER`（支持逗号分隔，也支持单个状态）。

## 5. 完整 API 速查（字段必须与 `api/openapi.yaml` 一致）

### 认证
- `POST /api/auth/register` body `{email, password, name}`（密码 10–72 字节）→ 201 `{user, csrfToken}`
- `POST /api/auth/login` body `{email, password}` → 200 `{user, csrfToken}`
- `POST /api/auth/logout`（无 body，带 CSRF）→ 204
- `GET /api/me` → 200 `{user, csrfToken}`

### 申请（Application）
Application 字段：`{ id, company, position, jobUrl, jobDescription, notes, status, statusChangedAt, createdAt, updatedAt }`。没有 `currentStatus`、`subStatus`、`stage`、自定义属性等旧字段。

- `POST /api/applications` body 只允许 `{company, position, jobUrl?, jobDescription?, notes?}`（`company`、`position` 必填非空）→ 201 Application，状态强制 `APPLIED`。
- `GET /api/applications?status=&limit=&cursor=` → Page<Application>
- `GET /api/applications/{id}` → Application
- `PATCH /api/applications/{id}` body 只允许 `{company?, position?, jobUrl?, jobDescription?, notes?}` → Application（改状态字段会被 400）
- `DELETE /api/applications/{id}` → 204（级联删除历史、事件、附件元数据、提醒等，删除前需二次确认）

### 状态流转与历史
- `POST /api/applications/{id}/transitions` body `{fromStatus, toStatus, note?}`（`note` ≤4000 字，可选）→ 200 Application
- `POST /api/applications/{id}/reopen` body `{fromStatus, note?}` → 200 Application（**严禁传 `toStatus`**，传了会 400）
- `GET /api/applications/{id}/status-history?limit=&cursor=` → Page<StatusChange>
  - StatusChange：`{ id, applicationId, fromStatus: Status | null, toStatus: Status, changedAt, note }`
  - 初始记录 `fromStatus: null`。按 `changedAt, id` 升序返回。

### 小事件（Event）
Event 字段：`{ id, applicationId, type, occurredAt, note, createdAt, updatedAt }`。

- `POST /api/applications/{id}/events` body `{type, occurredAt, note?}` → 201 Event（仅 `IN_PROGRESS`）
- `GET /api/applications/{id}/events?limit=&cursor=` → Page<Event>
- `PATCH /api/applications/{id}/events/{eventId}` body 只允许 `{type?, occurredAt?, note?}` → Event
- `DELETE /api/applications/{id}/events/{eventId}` → 204

### 附件与文件库
- Attachment 字段：`{ id, applicationId, filename, contentType, sizeBytes, createdAt }`
- `POST /api/applications/{id}/files` multipart 字段名 `file` → 201 Attachment
- `GET /api/files?applicationId=&limit=&cursor=` → Page<Attachment>
- `GET /api/files/{fileId}` → Attachment
- `GET /api/files/{fileId}/download` → 二进制下载（`Content-Disposition: attachment`，同源 `<a href download>` 或 window.open 即可带 cookie，GET 无需 CSRF）
- `GET /api/files/{fileId}/preview` → **内联预览**（`Content-Disposition: inline`，支持 HTTP Range）
  - 支持内联预览的 Content-Type：`application/pdf`、`image/png`、`image/jpeg`、`image/webp`、`text/plain`（TXT/MD 会统一以 `text/plain; charset=utf-8` 返回）。
  - DOC / DOCX 不支持内联预览，调用此接口返回 `400` `preview_not_supported`。
  - 前端每条附件除了「下载」还要有醒目的「预览」按钮（这条已实测过坑，务必按下面做）：
    - **PDF 请用 `pdfjs-dist` 渲染到 `<canvas>`（允许为此在 `frontend/package.json` 新增 `pdfjs-dist` 这一个依赖）**，不要用裸 `<iframe src>` 当主方案：没有内置 PDF 插件的浏览器（含无头 Chromium、部分移动端 Safari/内嵌 WebView）会把 `iframe` 里的 PDF 直接退化成下载！PDF.js `getDocument({ url, withCredentials: true, isEvalSupported: false })` 直接在网页里逐页画到 canvas，绝不触发下载、不依赖插件；配置 `GlobalWorkerOptions.workerSrc`（Vite 下可用 `?url` 导入 worker 资源），关闭弹窗时 `destroy()` 任务并清空 canvas。同时提供「新窗口打开」（直接打开 `/api/files/{id}/preview` 给有原生阅读器的浏览器）和「下载」备用按钮。
    - 图片用 `<img src=".../preview">`；TXT/MD 用 `fetch(..., {credentials:'same-origin'})` 拿 `text()` 后放进 `<pre>` 并用 `textContent` 渲染（防 XSS，绝不能用 innerHTML 塞文本）。DOC/DOCX 显示“浏览器不支持直接预览此格式，请下载查看”。
  - 正式前端依赖 `pdfjs-dist` 后需要更新 `frontend/package-lock.json`（在 `frontend/` 下正常 `npm install pdfjs-dist` 生成，确保 Docker 构建里 `npm ci` 能通过）。
- `DELETE /api/files/{fileId}` → 204
- 允许扩展名：`.pdf .txt .md .doc .docx .png .jpg .jpeg .webp`，后端还会校验真实文件头/编码；默认单文件 ≤20 MiB。超限或类型不符显示后端错误。

### 日历、提醒、通知（worker 自动生成通知）
- `GET /api/calendar?from=<RFC3339>&to=<RFC3339>` → **`{ items: [...] }`（没有 `nextCursor`）**
  - item：`{ eventId, applicationId, company, position, startsAt, note, kind: "INTERVIEW_SCHEDULED" }`
  - 只返回 `INTERVIEW_SCHEDULED` 约定面试。默认范围约为过去 30 天到未来 180 天，最大跨度 3 年。
- Reminder 字段：`{ id, applicationId, eventId, leadSeconds, remindAt, enabled, sentAt, createdAt, updatedAt }`
  - `POST /api/reminders` body `{eventId, leadSeconds}` → **200（upsert，不是 201）**，只能挂在 `INTERVIEW_SCHEDULED` 上，`leadSeconds` 为 0–6048000 秒。
  - `GET /api/reminders` → Page<Reminder>
  - `PATCH /api/reminders/{reminderId}` body `{leadSeconds?, enabled?}` → Reminder
  - `DELETE /api/reminders/{reminderId}` → 204
- Notification 字段：`{ id, applicationId, reminderId: string | null, kind: "INTERVIEW_REMINDER", title, body, readAt: string | null, createdAt }`
  - `GET /api/notifications?unread=true&limit=&cursor=` → Page<Notification>（`unread=true` 只查未读；不带则全部）
  - `POST /api/notifications/{notificationId}/read`（带 CSRF，可不传 body）→ Notification
  - `POST /api/notifications/read-all` → `{ updated: number }`
  - `DELETE /api/notifications/{notificationId}` → 204
  - 通知只有面试提醒类型，用 `applicationId` 跳转到对应申请详情。点击通知可调用标记已读。worker 本地约每 30 秒轮询一次，提醒到期后稍等会出现，不要假设保存提醒后立刻有通知。

### 活动流、首页、统计
- `GET /api/activities?applicationId=&limit=&cursor=` → Page<ActivityItem>（跨申请时间线，按业务时间**降序**）
  - ActivityItem：`{ id: string, kind: "STATUS_CHANGE" | "EVENT", applicationId, company, occurredAt, fromStatus: Status | null, toStatus: Status | null, eventType: EventType | null, note }`
  - 注意这里的 `id` 形如 `"s:uuid"` / `"e:uuid"`，只当 React key / 行标识用，不要当 UUID 传接口。
  - 单申请详情页的时间线优先直接展示 `status-history` 和 `events`，不要把跨申请 `activities` 当成单申请历史。
- `GET /api/home` → `{ statusCounts: {APPLIED, IN_PROGRESS, REJECTED, OFFER}, upcomingInterviews: CalendarItem[], recentApplications: Application[], unreadNotifications: number }`
  - 没有旧版“今日待办 actions / 逾期任务”字段，首页围绕状态概览、即将到来的约定面试、最近更新申请和未读通知来做。
- `GET /api/analytics?days=90`（`days` 1–365）→ `{ currentCounts, reachedCounts, transitions, eventCounts, dailyActivity }`
  - `currentCounts` / `reachedCounts` 都是四状态键的 map；`currentCounts` 是当下各状态申请数，`reachedCounts` 是从历史中统计“曾经到达过该状态”的去重申请数（重开不会抹掉曾到达 OFFER / REJECTED）。
  - `transitions`：`[{fromStatus, toStatus, count}]`，只含非空 `fromStatus` 的流转对（不含初始 NULL→APPLIED）。
  - `eventCounts`：五种事件类型键的数量 map。
  - `dailyActivity`：`[{date: "YYYY-MM-DD", count}]`，长度等于 `days`，按用户偏好时区聚合。
  - 图表可用现有 ECharts：状态分布柱/饼、到达漏斗（用 `reachedCounts`）、四状态间的流转桑基图（节点只用 4 个大状态，不要编造旧子状态节点）、五类事件数量柱图、每日活动热力/折线。

### 偏好、片段库、保存视图
- Preferences：`{ timezone, defaultReminderLeadSeconds, updatedAt }`
  - `GET /api/preferences`、`PATCH /api/preferences` body 只允许 `{timezone?, defaultReminderLeadSeconds?}`（timezone 须为合法 IANA 时区如 `Asia/Shanghai`；lead 0–6048000 秒）。
  - **不要发送旧版偏好字段**（周起始日、开关集合等都不存在，传了会 400）。设置页只展示这两项，可附上当前时区时间预览。
- Snippet：`{ id, title, content, createdAt, updatedAt }`
  - `GET /api/snippets`、`POST /api/snippets` `{title, content}`（201）、`GET /api/snippets/{snippetId}`、`PATCH /api/snippets/{snippetId}` `{title?, content?}`、`DELETE /api/snippets/{snippetId}`。列表是游标分页。
- SavedView：`{ id, name, statuses: Status[], eventTypes: EventType[], createdAt, updatedAt }`
  - `GET /api/views`、`POST /api/views` `{name, statuses, eventTypes}`（三个字段都必填，`statuses` 和 `eventTypes` 用数组 `[]` 表示该维度不限制 → 201）
  - `GET/PATCH/DELETE /api/views/{viewId}`（PATCH 接受 `{name?, statuses?, eventTypes?}`）
  - `GET /api/views/{viewId}/applications?limit=&cursor=` → Page<Application>
  - 过滤语义：`statuses` 非空则申请当前状态必须在其中；`eventTypes` 非空则申请至少有一条属于这些类型的小事件。**旧版筛选 DSL、自定义列、分组排序都不存在了**，保存视图 UI 做成：名称 + 4 个大状态多选 + 5 类事件多选 + 结果列表，简洁真实即可。

### 搜索、CSV 导入导出、JD 解析
- 搜索：`GET /api/search?q=<必填非空>&status=<可选>&limit=&cursor=` → Page<Application>，跨公司/职位/备注/职位描述/事件备注做字面搜索，`%` 和 `_` 按普通字符处理。
- CSV 导出：`GET /api/transfers/export?status=<可选>` → `text/csv` 下载，列 `company,position,job_url,job_description,notes`，公式开头单元格已防注入。GET 直接 `<a href>` 即可。
- CSV 导入：`POST /api/transfers/import`（multipart `file`）→ 201 `{created: number}`。CSV 表头只允许 `company,position`（必填）和 `job_url,job_description,notes`（可选），≤5 MiB / 5000 行，禁止 `status` 列；整批原子创建为 `APPLIED` 并写初始历史，任一行错则一条都不建。UI 文案写清“导入会作为新的「已投递」申请创建（整批成功或整批失败）”。
- JD 解析：`POST /api/jd/parse` body **只能二选一** `{url}` 或 `{text}` → `{company, position, jobUrl, jobDescription}`。它只返回预填建议，不会创建申请或改状态。新建申请抽屉/弹窗里可以放“粘贴 JD 文本或链接自动预填”入口，用户确认 `company`、`position` 后再调 `POST /api/applications`。

## 6. 前端信息架构与页面要求（做成完整可用的正式产品，不是玩具 demo）

建议重做页面与路由（路由名你可合理调整，保持清晰一致即可）：

1. **登录 / 注册页**：简洁美观，支持登录与自助注册（处理 `registration_closed`）；刷新后通过 `GET /api/me` 恢复会话。
2. **首页 / 概览**（`/` 或 `/home`）：用 `/api/home` 展示 4 个状态卡片、即将到来的约定面试、最近申请、未读通知；可放今日/近期活动流（`/api/activities`）。不要再出现不存在的“今日待办 action / milestone”。
3. **申请库 / 申请详情（核心）**：
   - 申请列表支持按 4 个大状态筛选、关键字搜索（`/api/search`）、保存视图、新建申请（支持 JD 预填）、编辑资料、删除申请（二次确认）、CSV 导入导出。
   - 详情页明确分成三块：
     - **大状态卡片与显式操作区**：显示当前状态和状态变更时间；只显示当前状态合法的普通流转按钮和（终态时的）“显式重开到有进展”按钮；点击打开备注弹窗，确认后调 `/transitions` 或 `/reopen`。
     - **小事件区**：清晰列出 5 类事件及其对应的业务时间含义（收到时间/完成时间/约定面试时间/实际面试时间）、备注；支持新增（仅 `IN_PROGRESS`，表单根据类型动态提示时间含义和能否填未来时间）、编辑（`PATCH`，在编辑弹窗中同时处理类型与时间匹配）、删除（二次确认）。注明“事件不会改变大状态”。多轮 OA/面试可以按类型筛选或分组显示，但仍以一条条事件呈现。
     - **只读大状态历史区**：展示初始记录与每次状态流转/重开（原状态 → 新状态、变更时间、备注），不提供编辑/删除入口。
     - **附件区（要显眼、默认直接可见，不要藏在用户不点开就看不到的深层 Tab 里）**：支持点选文件和拖拽文件上传、显示文件大小与上传时间、**预览（用户明确要求：不用下载就能直接看）**、下载、删除（二次确认）。上传走 `POST /api/applications/{id}/files`（multipart 字段 `file`），列表用 `GET /api/files?applicationId=...` 或上传后用返回数据更新，下载用 `/api/files/{fileId}/download`，删除用 `DELETE /api/files/{fileId}`。任何大状态下都允许上传/下载/删除附件，且不改变大状态。同时在顶部导航或侧边栏保留一个全局「文件库 / 附件库」入口（`GET /api/files`），让用户不打开详情也能一眼看到和下载已上传文件。非允许类型/超限错误要友好展示。
   - 支持直接 URL 访问详情或选中态（例如 `/applications/:id`），刷新页面后仍能正常打开。
4. **日历页**：调 `/api/calendar`，展示约定面试（月/周/议程任一种简洁清晰的视图即可，不必保留旧版所有复杂视图），点击面试跳转对应申请详情。不要试图混入旧版待办截止或岗位截止日期（后端已不提供）。
5. **通知与提醒**：通知列表（全部/未读筛选、标为已读、全部已读、删除、跳申请）；约定面试的提醒可设/改提前时间、启停、删除（可在日历或单独提醒区块内）。
6. **统计分析页**：用 `/api/analytics` 的真实字段做图表，不调用旧桑基/旧热力接口。
7. **文件库页**：全局附件列表（可按申请筛选）、下载、删除。
8. **工具与设置**（可收进导航次级入口）：片段库 CRUD、保存视图管理、搜索、CSV 导入导出、JD 解析预填、偏好设置（时区与默认提醒提前量）。

### 必须清除的旧概念残留

- 删掉或彻底重写旧的状态模型 hydration（`meta/status-model`）、子状态（substatus）、事件推导状态、轮次（rounds/assessment milestones）、行动项（actions/todo）、milestone、旧 CSV 复杂映射等逻辑与测试夹具。
- 检查 `frontend/src/lib/status.ts`、`milestones.ts`、`types.ts`、`api.ts`、`components/FlowGuide.tsx`、`StageRail.tsx`、各 feature 页面；**最终代码里搜索不到任何 `/api/v1`**。
- 不要保留永远加载失败或空数据的死菜单。UI 文案与后端真实语义一致：状态用大状态中文名，不要用旧状态名（如“已接受”“主动撤回”“岗位关闭”“初筛”）。

### 视觉与交互质量

- 可以用现有 `src/ds/*` 组件和 design tokens，也可以重新梳理样式，但要整洁、专业、有层次，像正式产品，而不是粗糙的临时表单堆叠。
- 四种大状态有稳定的颜色 + 文字/圆点双重标识（不能只靠颜色区分）；小事件里的 OA 与面试在视觉上有区分；未来约定面试有“未来约定”提示。
- 表单都有可点击的 `<label htmlFor>`，必填有 `required`，错误信息可见且能被屏幕阅读器读取（`role="alert"` / `aria-live`）；提交期间防重复点击。
- 弹窗优先用现有 `ds/Dialog` 或原生 `<dialog>.showModal()`，支持 Esc 关闭、焦点管理、明显关闭按钮；弹窗表单在异步提交成功后再关闭，失败时保留输入并显示错误。
- 桌面与移动端（375px/390px 宽）均可用，无横向溢出；键盘焦点清晰可见；尊重 `prefers-reduced-motion`。
- 涉及 HTML/CSS/客户端交互实现时，遵循当前 Web 标准做法（例如不要用 `div` 模拟按钮、不要用内联 `onclick`、不要用 CSS `display` 覆盖原生 `<dialog>` 的关闭状态）。

## 7. 验收标准（你必须自己跑完并提供证据）

1. 静态与构建门禁全部通过：
   - `cd frontend && npm run typecheck`
   - `cd frontend && npm run test`（Vitest；删除针对已废弃旧模型 hydration 的失效测试，新增针对新 API 客户端 CSRF/FormData 处理、状态流转按钮规则、事件时间转换 `datetime-local → ISO`、分页拼接的测试）
   - `cd frontend && npm run build`
   - `rg -n '/api/v1|meta/status-model' frontend/src` 结果为空。
2. 用真实后端做端到端浏览器验收（本机 `scripts/node_modules/playwright` 可用，Chromium 已缓存；不要为此改后端）：
   - 先用 Vite dev（`http://localhost:5173`）或直接构建后进 Docker，两种至少都验证关键流程；最终执行 `make up` 后必须验证 **<http://localhost:8080/>** 根路径直接服务的是新正式前端（不是临时 preview 页）。
   - 浏览器网络日志里 **没有任何 `/api/v1` 请求**，无未捕获 JS 异常。
   - 用 `demo@offerlog.local` / `offerlog-demo-1234` 登录成功；**刷新页面后仍保持登录**，随后执行一次写操作（如改备注或加事件）不报 CSRF 403。
   - 原 7 条 mock 记录可见，四状态数量正确；新建一条申请落在「已投递」且有初始历史。
   - 非 `IN_PROGRESS` 下没有可用的新增事件表单；`IN_PROGRESS` 下添加事件不改变大状态；未来 `INTERVIEW_SCHEDULED` 能保存，未来 `OA_RECEIVED` 显示错误。
   - **显式测一次“时间填错后修改”**：挑一条 `OA_COMPLETED`（或新建一条再改时间）点「编辑」，只把业务时间改成另一个过去时间并保存，确认界面显示新时间、列表按新时间重排、大状态和状态历史条数都没变；测试后把 mock 原事件的时间改回原值。
   - 走到 `OFFER` 或 `REJECTED` 后：新增事件被禁用、**修改已有事件的 `occurredAt` 和备注成功**、删除事件成功，且大状态与状态历史均不变；显式重开回到 `IN_PROGRESS` 且历史完整保留。
   - 测试编辑申请资料（`PATCH` 不传 `status`）成功。
   - 首页、申请详情/列表、日历、通知、文件库、统计、偏好、片段库、保存视图、搜索、CSV 导入导出、JD 预填逐个打开验证：**无 404/400 的旧接口残留调用**，核心 CRUD 各做一次真实往返验证。
   - 清理你在测试中产生的临时申请（保留原来的 7 条 mock 数据，若多加了无害演示记录也可说明），检查桌面 1440px 与移动端 390px 截图无布局崩坏。
3. 最终汇报请写清：改了哪些主要文件/删除了哪些旧模块、运行过的命令与结果、浏览器 E2E 覆盖了哪些场景、本地访问 URL 和是否仍有已知限制。
