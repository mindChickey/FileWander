# 代码架构

[English](architecture.md) · [用法](../README.zh.md) · [设计要点](design.zh.md)

FileWander 是一个 VS Code 扩展。一个 webview 显示当前目录。扩展宿主拥有目录、选中项和编辑器标签。webview 拥有键盘、绘制和过滤框。

```mermaid
flowchart LR
  webview["src/page"]
  provider["RangerProvider"]
  listing["listing.ts"]
  preview["DirectoryListingProvider"]
  fuzzy["fuzzy.ts"]
  editor["编辑器标签"]
  webview -->|"postMessage"| provider
  provider -->|"state, cursor, filter"| webview
  provider --> listing
  provider --> fuzzy
  provider --> preview
  provider --> editor
  preview --> editor
```

## 文件

| 文件 | 职责 |
| --- | --- |
| `src/extension.ts` | 注册 webview 视图和 `filewander:` 文档提供器。在 webview 出现之前先读一次目录。 |
| `src/rangerProvider.ts` | 当前目录、选中项、导航、跟随和过滤。持有 `loadToken`。新建和转到路径在对话框返回之后，由这里加载并预览。 |
| `src/editorPreview.ts` | 编辑器预览队列、`previewToken`，以及固定标签和临时预览标签的选择。 |
| `src/directoryWatch.ts` | 侧边栏当前目录的文件系统监视。直接子项的 `*` / `.*` 监视器也从这里创建，供目录预览复用。 |
| `src/actions.ts` | 新建和转到路径的对话框与创建，以及在当前目录打开终端。 |
| `src/page/` | 页面。`html.ts` 拼出 HTML：读入 `style.css` 和打包后的脚本，并内联 `markup.ts` 的正文。浏览器脚本单独做类型检查后打包成 `out/page.js`。 |
| `src/protocol.ts` | 宿主和页面共用的按键表类型和消息。 |
| `src/listing.ts` | 纯函数：条目种类、排序、标签、列表比较、父路径，以及跟随该选中哪一行。不引用 VS Code。 |
| `src/directoryPreview.ts` | 目录列表的文本文档，以及刷新这些文档的监视器。 |
| `src/paths.ts` | 路径比较、主目录展开、工作区定位，以及直接子项判断。 |
| `src/fuzzy.ts` | 快速打开的打分器，从 VS Code 的 `filters.ts` 移植。 |
| `src/keys.ts` | 把 `filewander.keys.*` 读成一张表。动作名单在 `protocol.ts`。 |
| `src/messages.ts` | 全部面向用户的英文字符串。 |

只有 `RangerProvider` 保存当前打开的目录。`listing.ts` 不引用 VS Code。

## 启动

`activate` 创建两个提供器并调用 `prefetch`。预取读取活动文件所在目录；没有活动文件时读第一个工作区文件夹，再没有则读主目录。同时记住该文件是不是隐藏文件。

视图贡献为 `filewander.ranger`，并设置 `retainContextWhenHidden`。`resolveWebviewView` 立刻写入 HTML，里面已经带上路径文字，然后等待 `ready`。webview 在脚本末尾发送 `ready`。宿主接着发送按键表和提前到达的状态，并要求视图取得焦点。50ms 后再请求一次，因为第一次请求可能落在 webview 还拿不住焦点的时候。

视图变为可见时，走和第一次打开相同的定位：加载活动文件所在目录并选中该文件，不安排预览。跟随按钮也走这一步，但没有回退目录。没有活动编辑器时，目录保持不动。第一次打开则会回退到工作区文件夹或主目录。

## 状态

`RangerProvider` 保存当前目录，以及：

- `cwd`、`entries`、`index`、`showHidden`、`error`
- `memory`，从目录映射到上次选中的子项名字
- `query`、`querySeq`、`queryMiss`、`matches`
- `loadToken`

预览队列和 `previewToken` 在 `EditorPreview`。侧边栏当前目录的文件系统监视在 `ListingWatcher`。

`load` 是列表的唯一写入者。调用方传入目录、可选的要选中的名字，以及选项：

| 选项 | 效果 |
| --- | --- |
| `revealHidden` | 名字以 `.` 开头时，这次加载之后继续显示隐藏项。 |
| `preview` | 加载成功后安排编辑器预览。 |
| `selectOnlyIfPresent` | 名字不在列表里时，整次加载作废。跟随在查找隐藏名字时使用。 |
| `quiet` | 监视器刷新。列表没变就立刻返回。选中项还在时，不取消当前预览。 |

