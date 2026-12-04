# 仓库开发指南

[English version](../../AGENTS.md)

## 环境与验证

- 开发时使用 Node.js 22.13 及以上的 22.x 版本，或 Node.js 24 及以上版本。运行 `npm ci --ignore-scripts` 安装依赖。
- 运行 `npm run check` 执行 ESLint、通用 JS 测试和文档检查。可用 `npm run lint` 单独执行 ESLint。这些命令无需原生 helper 或桌面权限。将新增的 macOS 专用测试文件登记到 `scripts/check.mjs`。
- 修改 Swift 或原生桥接时运行 `npm run check:native`。它在装有 Xcode 命令行工具的 macOS 上构建到 `.build`，再跑完整的 Node 回归测试。若当前 helper 正由 MCP 客户端使用，请在独立检出中运行。
- 用 `npm run doctor` 查看已构建 helper 的状态和 macOS 权限。验证桌面行为时，从 [README](README.md#开发验证与许可证) 选择相关的 `npm run test:*` 命令，在已解锁、已授权的桌面上使用自建测试窗口并串行执行。Benchmark 和真人试验需预留桌面。
- 报告已执行的检查和未覆盖的范围。离屏测试、真实桌面测试和真人并发验收各自覆盖不同的行为。发布时按[验证记录](VALIDATION.md)验收实际归档。

## 汇报方式

- 先用一两句说结果，再给证据。成了就说成了，没成就先说没成。
- 说法要直白：句子短、用常见词、一行一件事。术语第一次出现时解释一句，之后固定用它。
- 给数字和实测到的行为，不要形容词。不要写“全面”“健壮”“无缝”这类不携带信息的词。
- 不要堆名词。连着两个还行；三个以上（`原生桥接请求串行化生命周期保障`）读者就得先拆句子。把其中一个改成动词：`helper 一次只处理一个请求`。
- 读者需要脑补的地方配一个小例子：前后对比、一条命令、两行代码。
- 说明没测什么。`未测：多屏` 属于结果本身，不是脚注。
- 篇幅跟着问题走。一句话的问题，回答几行就够，不要写成报告。

示例：

```text
反例：
  对坐标子系统做了全面修复，检查全部通过。
  同时验证了后台事件投递隔离防护的行为。

正例：
  点和像素原来不清楚：click([120, 90]) 落点取决于此前是否刚截过图。

    之前  同一个调用可能落到两个不同位置
    之后  每次调用都报告自己实际用了哪种单位

  改了 src/cua.mjs。57 项测试通过。未测：多屏。
  那个检查后台事件确实送达的防护，现在也在这个测试里跑。
```

## 代码导航与约束

- `src/server.mjs` 通过 MCP stdio 提供 `js` 和 `js_reset`。stdout 只承载协议流量。设置 `CU_BROKER_URL` 时使用 `RemoteBridge`，否则使用本地 `Bridge`。
- `src/repl.mjs` 和 `src/repl-worker.mjs` 管理执行与会话生命周期。`src/bridge.mjs` 在宿主机上管理 Swift helper。`src/broker.mjs` 与 `src/remote-bridge.mjs` 负责容器拆分：broker 拥有 helper 生命周期、认证、策略与租约过期；容器不得直接 spawn helper。取消、超时、reset、断连与租约过期都必须终止待处理的原生操作。修改操作中断后，先重新观察目标再重试。
- `src/container-host.mjs` 与 `Dockerfile` 将 Node MCP 服务器打包进受限容器，helper 仍留在 macOS。优先使用该路径，不要把宿主机目录挂进容器。
- `src/cua.mjs` 实现应用和窗口绑定及坐标处理。`src/tools.mjs` 校验原生请求。拒绝有歧义的目标、过期的快照和失效的坐标，并保持行为与 [JS API](JS_API.md) 一致。
- `native/` 负责 macOS Accessibility、截图、输入和光标覆盖层。保留默认后台路由，显式启用前台操作，并通过 macOS 正常授予权限。见[架构](../ARCHITECTURE.md)。

双语文档改动时同步中文页。本地产物和研究材料留在工作区。新项目先初始化 Git 仓库，开发时按功能提交。版本通过验收后再创建发行标签。
