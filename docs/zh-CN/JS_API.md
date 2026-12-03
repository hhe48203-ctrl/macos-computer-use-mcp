# JavaScript API

[English version](../JS_API.md)

Agent 只看到两个 MCP 工具，旧的17个 cu_* 工具已从公开服务移除。原生 JSONL 方法是内部实现，不能当作公开 MCP 调用。

| 入口 | 参数 | 行为 |
|---|---|---|
| js | code:string, timeout_ms?:100..120000（默认30000）, title?:string | 在持久 Node REPL 求值，返回有序文本与图像块 |
| js_reset | {} | 停止 JS 与原生输入，清除词法变量/应用对象/光标 |

`cua`、`nodeRepl`、console 预先可用。支持真正的 var/let/const、顶层 await；重复声明同名 let/const 会报 SyntaxError，普通同步/异步错误后绑定保留。超时、取消、进程退出或内存/输出限制则重建会话。输出最多8MiB或256个块。Console/Worker stdout 不进入 MCP 协议 stdout。

重新加载或连接 MCP 客户端会创建新的 JavaScript 绑定。如果此前的 `app` 变量未定义，列出当前窗口并重新绑定目标窗口。

所有桌面操作都应 await。已经发起的原生请求会在返回前清理；结束后才触发的旧异步回调无法在下一次调用中发起操作。重置不能撤回已投递输入。代码在可信本机 Node 中运行，不提供安全沙箱，不能运行不可信网页提供的 JS。

## 选择和观察

```js
await cua.getState(); // apps/windows/status；自动显示
let app=await cua.getApp('com.apple.calculator');
// 或从真实列表精确绑定：
let other=await cua.getApp({pid:123,windowId:456});
await app.getAXState();
await app.getScreenshot();
await app.getAXStateAndScreenshot();
```

getApp(reference,{coordinateMode:"adaptive"|"original",maxDimension:1600}) 发送应用 API 文档和完整初始 AX 树。不启动缺失应用，也不自动选择多个窗口中的某一个。listApps/listWindows/status 可单独调用；支持 emit:false。rewriteDocumentation 重新显示本会话已发出的文档。launchApp(bundleId,{allowVisibleWindows:true}) 是明确允许可见启动窗口的扩展。requestPermissions 只触发正常 macOS 设置流程，须符合用户的权限设置请求。

窗口列表返回 Core Graphics 的 `layer`。可见的浮动对话框在其几何范围能唯一匹配同一进程的 Accessibility 对话框时会列出。附属 sheet 可匹配主窗口中嵌套的 AX sheet。通过列表中的 `{pid,windowId}` 绑定并查看该对话框自己的 AX 树。关闭后应刷新列表再操作。按应用名绑定时使用普通层级窗口。

给 `getApp` 传入 `{emit:false}` 可隐藏此绑定的初始树和动作后的自动 AX 输出。自动观察仍会刷新数字引用。用 `getAXState` 显式核对操作结果。`getAXState({emit:false,disableDiffing:true})` 返回完整树，可只打印相关行。隐藏的自动观察不会推进 AX 差分基线。重新连接时继承这一输出设置。

getAXState 返回文字，后续默认按树行索引输出差分；加 disableDiffing:true 返回完整树。索引对应最新观察，不是跨观察稳定身份。AX 可能截断，文本值当前最多4000字符；快照120秒过期、原生最多保留16份。不要因为部分树缺失就认定元素不存在。动作完成后自动观察失败会显示提示，但不会重试已经完成的动作。

`getAXState` 和 `getAXStateAndScreenshot` 支持单次观察指定 `maxNodes`（1–2000，默认 500）和 `maxDepth`（1–30，默认 16）。树很大时可传 `emit:false`，筛选返回文字后再显示相关行。

