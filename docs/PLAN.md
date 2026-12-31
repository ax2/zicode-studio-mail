# 邮箱开发计划

[实时 Issue](https://github.com/ax2/zicode-studio-mail/issues) · [开放 PR](https://github.com/ax2/zicode-studio-mail/pulls) · [仓库里程碑](https://github.com/ax2/zicode-studio-mail/milestones) · [Project #4](https://github.com/users/ax2/projects/4) · [跨机交接](HANDOFF.md)

本仓维护邮箱界面、本地草稿、检索、账号与文件夹交互、附件预览和原生调试适配。桌面负责服务商连接、系统凭据、登录授权与原生文件操作。

## 开发顺序

1. **回执不确定时保护用户操作**　对照 [#124](https://github.com/ax2/zicode-studio-mail/issues/124) 回读当前星标与待同步方向。核对保存、更新、删除草稿与签名时的重试，保留用户后续输入。
2. **写信和附件**　复核 [#34](https://github.com/ax2/zicode-studio-mail/issues/34) 的草稿快捷保存。检查同名附件、批量另存、按附件查找、失败重试及清除缓存后的队列归属。
3. **多账号收件体验**　核对同名账号区分、跨账号搜索、文件夹增量、未读计数、星标和外链图片隐私。覆盖断网重连和账号切换。
4. **真实服务回读**　准备独立的 Gmail 与阿里邮箱测试账号，在授权范围内复核登录、撤权、收发、限流、附件和远端标记。合成资料验证与真实账号验收分别记录。

## 工作清单

以下为 2026-12-27 的交接快照。接手时先查看[按最近更新排序的开放事项](https://github.com/ax2/zicode-studio-mail/issues?q=is%3Aissue+is%3Aopen+sort%3Aupdated-desc)。保留每项的验收要求、原始评论和 GitHub 依赖。

| Issue | 工作内容 | 交接时状态 |
| --- | --- | --- |
| [#1](https://github.com/ax2/zicode-studio-mail/issues/1) | 内置邮箱：跨账号搜索、附件与日常收件体验 | 受阻 |
| [#2](https://github.com/ax2/zicode-studio-mail/issues/2) | 内置邮箱：收发与日常管理路线图 | 受阻 |
| [#3](https://github.com/ax2/zicode-studio-mail/issues/3) | 邮件自动缓存正文、默认显示图片并提供隐私选择 | 受阻 |
| [#4](https://github.com/ax2/zicode-studio-mail/issues/4) | 进入邮箱文件夹时立即刷新并定期同步当前目录 | 受阻 |
| [#5](https://github.com/ax2/zicode-studio-mail/issues/5) | 邮箱在正文顶部展示附件并支持预览 | 受阻 |
| [#6](https://github.com/ax2/zicode-studio-mail/issues/6) | 统一邮箱已读和未读的显示与操作 | 受阻 |
| [#10](https://github.com/ax2/zicode-studio-mail/issues/10) | 邮件列表支持星标筛选并显示同步失败 | 受阻 |
| [#34](https://github.com/ax2/zicode-studio-mail/issues/34) | 在草稿输入框内用 Ctrl+S 或 ⌘S 保存本地草稿 | 开发中 |
| [#82](https://github.com/ax2/zicode-studio-mail/issues/82) | 快捷视图保存结果不明确时保留输入，核对名称和筛选后再确认 | 待验证 |
| [#84](https://github.com/ax2/zicode-studio-mail/issues/84) | 新草稿保存回执丢失时保留编辑并只读核对，避免重试产生重复草稿 | 待验证 |
| [#86](https://github.com/ax2/zicode-studio-mail/issues/86) | 在草稿列表和删除确认中区分同主题、同收件人的多份草稿 | 待验证 |
| [#89](https://github.com/ax2/zicode-studio-mail/issues/89) | 删除本地草稿前明确随稿删除的附件数量 | 待验证 |
| [#92](https://github.com/ax2/zicode-studio-mail/issues/92) | 在独立邮箱的已保存草稿上添加和移除离线样例附件 | 待验证 |
| [#94](https://github.com/ax2/zicode-studio-mail/issues/94) | 移除草稿附件时区分同名文件，并标明按钮对应的附件 | 待验证 |
| [#96](https://github.com/ax2/zicode-studio-mail/issues/96) | 刷新本机搜索后同步已加载邮件的已读状态和目录未读数 | 待验证 |
| [#98](https://github.com/ax2/zicode-studio-mail/issues/98) | 草稿撤销回原文后解除误报的未保存提醒和附件锁定 | 待验证 |
| [#100](https://github.com/ax2/zicode-studio-mail/issues/100) | 让草稿保存失败提示始终可读，避免遮住正文、保存和删除按钮 | 待验证 |
| [#102](https://github.com/ax2/zicode-studio-mail/issues/102) | 离线样例标记已读的回执丢失后，可原地只读核对单封和批量结果 | 待验证 |
| [#104](https://github.com/ax2/zicode-studio-mail/issues/104) | 已有草稿更新回执丢失时，允许保留后续编辑并原地核对已存版本 | 待验证 |
| [#106](https://github.com/ax2/zicode-studio-mail/issues/106) | 批量保存附件时区分同主题同名文件的来源账号和文件夹 | 待验证 |
| [#108](https://github.com/ax2/zicode-studio-mail/issues/108) | 附件批量预览失败时在窗口内提示，并允许逐项移除后重试 | 待验证 |
| [#110](https://github.com/ax2/zicode-studio-mail/issues/110) | 删除本地草稿结果不明时，保留当前文字并只读核对原稿是否还在 | 待验证 |
| [#112](https://github.com/ax2/zicode-studio-mail/issues/112) | 本地草稿箱支持按附件文件名查找，并筛选带附件的草稿 | 待验证 |
| [#114](https://github.com/ax2/zicode-studio-mail/issues/114) | 清空或修改签名丢失回执后，核对已存版本并停止插入旧签名 | 待验证 |
| [#116](https://github.com/ax2/zicode-studio-mail/issues/116) | 屏蔽外链图片保存失败时，当前窗口仍停止显示和重试该账号的图片 | 待验证 |
| [#118](https://github.com/ax2/zicode-studio-mail/issues/118) | 切换邮箱后让仍有焦点的账号在目录内保持可见 | 待验证 |
| [#120](https://github.com/ax2/zicode-studio-mail/issues/120) | 在目录中用邮箱地址区分同名账号，包括打开和展开按钮的无障碍名称 | 待验证 |
| [#122](https://github.com/ax2/zicode-studio-mail/issues/122) | 清除邮箱缓存或移除账号时，从附件批量保存队列撤下该账号的项目 | 待验证 |
| [#124](https://github.com/ax2/zicode-studio-mail/issues/124) | 本机星标写入回执丢失时，核对待同步选择并保留正确的重试方向 | 开发中 |

## 与桌面的边界

按本仓的编号里程碑和实际验收排期。旧里程碑即使与桌面同名也仅用于追溯本仓计划。独立应用和 SDK 自行发布，桌面只集成 GitHub 最新稳定源包。草稿、工作分支和未发布的主线提交留在各自仓库。

- [桌面 #116 · Gmail OAuth、收发与撤权](https://github.com/ax2/zicode-studio-desktop/issues/116)
