# 邮件调试适配器

`dev.ts` 连接独立的示例和本地服务。React 由宿主提供，桌面端通过 `frontend/src/studio-sdk.ts` 提供正式能力。

生命周期、输入法和页头组件从 [Studio SDK](https://github.com/ax2/zicode-studio-sdk) 的正式发布包按锁恢复，见[文件映射](../studio-sdk.files.json)。修改共享功能前请阅读[调试与升级说明](../README.md)。请勿从其他仓库直接导入实现或读取桌面凭据。
