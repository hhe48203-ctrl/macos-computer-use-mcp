# 诊断日志

[English version](../DIAGNOSTICS.md)

诊断日志默认关闭。启动本地 MCP 服务或客户端前，将 `CU_DIAGNOSTIC_LOG_DIR` 设为你管理的目录。Pi 用户可将它加入 `~/.pi/agent/mcp.json` 中 `macos_computer_use` 的 `env`，并在已打开的会话内执行 `/reload`。移除该设置并重连即可关闭日志。

```sh
CU_DIAGNOSTIC_LOG_DIR="$HOME/Library/Logs/macos-computer-use-mcp" npm start
```

容器部署时，在 macOS 宿主机的 `container-host` 或独立 `broker` 进程设置同一变量。宿主机记录 broker 会话和原生调用。启动器将日志目录保留在宿主机，并维持容器原有的文件系统权限。

## 定位问题

每个进程独立写入有版本号的 JSONL 文件，用 `run` 标记该次运行，`sequence` 表示进程内的顺序。`execution`、`generation` 将原生 `operation` 关联到 REPL 调用。宿主机 broker 则用会话和请求 ID 关联原生操作。可用时间戳对照 Pi 记录和宿主机日志。

| 记录 | 上下文 |
| --- | --- |
| `execution.start`、`execution.finish`、`session.invalidate` | 超时配置、耗时、结果、输出大小、重置或取消原因 |
| `operation.start`、`operation.finish` | 原生方法、选定的不含内容的参数、可解析的窗口身份及几何、错误码和验证状态 |
| `operation.finish` 的原生详情 | 选定输入路径、是否尝试投递、操作前后的焦点采样和窗口顺序、可用时的光标可见性 |
| `broker.session.start`、`broker.session.end`、`broker.request.rejected` | broker 会话关联、撤销原因和被拒绝的请求 ID |

排查窗口升层或光标问题时，找到对应的 `operation.finish`，查看 `response.route`、`dispatchAttempted`、`order`、`focus` 和 `cursor`。即使操作成功或窗口随后恢复了原有层级，`order.crossing` 也会记录检测到的升层。尝试投递的动作可能失败或部分生效，重试前应重新观察。超时或断连时，开始或结束记录可能缺少原生回复。旧版 helper 可能缺少原生诊断详情，请求及结果仍能记录。

```sh
jq -c 'select(.event == "operation.finish" and .outcome == "error")' /path/to/run.jsonl
```

新文件权限为 `0600`，新目录为 `0700`。每个进程最多保留当前文件和上一轮转文件，每个最多 4 MiB。较早的运行记录可按需清理。写入失败时会关闭日志并在 stderr 提示一次。日志保存在本机，包含 bundle ID、进程 ID 和窗口坐标等元数据。JavaScript、工具标题、输入文字、凭证、窗口标题、AX/OCR 内容、截图、剪贴板数据、调用栈及原始错误消息均省略。分享日志前请先检查。
