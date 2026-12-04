# Cua Basic and shared driver compatibility

[中文版本](zh-CN/BENCH_COMPAT.md)

`npm run bench:compat` lists 188 cases without opening a window. The imported source is pinned to [trycua/cua commit `3ba6c9d`](https://github.com/trycua/cua/tree/3ba6c9dff63e38084324306f23fd27513381f1be). The upstream Basic task modules, HTML and shared driver fixture are in [tests/fixtures/cua-compat](../tests/fixtures/cua-compat). The two suites produce independent results.

| Suite | Coverage | Evaluator |
| --- | --- | --- |
| Basic | All 68 variants of the 13 upstream tasks in a macOS WKWebView. The upstream scripted solutions drive the fixtures through our MCP. | Upstream Python evaluators, using the original fixture state. |
| Shared driver E2E | 40 action, addressing and delivery combinations each for Electron, Tauri and WKWebView. | Original web fixture journal, plus independent focus, occlusion, pointer and input checks for the background rows. |

This E2E port covers the [120 shared macOS combinations](https://github.com/trycua/cua/blob/3ba6c9dff63e38084324306f23fd27513381f1be/libs/cua-driver/docs/test-matrix.md#harness-e2e-shared-web-applications). The upstream optional perception, typed Rust SDK and platform-specific suites have their own runners. Our test adapter uses the real local MCP server and helper. It explicitly selects the native foreground route for its owned test windows since the public `app` input methods default to background. AX rows select the relevant AX element. PX rows use a fresh screenshot coordinate mapping. The Basic evaluator can read the fixture DOM as its upstream oracle does. Input travels through MCP. Linux pywebview and macOS WKWebView differ, particularly for native pickers. Treat Basic results as this project's macOS compatibility results.

## Prepare and run

Use Node 22.13+ or 24+, Python 3, a Mac with Xcode Command Line Tools and a built native helper. The Tauri fixture uses Rust 1.92 from the pinned toolchain via rustup. Set `CU_COMPAT_CARGO` to a Cargo executable if it is outside PATH. Electron and the Basic page assets have their own npm lockfile. Preparation does not open any desktop windows.

```sh
npm ci --ignore-scripts
npm run build
npm run bench:compat -- --prepare
npm run bench:compat -- --suite e2e --host wkwebview --match 'left-click|drag'
```

Reserve an unlocked desktop and check the usual Accessibility and Screen Recording grants with `npm run doctor`. A foreground row can move the system pointer. A background row requires the owned witness to fully cover the target. Keep other input idle during the trial. The runner shares the existing GUI fixture lease.

```sh
npm run bench:compat -- --run --suite basic --match '^(click-button|drag-drop)-1$'
npm run bench:compat -- --run --suite e2e --match '^electron-left-click-'
npm run bench:compat -- --run
```

`--host`, `--delivery`, `--match` and `--limit` filter the plan before preparation or execution. The complete run is serial and needs no model or account. `artifacts/bench-compat-*/summary.json` records pass, fail, interference and infrastructure results. Per-case evidence includes fixture state and MCP results. An observed interference remains visible even if the fixture passed. A failed or interrupted run exits nonzero. These witness checks do not reproduce Bench v2's eight-criterion scoring or a human typing trial.

To pause after the current case, create a `STOP` file in the run directory or press Ctrl+C. Remove the `STOP` file before resuming. Use `--run --resume artifacts/bench-compat-…/summary.json` with the original filters to retain recorded rows and retry an interrupted row in a separate evidence directory. Resume checks the plan, macOS build, fixture and driver sources.

For attribution and source mapping see [the fixture notice](../tests/fixtures/cua-compat/NOTICE.md).