每次加载都递增 `loadToken`。读完时令牌已经过期的结果会被丢掉。加载过程中到来的监视器事件把 `fsDirty` 置上，最外层加载结束后再刷新。两个监视器 `*` 和 `.*` 监听直接子项的创建和删除。文件内容变化被忽略。事件以 120ms 合并。

向上时，把子目录名记到父目录上，然后加载父目录并选中该子项。进入目录时，记下当前名字，再恢复 `memory` 里目标目录上次的选择。默认选中那个名字；没有的话，选中第一个不是 `..` 的条目。

## 消息

webview 不读文件系统。它绘制宿主状态，并上报输入。

宿主到 webview：

| 类型 | 时机 |
| --- | --- |
| `state` | 新列表：路径、条目、下标、隐藏开关、查询、匹配、错误。 |
| `cursor` | 只有下标变了，列表没变。 |
| `filter` | 某个查询序号对应的排序结果。 |
| `keys` | 按键表。就绪时发送，`filewander.keys` 变化时再发送。 |
| `claimFocus` | 焦点回到列表。若刚从过滤进入目录，则回到过滤框。 |
| `focusQuery` | 从匹配进入目录后，清空输入框并聚焦。 |
| `previewHold` | 预览正在打开。webview 不能因为失焦而清空过滤。 |

webview 到宿主：

| 类型 | 时机 |
| --- | --- |
| `ready` | 脚本已启动。 |
| `move`、`home`、`end` | 列表移动。`move` 带增量，翻页也用它。 |
| `select` | 单击，或过滤框里的 `↑` `↓`。更新下标并安排预览。 |
| `activate` | 打开。可带下标；过滤框的 `Enter` 带 `fromQuery`。 |
| `parent`、`toggleHidden`、`create`、`terminal`、`follow`、`goto` | 对应动作。 |
| `query` | 过滤文字和序号。空字符串表示清空过滤。 |
| `focus`、`blur` | 跟踪侧边栏焦点。真正失焦时关掉这次浏览打开的预览。 |

过滤结果只在 `seq` 等于最新输入时应用。回复到达前提下的 `Enter` 会先记下，回复到达后再提交。过滤框里的文字比宿主更新时，收到 `state` 会再发一次查询，刷新不能把文字打回去。

## 屏幕上的列表

`layoutList` 只绘制可见行，再加上八行预绘。行高取隐藏探针的高度，探针是 `--vscode-editor-font-size` 的 `1.5` 倍。占位元素撑起滚动高度。探针或列表尺寸变化时，`ResizeObserver` 重绘。数据变化时把选中项滚进可见区域。用户自己滚动时只重绘。可见窗口的范围、行高，以及每行的下标、名字、种类和命中位置都没变时，只更新选中样式。

标签由 `listing.ts` 的 `entryLabel` 和 `entrySuffix` 生成。`..` 这一行仍然是 `..`。种类是 `Kind`：`parent`、`dir`、`file`、`symlinkDir`、`symlinkFile`。

## 编辑器预览

`schedulePreview` 等待 80ms，再排进一条 Promise 链，保证打开顺序。更新的移动会递增 `previewToken`，更旧的打开被丢掉。

`showPreview` 选择标签：

1. 这个 URI 已有固定标签时，用 `showTextDocument` 且 `preview: false` 显示它。固定指它不是预览标签，或者它被钉住。
2. `workbench.editor.enablePreview` 打开时，`showTextDocument` 以 `preview: true` 在已有预览标签的那一组里打开该 URI。
3. 该设置关闭时，VS Code 会忽略公开的预览标志。宿主调用内部命令 `_workbench.open`，参数为 `transient: true`、`pinned: false`、`preserveFocus: true`，并放在同一组。

列号不一样。`TabGroup.viewColumn` 从 1 起。`_workbench.open` 从 0 起，所以只有这条命令会把列号减一。

每次预览都把 `suppressFollowUri` 设成即将出现的 URI。下一次活动编辑器事件若是这个 URI，就被吃掉，侧边栏选中项不动。打开失败会清掉这个抑制。

真正打开文件时使用 `preview: false`，然后聚焦编辑器组，并取消尚未执行的预览。`open` 在此之前放弃浏览预览的所有权，所以这一步打开的文件不会被失焦关掉。`..` 走父目录动作。目录则以 `preview: true` 加载子目录。

