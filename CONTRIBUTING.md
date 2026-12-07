# 贡献指南（3–5 人 GitHub 协作）

感谢参与 **finance-site**。本文说明分支、PR、数据库与 AI 协作约定。

## 1. 首次加入

```bash
git clone https://github.com/<org>/finance-site.git
cd finance-site
```

1. 安装 **Node.js 20 LTS**（可用 [nvm-windows](https://github.com/coreybutler/nvm-windows) 或 `fnm`，仓库有 `.nvmrc`）
2. `npm install`
3. 复制环境：`copy .env.example .env.local`（macOS/Linux 用 `cp`）
4. 向负责人索取/配置 `DATABASE_URL`、`FMP_API_KEY` 等（**不要**发到公开 Issue）
5. `npm run db:migrate`
6. `npm run dev` → http://localhost:3000

用 **Cursor** 开发时，打开本仓库即可自动加载 `.cursor/rules/`。给 AI 任务时可 `@AGENTS.md`。

## 2. 分支策略

| 分支 | 用途 |
|------|------|
| `main` | 可部署的稳定线，受保护 |
| `feature/<模块>-<简述>` | 新功能 / 修复 |
| `fix/<简述>` | 紧急修复（可选） |

示例：

- `feature/macro-folder-dnd`
- `feature/markets-ibkr-search`
- `fix/statistical-analysis-suspense`

```bash
git checkout main
git pull origin main
git checkout -b feature/macro-xxx
# ... 开发 ...
git push -u origin feature/macro-xxx
```

在 GitHub 上开 **Pull Request** → 选 `main` 为 base。

## 3. Pull Request 规范

- 标题：简短说明「做了什么」（中文或英文均可）
- 填写 PR 模板（变更说明、测试、是否含 migration）
- 人工审阅可选。人工或 AI 编写的变更均按同一套 CI 门槛验收。
- `main` 的必过检查 `build`、`l3` 和 `billing-integration` 全部通过后即可合并。
- 合并方式：**Squash merge**（保持 `main` 历史清晰）

合并后：

```bash
git checkout main
git pull origin main
# 若 PR 含 migration：
npm run db:migrate
```

## 4. 数据库变更（重要）

1. 在 Issue 或群里说「我要改 schema」
2. 本地改 `prisma/schema.prisma` → `npm run db:migrate:dev`
3. 把 `prisma/migrations/` 一并提交
4. PR 描述写明：其他人合并后需执行 `npm run db:migrate`

**禁止**：两人同时提交不同 migration 到同一 PR 周期；禁止手改已上 `main` 的 migration 文件。

## 5. 代码与提交

- 提交信息：一句说清目的，例如 `fix: wrap statistical-analysis in Suspense`
- 小步提交，一个 PR 只做一类事
- 提交前本地统一执行：

```bash
npm run verify:commit
```

开发过程中需要更快反馈时可运行 `npm run verify:quick`（不含生产构建）。完整测试策略与模块矩阵见 [docs/TEST_STRATEGY.md](./docs/TEST_STRATEGY.md)。

Windows：构建前 **停止** `npm run dev` / `npm run start`，避免 Prisma 文件锁。

## 6. GitHub 仓库设置（维护者做一次）

在 GitHub → **Settings → Branches → Branch protection rules** → `main`：

- [x] Require a pull request before merging
- [x] Require approvals（1）
- [x] Require status checks to pass（选 `CI / build`；该 job 已包含测试、schema、lint 与 build）
- [x] Do not allow bypassing（可选，管理员也走 PR）

**Settings → Secrets and variables**（若用 GitHub Actions 部署再加；当前 CI 仅需 dummy DB URL）。

邀请成员：**Settings → Collaborators**，3–5 人添加为 Write 或 Maintain。

## 7. 用 AI 协同的建议

| 做法 | 说明 |
|------|------|
| 共享 `.cursor/rules/` | 已入库，全员一致 |
| 任务写清范围 | 「只改 `src/app/macro/`，不要动 prisma」 |
| 一任务一分支 | 避免两人同一文件冲突 |
| PR 里 @ 人 | 指定 Reviewer |
| 大文件先拆 | 再让 AI 改子组件 |

## 8. 冲突处理

```bash
git checkout feature/xxx
git fetch origin
git merge origin/main
# 解决冲突后
git add .
git commit
git push
```

宏观/K 线大文件冲突时，优先保留 **双方功能** 再手动合并 import，不要整文件用一方覆盖。

## 10. 生产部署（阿里云）

生产环境使用 **GitHub Actions + tar**，配置文件：`.github/workflows/deploy.yml`。

```text
git push main
  → Actions: build + deploy-pack.mjs → deploy.tar.gz
  → scp 到 /opt/finance-site-shared/
  → deploy-release.sh：旁路解压 → migrate/apply → 空闲端口拉起
  → 健康检查 → nginx upstream 切流 → 停旧进程（零停机）
```

**服务器上不需要 `git pull`**。`/opt/finance-site` 现为指向当前 release 的符号链接；以 Actions 是否成功为准。细节见 [docs/ZERO_DOWNTIME_DEPLOY.md](./docs/ZERO_DOWNTIME_DEPLOY.md)。

手动排查时：

```bash
readlink -f /opt/finance-site
cat /opt/finance-site-shared/active-port
pm2 status
curl -fsS http://127.0.0.1:$(cat /opt/finance-site-shared/active-port)/api/health
# 仅当 deploy 日志里 data:apply 失败时：
cd /opt/finance-site && npm run data:apply
```

数据落库细节见 [docs/DATA_DEPLOY_SYNC.md](./docs/DATA_DEPLOY_SYNC.md)。Secrets：`DEPLOY_HOST`、`DEPLOY_SSH_KEY`（在 GitHub 仓库 Settings）。

## 11. 获取帮助

- 架构与命令：`AGENTS.md`
- 环境与数据源：`README.md`
- Bug：GitHub Issue（选 Bug 模板）