`getAXNodes({emit:false,maxNodes:500,maxDepth:16})` 返回 `{nodes,truncated,coordinates}`，支持完整或限量的纯 AX 观察。每个节点有 `index`、`parentIndex`（根节点为 `null`）、`depth` 及其可用的 AX 属性。可按 `role`、`title`、`label` 或 `value` 等字段筛选，用最新的 `index` 执行动作。此观察会刷新索引并应用绑定的纯 AX 坐标规则，下一次文字差分仍与上一次文字观察比较。传入 `emit:false` 可隐藏整个结果的自动输出。

如果脚本在每次动作后都显式读取和核验 AX 状态，可用 `getApp(reference,{emit:false,autoObserve:false})` 跳过动作后的自动快照。即使原生动作报错，原有 AX 索引也会失效。再次使用索引前请调用 `getAXNodes` 或 `getAXState`。坐标数组保留上次观察的映射，仍需与窗口当前尺寸匹配。初始绑定和显式重连仍会获取快照，重连会继承 `autoObserve`。

getScreenshot 返回 PNG Buffer，getAXStateAndScreenshot 返回 {state,coordinates,screenshot?}。默认以 MCP image 块显示；emit:false 只返回。可用 nodeRepl.write(value) 输出文本，nodeRepl.emitImage(PNG或JPEG字节) 输出图像。以 undefined 结束调用可避免重复检查返回值。

普通窗口截图只截取绑定窗口。单独的子窗口可能扩大合成图像，导致坐标比例失效。若独立弹窗出现在 `listWindows` 中，可用它自己的 PID 和窗口 ID 绑定。显式悬停截图可以包含绑定范围内的同进程临时窗口。

## 坐标和操作

AX 节点 frame 和 OCR 矩形始终为窗口内逻辑点、左上原点。每次 AX 全量/差分均带 `Coordinates` JSON：`unit`、`scaleX/Y`（每逻辑点的像素数）、`range`（上界不含）、`origin` 和 `axFrameUnit`。`getCoordinateInfo({emit:false})` 返回当前映射；尺寸变化后会拒绝旧映射。不要自己叠加屏幕位置或二次缩放。

默认 `coordinateMode:"adaptive"` 保留 v1.0 行为：截图后数组按截图像素解释；AX-only（含动作后的自动观察）恢复逻辑点。移植原版脚本时显式使用：

```js
let app=await cua.getApp({pid:123,windowId:456},{coordinateMode:'original'});
await app.getAXState(); // 数组仍为截图像素，不会切回逻辑点
let coordinates=await app.getCoordinateInfo({emit:false});
```

original 模式第一次 AX-only 会静默截取窗口以测量实际缩放，不输出隐藏图像；后续 AX 保留最近截图映射。缩放上限默认1600，可在 getApp 或截图时指定320..4096。窗口调整尺寸后重新观察会重新测量；测不到比例则报 `COORDINATES_UNAVAILABLE`，不会猜测或回退到逻辑点。original 模式因此要求正常屏幕录制授权；这是坐标兼容模式，不表示其他所有原版行为完全相同。

应用对象默认严格绑定 PID/窗口，重启后不会自动跟随：

```js
let preview=await app.reconnect(); // 只列同 bundle ID、同安装路径的候选及窗口信息
// 观察列表并明确选中窗口；以下 PID/ID 仅为示例
let replacement=await app.reconnect({pid:789,windowId:1011});
```

确认调用返回**新对象和完整初始 AX 观察**，继承坐标模式和截图尺寸设置，旧引用/差分/映射不继承。旧对象仍失效。候选可含隐藏的辅助窗口，必须核对窗口标题、尺寸与可见性；不得默认选择第一项。身份缺失或候选不匹配会拒绝，API 不隐式启动应用。

