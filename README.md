# ZiCode Studio Mail

独立的邮件应用，基于 [Studio Desktop f55ca4b0](https://github.com/ax2/zicode-studio-desktop/tree/f55ca4b0) 拆分。仓库包含 React 界面、SDK 1.0 适配器、独立调试宿主和 SQLite 业务模块。无需 Studio 源码、Tauri、Pi 或邮箱凭据。

## 本地开发

邮件应用可在本仓单独开发、测试和提交 PR，不需要启动桌面或其他子应用。使用 Bun 1.4.3 和 Node.js 22.13 或更高版本。原生模式还需要 Rust stable 及 Windows C++ 生成工具。

```powershell
bun install --frozen-lockfile
# 内存模式，http://127.0.0.1:5192
bun run dev --port 5192 --strictPort
# 或启动原生调试，http://127.0.0.1:5182
cargo build --locked --manifest-path native/Cargo.toml
bun run dev --mode native --port 5182 --strictPort
```

打开终端的回环地址。端口已占用时，命令会退出。两种模式都使用虚构的 Gmail 和阿里邮箱样例，支持本地搜索、星标和草稿。内存模式刷新后重置。原生模式以 SQLite 存储草稿、账号、签名、阅读偏好和待同步星标，重启后可再次打开。工作目录默认为 `.cache/dev-mail`，可用 `STUDIO_MAIL_DEV_DIR` 指定专用的本地调试目录。请勿指定真实邮箱目录或输入生产凭据。浏览器只与本地 Vite 通信，调试宿主不包含网络邮件客户端、系统密钥或文件选择器。

打开两个账号的 Editorial calendar，可以预览各自的 outline.txt。阿里邮箱这封样例还包含 checklist.txt。切换到 Archive，Archived note 与收件箱第一封邮件的 UID 相同，预览它的同名附件会看到上期提纲。Gmail 的「设计评审安排」包含中文议程。可在所有账号的搜索结果中核对附件来源，按 Esc 关闭预览并回到原按钮。Offline workspace 没有附件。

附件内容全部来自独立调试目录中的固定文本，只支持预览，不下载、另存、排队或向提供商申请权限。仅显式启用隔离模式并提供本地样例时使用此能力，桌面宿主仍采用原有授权和预览流程。

在收件箱或所有账号的搜索结果里打开一封样例，可以回复。搜索结果已有本地纯文本正文时，还能像在收件箱里一样直接转发。草稿保存在原邮件所属账号。回复可使用该账号的回复签名，转发会引用已保存的文字，不含附件。样例生成的是本地文本草稿，不创建服务商会话，不能发送。

在收件箱打开或勾选样例，使用「样例标为已读」和「样例标为未读」核对已加载的未读数和筛选结果。搜索阅读区也可以手动切换。打开样例不会自动标为已读，两个账号和同 UID 的不同文件夹互不影响。内存模式刷新后重置，原生模式在当前隔离资料中保留。此操作不会提交给邮件服务商。

在阿里邮箱的收件箱和 Archive 文件夹分别给第一封邮件加星，按账号跨文件夹查看星标，再取消其中一封。两封样例邮件的 UID 相同，取消操作只影响对应文件夹。离线重试不会增加待处理记录。取消后可在未同步列表里找到这封邮件。独立宿主始终离线，不会把操作标成已同步。

在搜索中选择一个账号，按发件人、文件夹和日期筛选后可保存为视图。比如在阿里邮箱选择 Archive，发件人填 Lin，保存并运行后应只看到 Archived note。视图不保存关键词。可按账号重命名或删除视图，原邮件不受影响。原生模式重启后可复用，内存模式刷新后清空。

在原生模式下，用两个窗口打开同一封测试草稿。第一个窗口保存修改后，第二个窗口再次保存会提示版本冲突。选择「另存为新草稿」会保留第二个窗口的收件人、主题和正文，附件和回复关系留在原稿。也可以选择「重新载入草稿」并确认放弃当前编辑，查看最新版本。

真实账号认证、联网收发、附件文件操作、远程图片授权、投递回执和实际提供商缓存由桌面宿主负责。独立调试只演示示例消息和本地业务。离线适配器拒绝未知提供商操作。测试使用临时数据库。

## 校验和发布

```powershell
bun run verify
bun run test:native
bun run smoke:native
```

`bun run verify` 检查类型、组件测试、构建和打包，`bun run test:native` 运行 Rust 测试。`bun run smoke:native` 使用临时 SQLite 数据库，重启宿主检查双账号、跨文件夹星标及待同步取消操作，并检查草稿重开和修订冲突。附件提醒测试通过邮件界面保存中英文草稿，使用本地接收端记录确认次数，覆盖返回编辑、取消、连续确认、引用历史和已附文件。正常调试模式仍禁止发送，测试不连接外部邮箱。

应用通过 @zicode/studio-sdk 引入共享的命令类型、国际化、输入法处理和页头插槽。sdk/index.ts 和 sdk/package.json 来自独立的 SDK 发行包。桌面构建映射到宿主的 frontend/src/studio-sdk.ts。

更新 package.json 版本，先推送 main，再推送相同版本的 vX.Y.Z 标签。Windows CI 校验前端、Rust 与重启读写，发布 studio-mail.json。制品仅含应用源码和测试、两份样式、中文词条及本地存储模块。主项目校验标签、提交和摘要，按版本更新锁文件并生成 PR。调试数据、SDK 副本和开发宿主均不进入桌面快照。

桌面仓库为每个子应用单独提交升级 PR。桌面构建只按已合入的锁文件恢复应用版本。本仓的开发分支和未合入的升级不影响桌面发版。标签发布要求工作树干净，包小于 8 MiB 且最多 500 个文件。详见[交付流程](https://github.com/ax2/zicode-studio-desktop/blob/main/docs/studio-apps.md)。

## 单独运行和升级 SDK

在本仓库使用 Node 22、Bun 1.4.3、Git 和 curl。运行 `bun install --frozen-lockfile` 时从 [Studio SDK](https://github.com/ax2/zicode-studio-sdk) 的正式发布包按锁恢复，无需桌面源码或相邻工作目录。

- `bun run dev` 启动[内存模式](http://127.0.0.1:5192/)。在 `src/` 设置断点，开发宿主位于 `dev/`。
- `bun run dev:native` 启动[独立 Rust 服务](http://127.0.0.1:5182/)。服务只监听本机。按 Ctrl+C 停止。操作系统的窗口和授权仍需在桌面验收。
- 切换分支后可运行 `bun run sdk:restore`。通过 `bun run sdk:verify` 检查文件，通过 `bun run verify` 验证应用。首次离线恢复可用环境变量 `STUDIO_SDK_ARCHIVE` 指定对应版本的 `studio-sdk.json`。摘要和版本检查仍会执行。

[使用清单](studio-sdk.files.json)中的路径都由[版本锁](studio-sdk.lock.json)管理。请在 SDK 仓库修改共享模块，本地编辑会阻止覆盖。[自动升级](.github/workflows/studio-sdk.yml)每六小时检查正式版，兼容升级只修改 SDK 锁，检查通过后合并。应用包声明接口版本 `1.0.0`，不包含 SDK 源码。更新 SDK 不会发布应用或桌面安装包。
