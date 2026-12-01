# pi-cc-clawd

Pi footer 右侧的 Clawd：跟着 Agent 状态做小动作，内置 **110 组官方、社区和原创像素动画**。默认 **8 列 × 2 行**，不增加 footer 行数。

## 兼容性（重要）

**必须使用支持 Kitty 图像协议的终端**，例如 Rex、Kitty、Ghostty。

- 本扩展通过 Kitty 的 Unicode 占位符（`U=1`）把图片放进 footer 单元格；iTerm2 的 OSC 1337 等协议没有等价的单元格网格，因此无法替代。
- **不支持 Kitty 协议的终端没有完整功能**：footer 里不会显示 Clawd，高画布的 overlay 舞台也不会出现；`/clawd` 命令仍可执行，但没有可见效果。
- 唯一的例外：没有捕获到兼容 footer 时，非 Kitty 终端会用 `belowEditor` 的 4 行文本半方块显示角色（占 4 行）。
- 图片能力由 Pi 自动探测，不会向不支持的终端发送图片序列，也不会残留占位符字符。

## 外观

- 固定的 **24×16 官方轮廓**，按真实字符单元像素等比缩放，不重画头身比例。
- footer 右侧 8 列 × 2 行，透明 PNG；Unicode 占位符让两行 footer 文字都能正常选择、复制。
- 两个以上工具并行时，同一块 8×2 区域拆成 **两只 4×2 小 Clawd**（各自独立的 Kitty 图片和 id），工具回落到一个后恢复整只；此模式不借舞台。
- 图标右侧固定留 **1 列空白**：部分终端会丢失行尾单元格的组合字符，贴边时右钳会被裁掉。
- 画布高于 footer 的动画临时使用 **8 列 × 2 行非捕获 overlay**，叠在编辑器底边框 + 输入行的右侧空白上，与 footer 组成 **8×4 舞台**；overlay 按 footer 的真实屏幕行定位（内容不足一屏时也不会掉到 footer 下面），主体以默认体型为缩放上限，超宽／超高的画布会整体等比缩小，不拉伸。overlay 只在播放期间存在，其余时间完全移除。
- 没有捕获到兼容的两行 footer 时：Kitty 终端把同样的 **8×2 图标居中叠在原生 footer 的两行上**（非捕获 overlay），不额外占行，也不碰输入框；终端宽度小于 110 列时隐藏（原生 footer 的模型名会占到这里）。
- 非 Kitty 终端没法在 2 行里保住像素块的大小，因此保持 `belowEditor` 的 **4 行文本半方块**（每像素 1 格宽 × 半格高，形状可辨，但占 4 行）。
- 独立模式没有额外的编辑器行可用，高画布动画会等比缩放进这块区域。

## 动画与行为

原有 **25 组 Clawd Quest 官方素材**保持不变；新增 **78 组社区动画**（Clawd 400 的 76 组、Tespera 的看书与举牌）和 **7 组原创小动作**。**全部 110 组**都能手动播放，也都会参加空闲轮播，包括 `DeployRocket`、`RubberDuck` 和 `UnwrapGift` 这样的较大场景。工作期间仍按实际状态选动作。

| 触发 | 动作 |
| --- | --- |
| 读文件、查找、编辑 | `read` → `Reading`（举书、读、翻页）；`grep`/`find`/`ls` → `LookingAround`；`edit`/`write` → `Laptop` |
| Shell 命令 | 一般 → `Running`；Git → `Laptop`；装包 → `Unpacking`；测试 → `TestTubes`；构建／检查 → `Running`；服务 → `Desktop` |
| 测试结果（工作时） | 能识别且有结构化退出码的**单条测试命令**结束后 → `TestPassed`（✓）或 `TestFailed`（✗）；构建、复合命令和退出码未知不显示测试结果。空闲抽到这两个动画只是表演 |
| 其他工具 | Web → `LookingAroundEyesOnly`；子代理 → `Waving`；提问 → `Sign`（举起问号牌）；待办 → `Thinking`；MCP → `Spark`；其他 → `CrabWalking` |
| 长任务 | 每 15 秒在同族里切换场景，例如阅读换成 `ReadingGlasses`、查找换成 `BugHunt`、构建换成 `WrenchGear`、服务换成 `LogScroll` |
| 回合与上下文 | 生成中 `Desktop`，流式回答时 `Talking`，压缩时 `PackingContext`；完成时仍按回合长度、次数和工具用量播放跳跃、舞蹈或彩带，中断 `Disappointed`，回合失败 `Facepalm` |
| 空闲与互动 | 空闲池包含全目录，不给单个动画加权。每轮随机打乱，同一组抽过就等下一轮，换轮也不会连播同一组。眨眼和左右看看不占轮次；空闲 10 分钟（夜间 3 分钟）后睡觉，唤醒或工作结束后继续本轮。摸一下会随机回应，连点四下仍是 `Dizzy` |