| 方法 | 说明 |
|---|---|
| click(index或[x,y],options?) | mouseButton、clickCount、strategy:auto/ax/event/appkit、key、durationMs；普通点击默认 AXPress 优先 |
| typeText(text,{strategy?,target?,replaceAll?,visualCheck?}) | 支持验证后的 AX 插入或进程定向 Unicode，可选择视觉回读 |
| pressKey('CMD+A',{strategy?,durationMs?}) | auto 可用 AX 选择；event 强制真实键包 |
| drag(from,to,{duration?}) | duration0.1..2秒，默认0.4；后台真实事件 |
| scroll(index或point,direction,pages?,{distanceMode?}) | up/down/left/right，pages默认1、范围>0..10；calibrated默认，legacy可选 |
| selectText(index,text,{prefix?,suffix?,selectionType?}) | text/cursor_before/cursor_after，UTF-16选择范围 |
| setValue(index,text) | AXValue 语义设置，可读时回读字符串 |
| performSecondaryAction(index,action) | focus/press/showMenu/increment/decrement/confirm/scrollToVisible |
| paste(text,{format:'text'}) | 纯文本 AX 插入，不用剪贴板 |
| ocr({emit?,maxDimension?}) | 本机 Vision OCR，矩形为窗口内逻辑点 |
| move([x,y]) | 只移动独立覆盖光标，不产生鼠标输入 |
| hover([x,y],{durationMs?,screenshot?}) | 显式前台悬停，移动系统鼠标 |

控件支持 `AXScrollToVisible` 时，可调用 `performSecondaryAction(index,'scrollToVisible')` 请求应用将它滚动到可见区域。后续操作前请重新观察窗口，确认控件可见并获取最新索引。

后台 AX 字段取得焦点后，可用 `typeText(newText,{target:index,replaceAll:oldText})` 传入最新索引及观察到的完整原值。驱动会先核对当前值，再替换并回读文字。原值已变化时返回 `STALE_TEXT_VALUE`。后续提交或保存仍需重新观察应用来确认结果。

