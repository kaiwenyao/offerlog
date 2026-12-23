# 申请库新增「列表」布局并在本地起测试容器

## Context

申请库（`/applications`）现在传了 `entity-list-grid`，屏幕宽度 ≥1500px 时变成多列卡片块。用户希望增加「列表」布局：**横向占满一整排、每行一条**，采用**紧凑单行**样式（公司、职位、状态变更时间、备注、状态、操作按钮尽量排在同一行），**默认显示列表布局并用 localStorage 记住上次选择**。改完后在本地启动 Docker 测试容器供用户测试。

## Reuse（已确认的现有代码）

- `frontend/src/components/ApplicationList.tsx`：已支持 `className` 透传到 `<ul className="entity-list ...">`，行内结构为 `.entity-row > .entity-main(.entity-title-line + .entity-meta) + .entity-side`。**无需修改此文件**。
- `frontend/src/styles/app.css`：
  - `.entity-list` 默认就是单列整行；`.entity-list-grid` 仅在 `@media (min-width: 1500px)` 内切为多列网格。
  - `.panel-header` 已是 `display: flex; justify-content: space-between`，可直接左放计数、右放切换按钮。
  - `.entity-note` 已有 `overflow: hidden; text-overflow: ellipsis; white-space: nowrap`。
- `Tabs`（`frontend/src/ds/Tabs.tsx`，已从 `../../ds` 导出）：支持 `size="sm"` 和 `ariaLabel`，用法参考 `NotificationsPage.tsx:118`。
- 本地 Docker 栈：`Makefile` 的 `make up` 使用 `deploy/compose.local.yaml` + `deploy/api.Dockerfile`，会把前端构建进 `/srv` 并由 api 容器在 **http://localhost:8080** 同时提供前端页面和 `/api`。
  - 宿主机已有旧卷 `offerlog-local_pgdata_v2` / `offerlog-local_objects_v2`（很可能就是截图里那 61 条数据），当前无运行中的容器、8080 空闲。
  - **注意：绝不能运行 `make down` 或 `docker compose down -v`**（会删数据卷）。直接 `make up` 复用现有数据卷即可。

## Files to modify

1. `frontend/src/features/applications/ApplicationsPage.tsx`
2. `frontend/src/styles/app.css`
3. `frontend/tests/applications-layout.test.ts`（新增小测试，测布局值的读取/校验与 localStorage 异常兜底）

## Approach

### 1. 布局状态与切换（`ApplicationsPage.tsx`）

- 布局类型：`type LayoutMode = 'list' | 'grid'`，localStorage 键：`'offerlog.applications.layout'`（只存 UI 偏好，不碰 CSRF 等敏感信息）。
- 抽两个极简纯函数（放在同文件或 `src/lib/` 下以便 vitest 直接测）：
  - `readInitialLayout()`：`localStorage.getItem(...)` 为 `'grid'` 时返回 `'grid'`，其余（含异常）一律返回 `'list'`。
  - 切换处理 `onLayoutChange`：`setLayout` + `try { localStorage.setItem(...) } catch {}`（隐私模式/禁用存储时不报错）。
- `useState<LayoutMode>(readInitialLayout)`：**默认 `'list'`**。
- 在「申请列表」的 `.panel-header` 内、计数 `<p>` 之后加：
  - `<Tabs size="sm" ariaLabel="申请列表布局" value={layout} onChange={...} items={[{ value: 'list', label: '列表' }, { value: 'grid', label: '卡片' }]} />`
- `ApplicationList` 的 `className` 改为：
  `layout === 'grid' ? 'entity-list-grid' : 'entity-list-compact'`
- 不动 `ViewsPage.tsx`、首页 `HomePage.tsx`（用户只要求改申请库）。

### 2. 紧凑单行样式（`app.css`）

新增 `.entity-list-compact`（放在 `.entity-note` 规则附近）：

- 宽屏（`@media (min-width: 960px)`）：
  - `.entity-list-compact .entity-row { flex-wrap: nowrap; align-items: center; }`
  - `.entity-list-compact .entity-main { flex-direction: row; align-items: center; flex-wrap: nowrap; gap: var(--space-3); }`
  - `.entity-list-compact .entity-title-line { flex-wrap: nowrap; min-width: 0; overflow: hidden; }`（公司不缩或短省略，职位 `min-width: 0` 超长省略号，链接图标 `flex-shrink: 0`）
  - `.entity-list-compact .entity-meta { flex-wrap: nowrap; flex-shrink: 0; min-width: 0; }`，其中 `.entity-note` 限最大宽度（如 `max-width: 320px`）防长备注挤掉右侧按钮
  - `.entity-list-compact .entity-side { flex-shrink: 0; margin-left: auto; flex-wrap: nowrap; }`
- 窄屏（`<960px`）不加 `nowrap`，沿用默认换行，保证手机/窄窗口不横向溢出。

### 3. 小测试

- `frontend/tests/applications-layout.test.ts`：覆盖默认 `'list'`、存 `'grid'` 返回 `'grid'`、非法值回退 `'list'`、`localStorage` 抛错时不崩溃。

## Steps

- [x] 修改 `ApplicationsPage.tsx`：加布局 state + localStorage 记忆 + `panel-header` 里的 `Tabs` 切换 + 条件 `className`。
- [x] 修改 `app.css`：加 `.entity-list-compact` 紧凑单行样式（含窄屏换行兜底）。
- [x] 新增 vitest 小测试。
- [x] 本地跑测试与类型检查（宿主机无 `frontend/node_modules`，用已有的 `node:22-alpine` 镜像挂载 `frontend/` 执行 `npm ci && npm test && npm run typecheck`）。
- [x] 确保根目录有 `.env`（没有则 `cp .env.example .env`），执行 `make up`（即 `docker compose -f deploy/compose.local.yaml --env-file .env up -d --build` + 健康检查 + 幂等建测试号），**保留现有数据卷**。
- [x] 验证 `http://localhost:8080/health/ready` 正常、首页 HTML 可访问，把测试地址（http://localhost:8080）和登录账号告诉用户。

## Verification

1. `vitest run` 通过，`tsc` 类型检查通过（Docker 构建里的 `npm run build` 也会跑 `tsc -b`）。
2. 本地容器栈 `docker compose -f deploy/compose.local.yaml ps` 全部为 running/healthy。
3. 手动验收点（交付给用户）：
   - 打开 http://localhost:8080/applications，默认是「列表」布局：每行一条、横向占满整行，宽屏下公司/职位/时间/备注/状态/编辑删除按钮在一行内，长文本省略号不挤掉按钮。
   - 点「卡片」切回现在的多列块布局；刷新页面后仍保持上次选择。
   - 搜索、状态筛选、编辑、删除、新建弹窗均正常。
   - 原有申请数据仍在（未清库）。
