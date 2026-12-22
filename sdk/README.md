# Studio SDK 1.0

第一方可信应用使用的生命周期接口。createStudioApp 接受打开命令及 React 视图工厂。宿主负责路由和容器，应用在切换目标时重新取值，移动容器时复用 React 根，销毁时释放组件及事件。Invoke<Request> 约束应用发给宿主的请求，不授予任意 Tauri 调用能力。

桌面通过 frontend/src/studio-sdk.ts 暴露当前版本的共享能力。TypeScript、esbuild 和 Vitest 都把 @zicode/studio-sdk 指向这一适配器。独立应用将相同模块名映射到本地开发适配器，使用本仓库 index.ts、package.json 的固定副本。React 由宿主提供。应用源码不得导入兄弟仓库或读取桌面凭据。

变更契约时先修改桌面 SDK 版本和适配器，再同步子项目快照。1.0 只接受完全匹配的版本。参见 [博客试点](../../docs/studio-blog.md)。
