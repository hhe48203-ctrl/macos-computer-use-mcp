# Cua Basic 与共享驱动兼容性测试

[English version](../BENCH_COMPAT.md)

`npm run bench:compat` 列出 188 个用例，不打开窗口。上游源码锁定在 [trycua/cua 提交 `3ba6c9d`](https://github.com/trycua/cua/tree/3ba6c9dff63e38084324306f23fd27513381f1be)。Basic 任务模块、HTML 与共享驱动夹具位于 [tests/fixtures/cua-compat](../../tests/fixtures/cua-compat)。两套测试各自记录结果。

| 套件 | 覆盖 | 判分依据 |
| --- | --- | --- |
| Basic | 在 macOS WKWebView 上载入上游 13 类任务的全部 68 个变体。上游脚本解法通过本项目的 MCP 操作夹具。 | 上游 Python 判分器读取原始夹具状态。 |
| 共享驱动 E2E | Electron、Tauri 和 WKWebView 各执行 40 种动作、寻址与投递组合。 | 原始网页夹具记录实际结果，后台组另核验焦点、遮挡、指针和输入。 |

E2E 移植范围是[共享的 120 个 macOS 组合](https://github.com/trycua/cua/blob/3ba6c9dff63e38084324306f23fd27513381f1be/libs/cua-driver/docs/test-matrix.md#harness-e2e-shared-web-applications)。上游可选的模型感知、Rust SDK 和各平台专用测试各有运行器。测试适配器经真实的本地 MCP 服务和 helper 执行。公开 `app` 输入方法默认走后台，测试适配器只对自己启动的前台用例显式选择原生前台路径。AX 组选择元素，PX 组使用新截图的坐标映射。Basic 判分器可以像上游一样读取夹具 DOM，输入动作通过 MCP 投递。Linux pywebview 与 macOS WKWebView 在原生选择器等控件上有差异，Basic 分数应视为本项目的 macOS 兼容性结果。

## 准备和运行

需要 Node 22.13+ 或 24+、Python 3、带 Xcode Command Line Tools 的 Mac 和已构建的原生 helper。Tauri 夹具通过 rustup 使用锁定的 Rust 1.92。如果 Cargo 不在 PATH，可用 `CU_COMPAT_CARGO` 指定可执行文件。Electron 和 Basic 页面资源使用独立的 npm 锁文件。准备阶段不打开桌面窗口。

```sh
npm ci --ignore-scripts
npm run build
npm run bench:compat -- --prepare
npm run bench:compat -- --suite e2e --host wkwebview --match 'left-click|drag'
```

使用预留的解锁桌面，通过 `npm run doctor` 检查辅助功能和屏幕录制权限。前台组可能移动系统鼠标。后台组必须由自建见证窗口完全盖住测试窗口。测试时请暂停其他输入。运行器复用现有测试夹具租约。

```sh
npm run bench:compat -- --run --suite basic --match '^(click-button|drag-drop)-1$'
npm run bench:compat -- --run --suite e2e --match '^electron-left-click-'
npm run bench:compat -- --run
```

`--host`、`--delivery`、`--match` 与 `--limit` 在准备或执行前过滤计划。全套串行运行，无需模型和账号。`artifacts/bench-compat-*/summary.json` 记录通过、失败、干扰和环境错误。逐例证据包含夹具状态和 MCP 结果。即使任务成功，观测到的干扰也会记录。失败和中断会返回非零退出码。这些见证检查的覆盖范围与 Bench v2 八项计分和真人并用测试不同。

要在当前用例结束后暂停，可在运行目录中创建 `STOP` 文件，或按 Ctrl+C。续跑前移除 `STOP` 文件。用 `--run --resume artifacts/bench-compat-…/summary.json` 加上原筛选条件续跑，已记录的结果会保留，中断的用例会写入单独的证据目录。续跑时会核对计划、macOS 构建版本、夹具和驱动源码。

上游来源与许可见[夹具说明](../../tests/fixtures/cua-compat/NOTICE.md)。