节奏与防抖：

- 官方动作仍以 **12 fps** 播放；有逐帧时长的动作按各帧自己的节奏播放。高画布借用 8×4 舞台。
- 工具切换保留约 **1.66 秒**的最短展示时间，最后一个工具通常再经过约 **0.33 秒**的间隙才回到生成动画；不再把这些时间硬绑在帧数上。
- 两个工具并行时，仍用两个独立的 **4×2** 小 Clawd，从墙钟按 **8 fps** 取帧，不借舞台。手动播放时暂时恢复为一只 Clawd，播完再恢复并行显示。
- 达到 85% 上下文容量会转晕一次，同一回合生成约两分钟后改为疲惫的 `Swaying`；输入“谢谢／thanks”等夸奖仍会触发 `Excited`。

状态直接来自 Pi 的 `agent_start`、`agent_settled`、`tool_execution_*`、`message_update`（仅 `text_delta`）、`message_end`、`input`、`turn_end` 和 compact 事件：**不让模型判断动画，也不产生额外模型请求**。

高画布的舞台取景：

- `Waving`、`Pointing`、`Thinking`、`Jumping`、`JumpingHappy`、`Lightbulb`：100%
- `Laptop`、`BreakDancing`：94%，`Spark`：91%
- `Confetti`：78%（画布 41px 宽，受 8 列宽度上限限制）

## 命令

| 命令 | 作用 |
| --- | --- |
| `/clawd` | 显示／隐藏 |
| `/clawd on` / `off` | 显示／隐藏并停止计时器 |
| `/clawd pause` / `resume` | 停止／恢复自动状态动画 |
| `/clawd blink` | 眨眼一次（暂停也可用） |
| `/clawd pet` | 摸一下，随机播放一个开心动作（暂停也可用） |
| `/clawd play <名称>` | 播放 110 组里的任意一组。补全支持按名称查找，暂停时也可用 |
| `Ctrl+Alt+C` | 等同 `/clawd pet` |
| 鼠标点击 Clawd | 等同 `/clawd pet`（仅 fullscreen 模式；点舞台 overlay 同样有效） |

先试 `/clawd play Reading`、`/clawd play TeaSip`、`/clawd play TestPassed`、`/clawd play Sign` 或 `/clawd play DeployRocket`。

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

- overlay 会覆盖编辑器最后两行的右侧 8 列：编辑、子代理、提问、计划等带高画布道具的工具动作，以及 `/clawd play` 的高画布动画，都会临时占用这里；存在 `belowEditor` widget 时会压到 widget，自动补全或 `/` 菜单展开时右侧 8 列可能被遮住。
- 播放高画布动画期间，选中编辑器最后一行右侧有像素的格子可能复制出占位符字符；footer 两行的复制不受影响。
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

`gallery` 生成可离线打开的动画图库，按名称／类别搜索、按来源筛选，并标注适用的 footer 或舞台尺寸。测试覆盖三套素材的逐帧解码、播放时序、状态触发、并行与暂停语义，以及真实 Pi 渲染器里的 footer 和舞台布局。

## 版权

非官方粉丝扩展，与 Anthropic 无官方关联；Claude、Clawd 名称和角色归 Anthropic。官方、社区与本仓库新增的动画分别存放，开源代码的 MIT 许可不覆盖所有素材。来源、改动和各自许可见 [NOTICE](NOTICE) 与 [assets/README.md](assets/README.md)。