观察 macOS 上已安装的 Google Chrome 网页应用时，helper 读取目标应用进程的公开 AX 角色以请求网页辅助功能树。若首次扫描只有窗口控件，先刷新完整树，再寻找可编辑字段。 [Chromium 应用进程实现](https://github.com/chromium/chromium/blob/main/chrome/app_shim/app_shim_application.mm)

如果编辑器可见、已显示一行非空文字且 AX 未提供该控件，先聚焦编辑器，再调用 `typeText(text,{strategy:'event',visualCheck:{before,region}})`。`before` 取自 `app.ocr()` 回读的完整原行。`region` 为窗口内逻辑点矩形 `{x,y,width,height}`，需容纳完整的原行和新行。驱动确认原行唯一，并通过 OCR 确认该区域显示所请求的新行。两个字符串均须为 1–160 个 UTF-16 单元的单行文字。返回的 `visualVerified` 表示该区域的显示文字已核对。提交前检查目标编辑器，保存后再确认文件结果。遇到 `STALE_VISUAL_TEXT` 或 `TEXT_VERIFICATION_FAILED` 时先刷新观察。

普通后台元素点击在目标是可观察的表格行或行文本、没有 `AXPress` 时，可用表格可写的 `AXSelectedRows`。`selectionOutcome:"dialogOpened"` 表示出现了附属弹窗，应读取新的 AX 树后再操作弹窗按钮。

已观察到的标签没有按下动作时，普通后台点击可使用父级 `AXTabGroup` 可写的 `AXSelectedChildren`。驱动要求当前只有一个选中项，并回读新选中的标签。请重新观察以确认展示内容。

当静态文字是按钮或复选框的直接子元素时，普通后台点击可以使用父控件的 `AXPress`。父控件必须包含点击位置，光标到达后还会再次核对。`strategy:'event'` 可显式请求指针投递。

`pressKey(key,{strategy:'appkit'})` 为一次无按住时长的后台按键显式请求实验性应用内焦点准备。在服务启动时，用逗号分隔的 `CU_EXPERIMENTAL_APPKIT_KEY_BUNDLE_IDS` 逐个启用目标应用。目标必须不在前台，且与应用的 AX 焦点窗口一致。实验性输入路由查询目前要求 Apple silicon 上的 macOS 26.6.2。准备过程会向目标发送激活点点击，可能激活应用内文本输入上下文。真人并用验证前应在专用桌面使用。

`click([x,y],{strategy:'appkit'})` 用同一实验准备流程，在刚观测到的坐标执行一次后台左键点击。使用 `CU_EXPERIMENTAL_APPKIT_CLICK_BUNDLE_IDS` 单独启用目标应用。该策略要求传入坐标，拒绝元素索引、修饰键、多次点击和按住时长。点击后重新观测目标。

对非前台窗口，若 `drag` 的起点命中具有可写 `AXSelectedRows` 的原生表格普通行，或命中该行旁一个逻辑点宽的滚动区边框，调用会在发送鼠标事件前返回 `BACKGROUND_NATIVE_ROW_DRAG_UNSUPPORTED`。AppKit 拖放跟踪可能在拖影出现前夺取键盘焦点，从边框开始拖动也可能让窗口升层。若应用提供移动行的控件，可通过该控件操作。

拖动过程中，驱动在每个移动事件前检查焦点和目标位置、尺寸。焦点或目标几何异常会停止移动，并尝试向原目标释放鼠标按钮。拖动完成后可在结果里看到检测到的升层。

修饰键点击示例：`await app.click([200,400],{key:'super+shift',durationMs:250})`。key 仅接受 cmd/command/meta/super、shift、ctrl/control、alt/option，以 `+` 连接；支持坐标和最新元素索引。修饰键或时长选项强制后台事件，`strategy:'ax'` 会拒绝，auto 会选择 event。真实 Command 标志保留给目标，路由临时添加的 Command 仅在未请求时移除。

click/pressKey 的 `durationMs` 为0..5000毫秒，控制每个 down/up 对之间的间隔；显式 key duration（含0）禁用 CMD+A 的 AX 替代。不模拟系统自动重复，也不生成全局修饰键 down/up。取消、重置、目标移动会尝试仅向原目标释放已按住的键或按钮；应用退出或强制硬终止无法保证收件。实验 AppKit 路径的局部通知会覆盖所请求的按住区间，长按没有新增真人 IME 并用验收。

`pressKey` 的方向键可写作 `Up`、`Down`、`Left`、`Right`，也可写作 `ArrowUp`、`ArrowDown`、`ArrowLeft`、`ArrowRight`，支持 `Shift+ArrowLeft` 等组合键。

垂直默认距离已校准为 `round(windowHeight*pages)`；两种自建应用、两档尺寸和连续滚动的实测一致。水平保留 `round(windowWidth*0.8*pages)`：原版本轮水平输入未产生位移，不能声称水平兼容。第四个参数 `{distanceMode:'legacy'}` 保留 v1.0 两轴的0.8算法。返回 `scrollDistance` 给出发送的逻辑点增量；实际位移仍由应用决定。完整数据见 [兼容改进验收](COMPATIBILITY_V1_1.md)。

字符串 `AXValue` 可读时，`setValue` 用 `valueVerified` 报告回读是否与请求完全一致。请求修改后仍读到原值会报 `AX_VALUE_UNCHANGED`。应用格式化了结果或回读不可用时，应重新观察。后台打开值只读、没有子节点且只暴露原生菜单动作的关闭下拉框时，会报 `BACKGROUND_POPUP_UNSUPPORTED`。从这类下拉框开始拖动，或聚焦后发送上下方向键，都会触发同一预检，带修饰键的方向键也适用。真实事件需要应用支持。`event` 文本默认使用已聚焦的可读非安全文本及选择范围，也可用 `visualCheck` 显式选择视觉回读。

在实测的 Chrome 地址栏中，`typeText` 会改变显示值，但地址未进入可提交状态。导航时先聚焦当前地址栏，调用 `setValue(index,address)`，再按 Enter，并通过新的观察核对已加载的页面。

部分 Chromium 网页下拉框显示为 `AXPopUpButton`，会打开原生菜单。先调用 `performSecondaryAction(index,'focus')`，核对控件显示 `focused:true`，再用 `pressKey(key,{strategy:'event'})` 发送能唯一匹配所需选项前缀的可打印按键。提交表单前核对已选值。这条路径取决于应用是否支持按键匹配选项。

## 光标和截图

`app.hover([x,y],{durationMs:1500,screenshot:true})` 要求服务以 `CU_ENABLE_FOREGROUND=1` 启动。它会聚焦绑定窗口并移动系统鼠标。停留时间默认 1000 毫秒，范围 0–5000 毫秒。可选截图裁剪到单块显示器内的绑定窗口，包含同进程与其重叠的临时窗口，并提供该图的坐标比例。悬停后若截图失败，结果会返回 `screenshotError`。

光标是独立 NSPanel，跨目标位置以约60Hz缓入缓出，真实输入等待到位。拖动显示实际包进度。不可成为 key/main、穿透点击、不移动系统鼠标。文字/语义操作指向元素中心，不是测量的插入点。

两种样式由 `CU_AGENT_CURSOR_STYLE` 选择，锚点、运动与生命周期行为完全一致，仅绘制不同：

| 样式 | 外观 | 用途 |
| --- | --- | --- |
| `arrow`（默认） | 标准 macOS 指针：黑色填充、白色描边，尖端位于操作点，按下时有一小块高亮 | 录制里观众跟随的光标 |
| `ring` | 琥珀色圆环、十字刻度与中心白点，无发光 | 形状和颜色都不像指针，便于与其他应用的光标区分 |

未知取值回落到默认的 `arrow`；`cursorState` 的 `style` 与 `styleDescription` 报告实际生效的样式。

`CU_AGENT_CURSOR_VISIBILITY=target`（默认）在目标点被遮挡时隐藏光标，并将完整图形和光晕裁剪到目标窗口的露出区域；隐藏时连续移动与后台输入继续。`always` 保留旧版置顶进度光标。未知取值回落到 `target`。设置在 helper 启动时读取，修改环境后需重连 MCP 客户端。`cursorState` 增加 `visibilityMode`、`visibilityReason`、全局逻辑点的 `clipRects`、`occluderCount`、`occlusionGeometry`，这些是绘制诊断，不能证明输入成功。详见[可见性规则与验证范围](CURSOR_OCCLUSION.md)。

操作间窗口移动会跟随；尺寸变化会隐藏并拒绝旧映射；移动或拖动途中窗口变化则停止输入。光标还会在30秒空闲、目标隐藏/关闭、重置、取消、断开时清理。CU_AGENT_CURSOR=0 可关闭。

cursorState 返回可见性、相对/全局逻辑点、面板状态和最近256个本项目绘制记录，不能据此断言输入成功。hideCursor 显式隐藏。

```js
await cua.getScreenshot({
  displayId:1,
  region:{x:300,y:250,width:100,height:100},
  maxDimension:4096,
  includeAgentCursor:true
});
```

显示器 region 使用该显示器内逻辑点。普通窗口/显示器截图排除覆盖光标；includeAgentCursor:true 允许屏幕视觉验证。应用 allowlist 模式禁用显示器截图，仍能截取允许窗口。锁屏、其他 Space 或隐藏桌面不在支持保证内。

## 独立性与实测边界

标准 MCP stdio → 工作线程 REPL/cua → 串行 JSONL Swift helper；无需原版运行时/服务。macOS14.4+ 构建目标，本机实测26.6.2 arm64、Node24.15.0。真实鼠标路由使用未公开系统入口，CU_EXPERIMENTAL_APPKIT_FOCUS=1 使用本机已验证的局部 AppKit 通知，默认关闭。应用可能自行激活或重排；失败后停止并重新观察，不自动恢复焦点掩盖问题。

原生底层分析与新证据见 REPL_CURSOR_RESEARCH.md、FOCUS_FIDELITY.md。多屏只有坐标公式测试，其他系统/应用兼容性不能由单台机器的验收推断。

当前原版macOS与独立版并非完全相同：2026-10-22实测原版返回JPEG，AX-only观察后仍使用Retina截图像素；独立版返回PNG，并提供上述显式坐标兼容、重连与定时输入选项。水平滚动、输入路径及浏览器能力仍有差异，详见 [原版对照基线](ORIGINAL_BASELINE.md)。这些首次明确测量的差异不代表本次更新才引入。

## 真人并用配置（v1.2）

真实事件策略与局部AppKit激活是两回事。pi setup默认设置 `CU_EXPERIMENTAL_APPKIT_FOCUS=0`，`--background-events` 不再开启它；只有 `--experimental-appkit-focus` 才明确开启。`cua.status().background.appKitFocusPolicy` 报告所选策略。

后台操作成功时，若目标应用的已有普通窗口越过了另一应用的窗口，结果会返回 `windowOrderChange: "existing-window"`。若新出现的普通窗口越过原本盖住操作目标的窗口，则返回 `"new-window"`。只有观测到升层才有此字段。继续操作前，用最新观察确认是否打开了对话框，或窗口位置、尺寸是否改变。

后台预检识别到关闭的原生 AppKit 下拉框时，会拒绝打开菜单或按首字母选值，返回 `BACKGROUND_POPUP_UNSUPPORTED`。支持首字母选值的 Chromium 网页控件取得应用内 AX 焦点后仍可接收可打印按键。对已观察到的 GnuCash 英文 Reconcile 工具栏按钮及工具栏溢出入口，后台点击会在投递前返回 `BACKGROUND_GNUCASH_DIALOG_UNSUPPORTED`。检查使用精确窗口的 OCR，覆盖已测量的图标加文字工具栏布局。其他布局和对话框命令仍需独立验证。

`BACKGROUND_APP_ACTIVATED` 表示目标应用在后台操作期间来到前台。收到激活或焦点错误后，先暂停输入并重新观察，因为应用可能已收到输入。旧版 helper 也可能在投递后返回 `BACKGROUND_WINDOW_REORDERED` 错误。

Google Chrome 和 Discord 与其他应用使用相同的后台指针规则。自动点击优先使用 AX 动作，输入策略允许时可回退到指针事件。显式指针点击和拖动也遵守同一策略。控件公开 `AXScrollToVisible` 时，可用 `performSecondaryAction(index,'scrollToVisible')` 将它滚动到可见区域。

Discord 初次完整观察仅返回原生窗口框架时，helper 会通过 Electron 文档公开的 `AXManualAccessibility` 属性请求渲染器辅助功能树，并核验同一个窗口后刷新观察。该请求使用现有的 macOS 辅助功能授权。如果渲染器仍在加载控件，选频道前请再观察一次。 [Electron 辅助功能文档](https://www.electronjs.org/docs/latest/tutorial/accessibility#within-third-party-software)

启动服务时设置 `CU_PUBLIC_API_ONLY=1`，将驱动限制在有文档的 macOS API。后台点击需要 AX 语义路径。后台指针事件和实验性 AppKit 准备返回 `BACKGROUND_PUBLIC_API_UNSUPPORTED`。显式后台 `showMenu` 会在投递前拒绝，因为原生菜单可能干扰前台会话。进程定向按键要求目标窗口与应用内 AX 焦点一致。驱动采样前台应用和系统 AX 焦点，此模式无法查询实际键盘接收进程，因此 `keyboardFocusResolved` 为 `false`。

未内部激活的AppKit应用可能忽略原生CMD+A/菜单快捷键和文本拖选。优先用 `pressKey('CMD+A')`、`selectText(...)`、`click(index)` 的语义等价操作，不在失败后自动激活重试。可选激活路径会在系统焦点仍属别处时激活后台文本输入上下文。[输入隔离调查](INPUT_ISOLATION.md)记录了因果追踪、原版AX Raise及边界；新增的单人并用对照已获接受，不外推到实验长按。
