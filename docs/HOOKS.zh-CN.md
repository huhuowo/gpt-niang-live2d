# 可选的 Codex 任务状态

挂件可以独立运行。需要自动联动时，在挂件中启用任务信号，并在本地 Codex 审阅下面生成的命令。挂件不会修改 Codex 配置、添加信任或代你批准请求。

## 先看四种状态

在项目根目录依次运行下列命令，每次留几秒看角色反应。手动通道和自动通道独立，测试时其他窗口的活动仍有优先级。

```powershell
node scripts/signal.mjs thinking
node scripts/signal.mjs waiting
node scripts/signal.mjs done
node scripts/signal.mjs idle
```

手动 `waiting` 可演示等待确认。手动 `done` 直接演示完成并输出空 JSON 对象 `{}`，不核实任务结果。

## 配置本地钩子

1. 在安装目录执行 `node scripts/signal.mjs --hooks`。命令只向终端打印使用 Node 和脚本绝对路径的 JSON。Windows 默认钩子使用 `cmd.exe`。仅当钩子本身由 PowerShell 执行时，改用 `node scripts/signal.mjs --hooks-powershell`。请确保 Node 和本项目安装目录由自己控制。
2. 选一个配置范围。只在受信任项目内使用时选项目的 `.codex/hooks.json`。个人范围使用 `$CODEX_HOME/hooks.json`，未设置时在 Windows 上为 `%USERPROFILE%\.codex\hooks.json`。
3. 审阅命令。没有原文件时可把完整对象按 UTF-8 保存。已有文件时保留其他命令，把生成的事件组并入各自的数组。**从旧版升级时先移除旧的四组挂件命令**，尤其是直接执行 `signal.mjs done` 的旧 `Stop`。重复登记会造成错误提示。
4. 在本地客户端的「设置 → Hooks」或 CLI 的 `/hooks` 中审阅并信任这些定义。若未出现，可新开本地会话并核对版本、配置范围及组织策略。安装位置变动后需要重新生成并审阅。
5. 停用自动联动时，禁用或移除上述七组指向本项目的命令。关闭挂件内的任务信号仅停止监听，已启用的 Codex 钩子仍可运行。

只支持允许本地命令钩子的会话。云端编排不运行这套本地命令。每次模型请求前后各启动一次短时 Node 进程，另有提交、审批、停止等事件的启动开销。为了保留事件先后关系，生成的命令按同步方式运行，超时 3 秒。

## 角色在表达什么

| Codex 事件 | 挂件行为 |
| --- | --- |
| `UserPromptSubmit` | 主会话提交提示，进入 `thinking` |
| `PermissionRequest` | 准备请求审批，进入 `waiting`。钩子不返回审批决定 |
| `PreModelRequest` | 同一轮开始请求、重试或继续处理，恢复 `thinking` |
| `PostModelRequest` | 仅记录该次请求的状态。失败或取消释放当前状态，成功也不会单独触发完成 |
| `Stop` | 只有同一轮的请求开始和成功事件都对应上时才短暂显示 `done`。其余情况释放状态 |
| `Interrupt` | 用户中断，释放对应轮次。后到的停止事件不会触发完成 |
| `SessionEnd` | 清除该会话记录，其他窗口不受影响 |

**等待确认**只覆盖 Codex 准备发起的审批。其他钩子或策略可能自动处理，界面未必真的弹窗。当前没有独立的审批答复钩子。批准后若工具还在运行，直到下一次模型请求开始才会恢复处理状态。普通对话中的追问也没有专用的等待事件。

**完成**表示最近一次模型请求成功且 Codex 触发了停止钩子。它不能保证代码通过验收，也不能确认这个回合一定结束。其他停止钩子仍可要求继续处理，此时下次请求会恢复思考。缺少开始、请求结果或停止事件时，挂件不会按计时器推断成功。旧客户端缺少逐请求钩子时，建议只用手动演示。

多个会话同时存在时，等待确认优先于思考。还有活动任务时不会显示或积压其他窗口的完成动作。最后一个任务结束后，完成动作最多保留 4 秒，随后为 `idle`。连续 30 分钟未收到新信号的活动状态自动失效，长时间运行的工具可能因此提前回到空闲。启动监听时跳过已有快照，极短的中间状态可能合并。

## 数据范围

Codex 会把事件 JSON 发送到命令的标准输入，其中可能有提示、工具参数、回答和路径。自动模式只在本地内存中解析不超过 2 MiB 的事件，使用事件名、主会话和轮次标记、请求序号、结果等元数据。它不打开会话记录、凭据或事件提供的路径，不将正文、工具参数或错误内容写入文件或控制台。手动模式不读取标准输入。

`%LOCALAPPDATA%\NiangMotionLab\signals` 保存每个会话的一份最新快照。文件名、轮次和请求使用截短的 SHA-256 摘要，快照另含状态和随机去重标记。摘要可关联同一会话的活动，请按本地私有数据处理。写入时短暂创建临时文件和锁。会话结束时移除对应快照，异常退出遗留超过 24 小时的快照在下次提交时清理。手动通道使用独立的 `current.signal`。无效事件和写入故障会跳过，停止钩子始终返回 `{}`。

## 验证与依据

运行 `node --test tests/signals.test.mjs`，使用隔离临时目录和构造的事件验证并发、停止、重试、取消、过期和命令生成。测试不会安装钩子，也不会连接正在运行的 Codex。

事件与信任范围见 [OpenAI 官方钩子文档](https://learn.chatgpt.com/docs/hooks)。逐次请求的状态和字段可核对 [Codex 模型请求事件定义](https://github.com/openai/codex/blob/69820490a3b0ad6165d553142a0f6ffd8e2488b1/codex-rs/hooks/src/events/model_request.rs#L22-L143)。停止后仍可继续的逻辑见 [Codex 回合处理](https://github.com/openai/codex/blob/69820490a3b0ad6165d553142a0f6ffd8e2488b1/codex-rs/core/src/session/turn.rs#L1059-L1113)。Windows 的默认解释器见 [命令启动源码](https://github.com/openai/codex/blob/69820490a3b0ad6165d553142a0f6ffd8e2488b1/codex-rs/hooks/src/engine/command_runner.rs#L551-L574)。