成功打开、且不是已有固定标签时，记下资源键和该组的 `viewColumn`。只是把另一个文件的固定标签显示出来时，不记那份固定标签；先前记下的浏览预览仍留到失焦再关。侧边栏失焦后等 400ms。焦点在这段时间内回来，或 `previewHold` 还在，就不关。时间到了，用 `tabGroups.close` 关掉记下的标签，并保留焦点。有未保存修改的不关。被关掉的标签如果正是活动编辑器，下一次活动编辑器变化不带动选中项。焦点回到侧边栏时，按当前选中项再安排预览。

目录预览 URI 使用 `filewander` 方案。路径是目录路径。查询参数保存原来的方案，以及是否包含隐藏名字，因此两种列表是不同文档。`DirectoryListingProvider.provideTextDocumentContent` 用 `formatListing` 格式化名字，其中不含 `..`。空目录的文字是 `Empty directory`。读不了的目录是 `Cannot read this directory`。

这个提供器用和侧边栏相同的方式监视直接子项，单独以 120ms 合并。只有文字变了才触发 `onDidChange`。该 URI 的最后一个文档关闭后丢掉监视器。显示目录预览之前，宿主调用 `invalidate`，所以再次进入同一目录会重新读取。

## 跟随

`onDidChangeActiveTextEditor` 忽略被抑制的 URI、无标题文档，以及 `file`、`vscode-remote`、`vscode-vfs` 以外的文档。`followEntryName` 比较文件路径和当前目录：

- 文件就在这个目录里：选中对应的那一行
- 路径更深：选中第一段
- 路径在这个目录之外，或在另一个 authority 上：选中 `..`

文件系统根目录没有 `..`，这种情况直接返回。该行已经选中则什么也不做。隐藏名字会以 `revealHidden` 和 `selectOnlyIfPresent` 重新加载。其他匹配调用 `setIndex`，并且不预览。

## 过滤

`fuzzyMatch` 给原始条目名打分，不给显示标签打分。`fuzzy.ts` 里的表是进程级的，覆盖 128 个码元。`toLowerCase()` 之后长度变了的模式不会匹配。默认选项拒绝过弱的第一次命中，并给完全匹配加分。宿主按分数排序，分数相同则保持列表顺序，返回下标和命中位置。页面把这些位置画成粗体。

每次 `load` 之后宿主重新排序。当前下标不在匹配里时，改为最好的一项。

## 按键

`readKeyMap` 读取十四个字符串数组。页面把它们抄进 `keys`。`keydown` 时把绑定拆成步骤。命名键保持一步：方向键、`Enter`、`Home`、`End`、`PageUp`、`PageDown`、`Escape`、`Tab`、`Backspace`、`Delete`、`Insert`，以及 `F1` 到 `F12`。其他多字符绑定按码位拆开，`gg` 就是这样工作的。

`handleKey` 优先尚未完成的更长绑定，否则执行完全匹配。200ms 后，挂起的序列要么执行，要么丢掉。过滤框不用这张表。它自己处理 `Esc`、`Enter`、`↑`、`↓`，其他键都用来编辑文字。

## 新建、终端、转到路径

新建解析去掉空白后的名字。`/` 和 `\` 都是分隔符，结尾的 `/` 表示目录。绝对路径、空段，以及任何一段是 `.` 或 `..` 的路径会被拒绝。`~` 不展开。目标已存在时提示 `already exists`。缺失的中间目录会补齐。成功后加载最后一段的父目录并选中该名字。新文件随后按编辑方式打开。新目录被选中并预览，焦点回到列表。取消输入框也会把焦点还给列表。

终端用 `createTerminal`，位置是 `TerminalLocation.Editor`，`cwd` 是当前目录。终端变为活动后，焦点移过去。

转到路径展开 `~` 和 `~/`，要求绝对路径，然后 `stat`。目录被加载并预览。文件则加载其所在目录，选中该文件并预览。焦点回到列表。当前工作区不是 `file` 方案时，路径按当前 URI 的方案和 authority 解析。

## 类型检查不到的地方

页面脚本在 `src/page/`。它用自己的 tsconfig 做类型检查，再打包成 `out/page.js`，由 `getWebviewHtml` 内联。消息和按键表类型在 `protocol.ts`，宿主和页面共用。行标签用 `listing.ts` 的 `entryLabel` 和 `entrySuffix`。

`_workbench.open` 是内部命令。只在预览编辑器被关闭时使用，因为公开的 `preview: true` 不能覆盖那个设置。
