# Pelago 维护与发布手册

**Pelago** 是基于开源项目 [`stablyai/orca`](https://github.com/stablyai/orca)（MIT License）演进的多 Bot 协同与指挥中心桌面应用。

- **当前公开版本（Public Version）**：`v0.0.5`
- **当前上游基线（Upstream Base）**：`Orca v1.4.290`
- **公开仓库**：`https://github.com/UCAS-ZTC/Pelago`

---

## 一、版本策略与分支约定

1. **双层版本标识**
   - **公开版本号**：`package.json` 的 `"version"` 字段与 Git Release Tag 统一使用标准 SemVer，原生归属 `stable` 自动更新通道；**每 10 个小版本进位升级一次次版本号**（`v0.0.1` → `v0.0.2` → … → `v0.0.9` → `v0.1.0`，`v0.1.9` → `v0.2.0`）。
   - **上游基线版本**：记录在 `package.json` 的 `"pelagoUpstreamOrcaVersion"` 与 [ztc-release-repo.ts](src/shared/updater/ztc-release-repo.ts) 的 `PELAGO_UPSTREAM_ORCA_VERSION`（当前为 `1.4.290`），在「设置 → 通用 → Pelago 版本与更新」、原生「关于」面板与插件兼容层（`pluginHostVersion` 自动对齐至 `1.4.290`）中统一呈现。
2. **线上与本地分支约定**
   - 公开仓库 `origin` 仅维护干净的 `main` 主干与 `vX.Y.Z` 正式发布 Tag。
   - 同步新上游版本时，可在本地保留只读远端 `upstream`（`https://github.com/stablyai/orca.git`）与本地基线分支用于三方合并，合并完成后以清晰提交推送至 `origin/main` 并同步更新 `PELAGO_UPSTREAM_ORCA_VERSION`。

---

## 二、Pelago 核心增量模块总览

| 能力模块 | 核心功能 | 主要新增/扩展目录 |
| --- | --- | --- |
| **模型无关员工与 FinOps** | 全 23 类 Agent 无损跨源切换、LRU-4 句柄池、Tier 1 Delta Resume / Tier 3 语义检查点、主人专属模型分级注册表（`ownerOnly`）、Bot 自主选模与并行子任务（`orca bot model`）、429 自动故障切换、SQLite WAL 账本与纯 SVG 预算看板 | `src/shared/ztc-bots/pelago-model-*`、`src/main/bots/pelago-model-routing/*`、`src/main/runtime/rpc/methods/pelago-model-*`、`src/cli/bots/pelago-model.ts`、`src/renderer/src/components/settings/bots/ztc-shared/PelagoModel*`、`src/renderer/src/components/pelago-org/PelagoModel*` |
| **层级多 Bot 协同与自主治理** | `Owner → 幕僚长 → 主管 → 专员` 组织树、图不变量（无环/深度/孤儿晋升/权限衰减）、Mode A/B/C 治理门禁、提案审批与审计一键回滚、自然语言配置 CLI/RPC | `src/shared/ztc-bots/pelago-*`、`src/main/bots/pelago-org/*`、`src/main/runtime/rpc/methods/pelago-*`、`src/cli/bots/pelago-*`、`src/renderer/src/components/pelago-org/*` |
| **零 Token 事件驱动监管** | 有向委派工单（`dispatch`/`report`/`escalate`/`accept`/`reject`/`cancel`）、反静默自动收割、失败/Worker 崩溃/暂停删除极速冒泡、`batch_all` 原子汇总屏障、纯代码看门狗与群聊幕僚长统筹 | `src/main/bots/pelago-org/pelago-delegation-*`、`pelago-event-hooks.ts`、`pelago-group-triage.ts` |
| **团队共享大脑** | 宿主 MCP & Google 默认继承（单 Bot 按 Server 静音与中继拦截）、全局热更新 `SOUL.md`/`MEMORY.md`/主题笔记、共享技能池与新建 Bot 默认模板 | `src/shared/ztc-bots/ztc-*`、`src/main/bots/ztc-shared/*`、`src/renderer/src/components/settings/bots/ztc-shared/*` |
| **Hark 风格实时交互卡片** | 专用 SQLite Worker 存储（`bot-cards.sqlite`）、乐观锁与流式 `patchPoint`、6 类纯 SVG 交互图表与点击下钻、4 域极简左导轨总控台 | `src/shared/ztc-cards/*`、`src/main/bots/ztc-cards/*`、`src/renderer/src/components/ztc-dashboard/*` |
| **返回值驱动事件引擎** | 3 级结构化 JSON 抽取、安全路径匹配路由、6 种联动动作（含 `$manager`/`$chief` 与零 Token 卡片更新）、防环/冷却治理、本地 `127.0.0.1` Webhook 与因果追踪 Replay | `src/shared/ztc-events/*`、`src/main/bots/ztc-events/*`、`src/renderer/src/components/ztc-events/*` |
| **全量三语 Overlay 与体验** | 独立简/繁/英三语词库（`pelago-zh.json` / `pelago-zh-Hant.json` `1,618` 键 100% 对齐 + `pelago-en.json` `96` 键）、Archipelago 标志主题 + 内置 Nebula Aura 4 变体插件、Fleet Sails 徽标、自适应 Bento 首页 / Auto-Fit 组织图、统一 4 步快速上手向导与 7 套一键装配玩法 | `src/shared/i18n/pelago-*`、`src/renderer/src/assets/pelago-theme.css`、`resources/plugins/launch/stablyai.orca-nebula-aura-theme/`、`src/renderer/src/components/bots/Pelago*` |
| **隐私守卫与发布自动化** | Pre-push & CI 敏感信息扫描护栏、本地双版本未脱敏构建归档（`.ztc-local-builds/`）、云端 Windows 无签名自动更新打包 | `config/scripts/ztc/*`、`config/ztc-release-overrides.cjs`、`.husky/pre-push`、`.github/workflows/pelago-*.yml` |

---

## 三、开源隐私与敏感信息护栏

- **本地未脱敏测试安装包（`.ztc-local-builds/`，已 gitignore）**：
  - `pnpm ztc:build:local`：本地构建 Windows 测试安装包并自动只保留最新 **2** 个版本（命名如 `0.0.5-local.<timestamp>`），绝不推送至线上仓库。
  - `pnpm ztc:local-builds:list`：查看当前本地保留的测试构建列表。
- **线上推送与 CI 强制门禁**：
  - `.husky/pre-push` 与 `.github/workflows/pelago-privacy-check.yml` 强制执行 `pnpm ztc:check:privacy`，拦截 API Keys、私钥、URL 凭据、本机绝对路径、内网 IP 及敏感文件，同时放行公开作者署名与 `127.0.0.1` 回环地址。

---

## 四、云端构建与发布流程（Windows）

推送符合标准 SemVer 格式 `v<major>.<minor>.<patch>` 的 Tag 即可触发 `.github/workflows/pelago-release-windows.yml` 自动构建并发布到 [UCAS-ZTC/Pelago Releases](https://github.com/UCAS-ZTC/Pelago/releases)：

```powershell
# 1. 更新 package.json 中的 version（如 0.0.5），本地完成测试与隐私扫描并提交到 main
git push origin main

# 2. 打上公开版本 Tag 并推送，自动触发 Windows 安装包构建与发布
git tag v0.0.5
git push origin v0.0.5
```

也可在 GitHub Actions 中手动触发 **Pelago Windows Release → Run workflow**。发布完成后会自动校验以下 3 个自动更新产物：

- `orca-windows-setup.exe`
- `orca-windows-setup.exe.blockmap`
- `latest.yml`
