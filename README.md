# ZiCode Studio Mail

独立的邮件应用，基于 [Studio Desktop f55ca4b0](https://github.com/ax2/zicode-studio-desktop/tree/f55ca4b0) 拆分。仓库包含 React 界面、SDK 1.0 适配器、独立调试宿主和 SQLite 业务模块。无需 Studio 源码、Tauri、Pi 或邮箱凭据。

## 本地开发

使用 Bun 1.4.3 和 Node.js 22.13 或更高版本。原生模式还需要 Rust stable 及 Windows C++ 生成工具。

```powershell
bun install --frozen-lockfile
bun run dev
# 或启动原生调试
bun run dev:native
```

打开终端的回环地址。两种模式都使用虚构的 Gmail 和阿里邮箱样例、只读收件箱与本地搜索。通过“新建”编辑草稿。内存模式刷新后重置。原生模式以 SQLite 存储草稿、账号、签名和阅读偏好，重启后可再次打开。工作目录默认为 .cache/dev-mail，可用 STUDIO_MAIL_DEV_DIR 指定专用的本地调试目录。请勿指定真实邮箱目录或输入生产凭据。浏览器只与本地 Vite 通信，调试宿主不包含网络邮件客户端、系统密钥或文件选择器。

真实账号认证、联网收发、附件文件操作、远程图片授权、投递回执和实际提供商缓存由桌面宿主负责。独立调试只演示示例消息和本地业务。离线适配器拒绝未知提供商操作。测试使用临时数据库。

## 校验和发布

```powershell
bun run verify
bun run test:native
bun run smoke:native
```

`bun run smoke:native` 使用临时 SQLite 数据库，先检查草稿重开和修订冲突，再通过邮件界面保存中英文草稿并核对附件提醒。测试使用本地接收端记录确认次数，覆盖返回编辑、取消、连续确认、引用历史和已附文件。正常调试模式仍禁止发送，测试不连接外部邮箱。

应用通过 @zicode/studio-sdk 引入共享的命令类型、国际化、输入法处理和页头插槽。sdk/index.ts 和 package.json 固定自 Studio 的 packages/studio-sdk。桌面构建映射到宿主的 frontend/src/studio-sdk.ts。

更新 package.json 版本，先推送 main，再推送相同版本的 vX.Y.Z 标签。Windows CI 校验前端、Rust 与重启读写，发布 studio-mail.json。制品仅含应用源码和测试、两份样式、中文词条及本地存储模块。主项目校验标签、提交和摘要，按版本更新锁文件并生成 PR。调试数据、SDK 副本和开发宿主均不进入桌面快照。

桌面仓库按锁文件在构建时恢复应用。定时任务会合并同批发布的升级，所有检查通过后自动合并 PR。标签发布要求工作树干净，包小于 8 MiB 且最多 500 个文件。详见[交付流程](https://github.com/ax2/zicode-studio-desktop/blob/main/docs/studio-apps.md)。
