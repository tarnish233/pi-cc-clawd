# pi-cc-clawd

Pi footer 右侧的 Clawd：跟着 Agent 状态做小动作，内置 **122 组官方、社区和原创像素动画**。默认 **8 列 × 2 行**，不增加 footer 行数。

## 兼容性（重要）

**必须使用支持 Kitty 图像协议的终端**，例如 Rex、Kitty、Ghostty。

- 本扩展通过 Kitty 的 Unicode 占位符（`U=1`）把图片放进 footer 单元格；iTerm2 的 OSC 1337 等协议没有等价的单元格网格，因此无法替代。
- 不支持 Kitty 协议的终端不能在现有 footer 行内显示图像；在独立模式下则使用编辑器下方的 4 行文本半方块。
- 图片能力由 Pi 自动探测，不会向不支持的终端发送图片序列，也不会残留占位符字符。

## 外观

- 固定的 **24×16 官方轮廓**，按真实字符单元像素等比缩放，不重画头身比例。
- footer 右侧 8 列 × 2 行，透明 PNG；Unicode 占位符让两行 footer 文字都能正常选择、复制。
- 两个以上独立工具并行时，同一块 8×2 区域拆成 **两只 4×2 小 Clawd**（各自独立的 Kitty 图片和 id），工具回落到一个后恢复整只。Codemode 父调用和它的子调用不算两个独立工具。
- 图标右侧固定留 **1 列空白**：部分终端会丢失行尾单元格的组合字符，贴边时右钳会被裁掉。
- 高画布平时可以借用提示词编辑框右侧的空白，与 footer 组成 **8×4 舞台**，不增加行数。主编辑框实际输入、删除或粘贴时，只显示本来就适合 **8×2** 底栏的动作，不缩小高画布。已在底栏内的动作照常播；高画布暂用同类紧凑动作，无对应时用环顾。提交或停手约 1.2 秒后恢复正常展示，原有的右侧空间检查仍然生效。
- 没有捕获到兼容的两行 footer 时：Kitty 终端把 **8×2 图标居中叠在原生 footer 的两行上**（非捕获 overlay），不额外占行；终端宽度小于 110 列时隐藏。非 Kitty 终端在 `belowEditor` 使用 4 行文本半方块。

## 动画与行为

**25 组 Clawd Quest 官方素材**保持不变；另外有 **90 组社区动画**（Clawd 400 的 88 组、Tespera 的看书与举牌）和 **7 组原创小动作**。**全部 122 组**都能手动播放，也都会参加空闲轮播。工作期间按实际状态选动作；下表中的编号、原名来自 Clawd 400。

| 触发 | 动作 |
| --- | --- |
| 正在生成、思考、回答 | 普通生成：`Desktop`／`LaptopFront`（#173）；推理流：`DevThinking`（#190）／`Thinking`；文字流：`Talking`／`ChatWindow`（#218）。每项各 50% |
| 读文件、查找、编辑 | 阅读（含 Markdown）在 `Reading`／`ReadStack`（#024）／`ReadingGlasses` 三组两行 footer 画面中选，久读也会轮到 `DocsScroll`（#192）；本地查找：`LookingAround`／`BugHunt`／`Detective`；编辑：`Refactor`（#183）／`Laptop` |
| 提问与等待用户 | 提问时用 `Sign`，Pi 确实进入阻塞式提问、且没有立即结束时才切换到 `Hourglass`（#189 `dev_hourglass`）；界面关闭后恢复当前状态 |
| 待办 | `todo` → `TodoChecklist`（#200）；`pi-cc-todo` 确认保存了状态迁移才播 `Kanban`（#214）。单项开始或完成只移动一张卡；整批完成的完整版会等其他工具和即时结果反馈收尾 |
| 子代理、审查、编排 | 子代理 → `PairProgram`（#194）；显式审查：`CodeReview`（#195）／`ReadingGlasses`；Codemode 本身播 `RobotArm`（#209），子调用运行时由子调用的动画接管 |
| 版本控制 | Git → `GitGraph`（#182）；`git merge` → `GitMerge`（#181）；`git blame` → `GitBlame`（#211 `dev_git_blame`） |
| 服务与其他命令 | 开发服务首次获得可见位置时播 `CablePlug`（#220）插线段，再播 `Desktop`，不亮就绪绿灯；`vite build` 等构建／检查 → `WrenchGear`（#191）；日志 → `LogScroll`（#175）；调试：`DebugStep`（#223）／`RubberDuck`（#184）；显式部署 → `DeployRocket`（#180），普通 `git push` 不算部署 |
| 操作成功反馈 | `write` 实际成功 → `FileSaved`（#227 `dev_ctrl_s`）；可识别的单条撤销／补丁命令成功 → `Undo`（#215）／`PatchCrack`（#225 `dev_patch_crack`）；非草稿发布成功 → `ShipIt`（#196），预检、dry-run 和暂存都不算 |
| 其他工具 | 装包 → `Unpacking`；测试中 → `TestTubes`；普通 Shell → `Running`；Web 查找：`WifiSearch`（#207）／`LookingAroundEyesOnly`；MCP：`Spark`／`WizardSpell`；未知工具 → `CrabWalking` |
| 测试结果（工作时） | 能识别且有结构化退出码的**单条测试命令**结束后才播 `TestPassed`（✓）或 `TestFailed`（✗）；帮助、版本和仅列出测试不算。构建进度条和测试全绿的素材只供手动／空闲播放 |
| 回合、上下文与重载 | 压缩 `PackingContext`；普通完工：`DancingHappy`／`Hula`／`Excited`，快速、里程碑和每第十次成功的特效不变；中断 `Disappointed`，失败 `Facepalm`；只有 `/reload` 完成后播一次 `Reboot`（#229） |
| 空闲与互动 | 全目录等权轮播，每轮打乱、不重复，换轮也不连播同一组。打字时不抽取高画布，未抽取的留在本轮之后再播；已在播的高画布临时换成同类紧凑动作。眨眼和左右看看不占轮次；空闲 10 分钟（夜间 3 分钟）后在 `Sleeping`／`TuckedInBed`（#147）中选一个循环到唤醒。唤醒或工作结束后继续原轮；摸一下随机回应，连点四下仍是 `Dizzy` |

