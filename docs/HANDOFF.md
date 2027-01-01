# 邮箱跨机交接

[开发计划](PLAN.md) · [调试与架构说明](../README.md) · [稳定版本](https://github.com/ax2/zicode-studio-mail/releases/latest) · [构建记录](https://github.com/ax2/zicode-studio-mail/actions/workflows/release.yml)

## 从哪里开始

[邮箱 v0.1.7](https://github.com/ax2/zicode-studio-mail/issues/218) 修复桌面集成时的 React 依赖和模型设置、顶级目录翻译。沿用 [v0.1.6 的宿主接入要求](v0.1.6.md)。复核稳定包时以最新正式 Release 的标签、提交及资产摘要为准。下方 2026-12-27 的记录保留作历史基线。

2026-12-27 核对的正式版本为 [v0.1.5](https://github.com/ax2/zicode-studio-mail/releases/tag/v0.1.5)，发布提交 [452136d0f0](https://github.com/ax2/zicode-studio-mail/commit/452136d0f075b8ef55eaedad415761398fa50719)。新开发先获取远端 main，再确认对应 Issue 和 PR 的最新提交。复现已发布版本时使用标签。

建议单独开一个邮箱独立会话。只改本仓，先读 [AGENTS.md](../AGENTS.md) 和 [计划](PLAN.md)。从 [Project #4](https://github.com/users/ax2/projects/4) 按 Repository 筛选 ax2/zicode-studio-mail，核对模块、负责会话、优先级与依赖。无需复制另一台机器的会话、开发缓存或整套桌面仓库。

## Windows 独立启动

准备 Git、GitHub CLI、Node.js 22.13 或更高的 22.x 版本及 Bun 1.4.3。原生调试还需要 Rust stable 与 Visual Studio C++ 构建工具。首次安装需要联网。以下命令适用于空目录。

~~~powershell
git clone --config core.longpaths=true https://github.com/ax2/zicode-studio-mail.git
Set-Location -LiteralPath .\zicode-studio-mail
git status --short --branch
gh issue list -R ax2/zicode-studio-mail --state open --limit 100
gh pr list -R ax2/zicode-studio-mail --state open --limit 100
bun install --frozen-lockfile
bun run dev --port 5192 --strictPort
~~~

若已有检出，先查看本地差异、当前分支和上游，执行 `git fetch origin` 后再选择工作分支。不要覆盖未推送提交。开发入口为 `src/`、`native/` 与 `dev/`。默认访问 [127.0.0.1:5192](http://127.0.0.1:5192/)，以终端实际地址为准。

## 最小验证

用两个合成账号创建同主题草稿，添加同名附件后重启。模拟标记回执丢失，核对重试方向与未读数。

样例和 SQLite 资料使用独立目录。不要导入日常邮箱、凭据和邮件原文。真实发送、外链图片加载及写入服务器必须另外获得相应授权。

结束调试后按改动范围运行以下检查，记录实际使用的提交、测试数据类型和仍未覆盖的场景。单独运行原生调试可用 `bun run dev:native`。

~~~powershell
bun run verify
bun run test:native
bun run smoke:native
~~~

## 在途分支

下表仅供 2026-12-27 定位分支。先[刷新 PR 列表](https://github.com/ax2/zicode-studio-mail/pulls)，再查看头提交、目标分支、检查与评审结果。目标是其他 PR 时先核对其上游，保留原有分支关系。未合并的改动不随普通 main 检出自动出现。

| PR | 状态 | 开发分支 | 目标 | 头提交 |
| --- | --- | --- | --- | --- |
| [#83](https://github.com/ax2/zicode-studio-mail/pull/83) | 草稿 | codex/mail-view-save-check | main | 908edab3e |
| [#85](https://github.com/ax2/zicode-studio-mail/pull/85) | 草稿 | codex/mail-draft-save-check | main | cd36c543a |
| [#88](https://github.com/ax2/zicode-studio-mail/pull/88) | 草稿 | codex/mail-draft-labels | main | aa3adfb84 |
| [#91](https://github.com/ax2/zicode-studio-mail/pull/91) | 草稿 | codex/mail-draft-delete-files | main | 678e86c09 |
| [#93](https://github.com/ax2/zicode-studio-mail/pull/93) | 草稿 | codex/mail-sample-draft-attachment | main | 5553dbd84 |
| [#95](https://github.com/ax2/zicode-studio-mail/pull/95) | 草稿 | codex/mail-draft-file-names | [#93](https://github.com/ax2/zicode-studio-mail/pull/93) | bd54fa2b8 |
| [#97](https://github.com/ax2/zicode-studio-mail/pull/97) | 草稿 | codex/mail-search-read-sync | main | facf0261d |
| [#99](https://github.com/ax2/zicode-studio-mail/pull/99) | 草稿 | codex/mail-undo-clean | [#85](https://github.com/ax2/zicode-studio-mail/pull/85) | a80c2bf7c |
| [#101](https://github.com/ax2/zicode-studio-mail/pull/101) | 草稿 | codex/mail-workspace-alert | main | c2f85ace5 |
| [#103](https://github.com/ax2/zicode-studio-mail/pull/103) | 草稿 | codex/mail-sample-read-check | main | 32adeb053 |
| [#105](https://github.com/ax2/zicode-studio-mail/pull/105) | 草稿 | codex/mail-check-existing-draft | [#99](https://github.com/ax2/zicode-studio-mail/pull/99) | 995dbf38e |
| [#107](https://github.com/ax2/zicode-studio-mail/pull/107) | 草稿 | codex/mail-attachment-source | main | bd1374e07 |
| [#109](https://github.com/ax2/zicode-studio-mail/pull/109) | 草稿 | codex/mail-attachment-queue-recovery | [#107](https://github.com/ax2/zicode-studio-mail/pull/107) | 38911029f |
| [#111](https://github.com/ax2/zicode-studio-mail/pull/111) | 草稿 | codex/mail-check-deleted-draft | [#105](https://github.com/ax2/zicode-studio-mail/pull/105) | c97352964 |
| [#113](https://github.com/ax2/zicode-studio-mail/pull/113) | 草稿 | codex/mail-draft-attachment-search | [#88](https://github.com/ax2/zicode-studio-mail/pull/88) | 91110d8d5 |
| [#115](https://github.com/ax2/zicode-studio-mail/pull/115) | 草稿 | codex/mail-signature-save-reconcile | main | cc6cb8210 |
| [#117](https://github.com/ax2/zicode-studio-mail/pull/117) | 草稿 | codex/mail-local-image-block | main | c126e96d4 |
| [#119](https://github.com/ax2/zicode-studio-mail/pull/119) | 草稿 | codex/mail-visible-account-switch | main | 578bafb23 |
| [#121](https://github.com/ax2/zicode-studio-mail/pull/121) | 草稿 | codex/mail-distinct-account-names | main | 301493120 |
| [#123](https://github.com/ax2/zicode-studio-mail/pull/123) | 草稿 | codex/mail-purge-attachment-queue | main | e60313b65 |
| [#125](https://github.com/ax2/zicode-studio-mail/pull/125) | 草稿 | codex/mail-star-receipt | main | 7d7745a88 |

## 完成交接

将改动、验证和限制记录到本仓对应 Issue，提交到自己的分支。日常开发保持当前版本。正式发布时按 [README](../README.md) 和发布工作流生成带版本与摘要的源包。桌面使用已发布版本，仓库间只交换稳定源包与公开协议。
