# Diagnostic logs

[中文版本](zh-CN/DIAGNOSTICS.md)

Diagnostic logging is off by default. Set `CU_DIAGNOSTIC_LOG_DIR` to a directory you control before starting a local MCP server or its client. For Pi, add it to the `macos_computer_use` server's `env` in `~/.pi/agent/mcp.json` and run `/reload` in an existing session. Remove the setting and reconnect to turn logging off.

```sh
CU_DIAGNOSTIC_LOG_DIR="$HOME/Library/Logs/macos-computer-use-mcp" npm start
```

With the container split, set the same variable on the macOS `container-host` or standalone `broker` process. The host records its broker sessions and native operations. The launcher keeps the log path on the host and leaves the container's filesystem permissions intact.

## Investigate a run

Each process has a versioned JSONL file and a unique `run` ID. `sequence` orders records within that process. A REPL `execution` and `generation` identify the call that issued an `operation`. Host broker operations instead carry a broker session and request ID. Use timestamps to align a report from Pi with host-side records.

| Record | Context |
| --- | --- |
| `execution.start`, `execution.finish`, `session.invalidate` | Deadline, elapsed time, outcome, output size, and reset or cancellation reason |
| `operation.start`, `operation.finish` | Native method, selected non-content arguments, exact window identity and geometry when resolved, result codes, and verification flags |
| Native details in `operation.finish` | Selected input route, whether a dispatch was attempted, sampled before/after focus and window order, and cursor visibility when available |
| `broker.session.start`, `broker.session.end`, `broker.request.rejected` | Broker session correlation, revocation reason and rejected request IDs |

For a window raising or cursor issue, find the matching `operation.finish` and inspect `response.route`, `dispatchAttempted`, `order`, `focus` and `cursor`. `order.crossing` records an observed crossing even if the operation succeeded or the original stacking returned later. An attempted dispatch can have failed or partially taken effect. Re-observe before replaying any action. Timeouts and lost connections can leave a start or finish record without a native reply. Older helpers can omit native detail while request and outcome logging still works.

```sh
jq -c 'select(.event == "operation.finish" and .outcome == "error")' /path/to/run.jsonl
```

Files are created with mode `0600`. New directories use `0700`. Each process keeps up to two 4 MiB files, the current file and its previous rotation. Remove older runs as needed. Disk errors disable logging and report once to stderr. Logs stay on the local machine. They contain metadata such as bundle IDs, process IDs and window coordinates. JavaScript, tool titles, typed text, credentials, window titles, AX/OCR contents, screenshots, clipboard data, stacks and raw error messages are omitted. Inspect logs before sharing them.