节奏与防抖：

- 官方动作仍以 **12 fps** 播放；有逐帧时长的动作按各帧自己的节奏播放。
- 同一 Agent 运行内，生成、推理、文字流和各工具类别分别只抽一次开场动画，各候选等概率；同类短调用和返回原阶段不重抽，并行小 Clawd 也用同一选择。工具切换仍有约 **1.66 秒**的最短展示和约 **0.33 秒**的间隙；有多段场景的长工具继续每约 **15 秒**轮换。
- 两个工具并行时，仍用两个独立的 **4×2** 小 Clawd，从墙钟按 **8 fps** 取帧。手动播放时暂时恢复为一只 Clawd，播完再恢复并行显示。
- 达到 85% 上下文容量会转晕一次，同一回合生成约两分钟后改为疲惫的 `Swaying`；输入“谢谢／thanks”等夸奖仍会触发 `Excited`。

状态直接来自 Pi 的 agent、工具、推理／文本流、阻塞式 UI、会话挂载和 compact 事件。Shell 动作只识别开头的已知调用（允许先用简单的 `cd 目录 &&` 切换目录）；结果反馈要求单条可识别的命令及结构化退出码。npm 的发布反馈只认明确关闭 dry-run 的 `npm publish --dry-run=false`（或 `--no-dry-run`），以及 `npm stage approve <ID>`，且要求 Shell 结构化输出里有 npm 回执。待办看板消费新版 `pi-cc-todo` 工具结果附带的迁移字段；未安装或使用旧版时仍显示普通清单，不反查会话历史。**不解析提示词来猜测工作状态，也不产生额外模型请求**。

## 命令

| 命令 | 作用 |
| --- | --- |
| `/clawd` | 显示／隐藏 |
| `/clawd on` / `off` | 显示／隐藏并停止计时器 |
| `/clawd pause` / `resume` | 停止／恢复自动状态动画 |
| `/clawd blink` | 眨眼一次（暂停也可用） |
| `/clawd pet` | 摸一下，随机播放一个开心动作（暂停也可用） |
| `/clawd play <名称或编号>` | 播放 122 组里的任意一组。支持插件名称、Clawd 400 原名或编号，暂停时也可用 |
| `Ctrl+Alt+C` | 等同 `/clawd pet` |
| 鼠标点击 Clawd | 等同 `/clawd pet`（仅 fullscreen 模式；点舞台 overlay 同样有效） |

先试 `/clawd play dev_laptop_front`、`/clawd play #200` 或 `/clawd play TeaSip`。

偏好作为本会话的扩展条目保存，`/reload` 或恢复会话后保留。命令不调用模型、不发聊天消息、不消耗 token，也不重建编辑器或清除输入草稿。

## 安装

需要 **Pi 1.5.2+**、**Node.js 22.19+**；运行时无额外依赖。

```bash
pi install npm:pi-cc-clawd
```

本扩展必须**注册在 `pi-cc-extensions` 之前**，否则捕获不到它的 footer，会退回 `belowEditor` 兜底。检查 `~/.pi/agent/settings.json` 的 `packages` 顺序即可（只调整顺序，不改动其他 package）：

```json
{ "packages": ["npm:pi-cc-clawd", "npm:pi-cc-extensions"] }
```

只保留一种安装来源，不要同时用软链接、package 安装和 `-e`。改完在 Pi 里执行 `/reload`。

## 已知限制

- 非输入期间，高画布舞台可能占用编辑框右侧空白或下方组件的右侧 8 列；舞台上的像素格不能当作普通文本复制。正在编辑时不使用舞台。
- 非 Kitty 终端没有 footer 显示（见上）。
- 鼠标点击只覆盖玻璃上的 8×2 格：从这些格子开始拖选不会选中 footer 文本；其余位置的选择、复制不受影响。regular 模式 Pi 不提供扩展鼠标事件，只能使用命令或快捷键。

## 开发

测试使用本机 Pi 的真实组件和 Jiti，不发起模型请求。

```bash
npm install --legacy-peer-deps
npm test
npm run typecheck
npm run preview
npm run gallery -- /tmp/pi-cc-clawd-gallery.html
```

`gallery` 生成可离线打开的动画图库，按名称、类别、Clawd 400 原名或编号搜索，按来源筛选，并标注底栏或舞台尺寸。测试覆盖三套素材的逐帧解码、播放时序、并行与暂停，以及真实 Pi 渲染器里编辑时的紧凑动作筛选和舞台恢复。

## 版权

非官方粉丝扩展，与 Anthropic 无官方关联；Claude、Clawd 名称和角色归 Anthropic。官方、社区与本仓库新增的动画分别存放，开源代码的 MIT 许可不覆盖所有素材。来源、改动和各自许可见 [NOTICE](NOTICE) 与 [assets/README.md](assets/README.md)。