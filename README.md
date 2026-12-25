# Codex Live2D 龙娘挂件 · 复制这句话给 Codex 安装

~~~text
请保留原挂件和设置，安装并启动 https://github.com/huhuowo/gpt-niang-live2d
~~~

支持 Windows 10 / 11 x64。首次运行自动下载龙娘（约 18 MB），已有角色保持不变。龙娘默认跟在 Codex 窗口底边。切换应用时，其他窗口可以挡住她，没挡住的部分仍然可见。所有 Codex 窗口最小化或同屏其他应用全屏时，她会暂时隐藏。

## 怎么用

- **查额度**　在 Codex 桌面应用里登录 ChatGPT，点龙娘查看剩余额度，点气泡换台词。
- **互动**　她会跟着鼠标转头。轻轻摸摸头，或在她身边快速画圈。想让她在任务开始和完成时回应，请[启用任务联动](docs/HOOKS.zh-CN.md)。
- **拖动**　沿窗口左右拖，松手自动贴底。往下拖，松手决定露多少。稍微上拖可以微调，明显上提就展开。停在输入框横向范围内，打字时会暂时让位，停笔后回来。
- **设置**　右键龙娘直接打开设置。人物大小、画质、打字让位、闲置自动下沉和跟随窗口都在同一页。打字让位默认开启，闲置自动下沉默认关闭。


挂件本身不用登录。查额度依赖 Windows 版 Codex 桌面应用，仅安装命令行版暂不支持。[使用指南与排查方法](docs/GUIDE.zh-CN.md)

托盘图标默认隐藏，手动暂停或加载失败时临时显示。右键角色 →「更多操作」→「偏好」可开启「显示托盘图标」。找不到角色时，在当前桌面打开或还原 Codex 窗口，或再次双击 `start.cmd` 打开设置。

**[最新稳定版](https://github.com/huhuowo/gpt-niang-live2d/releases/latest)**　初版没测周全，给大家添麻烦了，对不起。谢谢大家帮忙反馈。

没有自动更新开关的旧版请先[手动更新一次](docs/GUIDE.zh-CN.md#updates)。自动更新默认开启，只跟进稳定版，下次启动生效。右键龙娘 →「更多操作 → 偏好 → 自动更新稳定版」可关闭。

## 两档画质实测

两档默认目标 60 FPS，静置和打盹保持同一目标，隐藏时停绘。右键龙娘 →「画质」切换。

- 完整版（默认）　746×724，内存约 222 MiB，显存约 88 MiB
- 轻量版　400×388，内存约 184 MiB，显存约 36 MiB

RTX 4060，Windows 缩放 175%，人物 80%。取预热后跟随鼠标时的进程组读数中位数，不含设置窗口。分辨率指内部画布。内存会随回收时机和系统负载波动。

## 手动安装

准备 Node.js 22.12+、npm 和支持 WebGL 2 的显卡驱动。[下载源码](https://github.com/huhuowo/gpt-niang-live2d/archive/refs/heads/main.zip)并解压，在含有 `package.json` 的目录打开 PowerShell。

~~~powershell
npm ci
npm test
npm start
~~~

导入自己的 LangCore 角色可运行 `npm start -- --local-only`，或右键龙娘 →「更多操作 → 更换形象」。

## 来源与许可

角色原案 @ZipZipPipe，模型制作 [Sonata1015](https://github.com/Sonata1015/aigirls-live2d-usmodels/tree/main/characters/astra)。默认模型限个人非商业使用，遵循[独立许可](https://github.com/Sonata1015/aigirls-live2d-usmodels/blob/main/characters/astra/LICENSE.md)，不随源码分发。

非官方社区项目，主代码采用 [AGPL-3.0-only](LICENSE)。气泡和额度功能改编自 [T7moris/GPT-Niang](https://github.com/T7moris/GPT-Niang/tree/v1.4.0-beta.4/windows-js)，保留 [MIT 声明](lib/LICENSE)。[代码与素材声明](THIRD_PARTY_NOTICES.md)
