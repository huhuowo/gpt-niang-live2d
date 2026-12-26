# Codex Live2D 龙娘挂件 · 复制这句话给 Codex 安装

~~~text
保留原挂件和设置，安装并启动最新稳定版 https://github.com/huhuowo/gpt-niang-live2d
~~~

支持 Windows 10 / 11 x64。查额度需在 Codex 桌面版登录 ChatGPT。首次运行自动下载默认模型（约 18 MB），已有角色优先。

[使用指南与排查方法](docs/GUIDE.zh-CN.md) · [任务联动](docs/HOOKS.zh-CN.md) · [24 秒演示](https://www.bilibili.com/video/BV1hAShzLEdj/)

<p align="center"><a href="https://www.bilibili.com/video/BV1hAShzLEdj/"><img src="docs/quota-preview.png" width="270" alt="Astra 与额度气泡，图中为演示数据"></a><br><sub>额度为演示数据　·　角色原案 ZipZipPipe　·　模型 Sonata1015</sub></p>

**[最新稳定版](https://github.com/huhuowo/gpt-niang-live2d/releases/latest)**　初版没测周全，给大家添麻烦了，对不起。谢谢大家帮忙反馈。

没有自动更新开关的旧版请先[手动更新一次](docs/GUIDE.zh-CN.md#updates)。自动更新默认开启，只跟进稳定版，下次启动生效。右键龙娘 →「更多操作 → 偏好 → 自动更新稳定版」可关闭。

## 画质与帧率

默认使用完整版，可在设置中切换至轻量版。两档均以 60 FPS 为目标，隐藏时暂停绘制。渲染分辨率随人物大小和系统显示缩放调整。

## 手动安装

准备 Node.js 22.12+、npm 和支持 WebGL 2 的显卡驱动。[下载最新稳定版源码 ZIP](https://github.com/huhuowo/gpt-niang-live2d/releases/latest/download/niang-motion-lab-source.zip) 并解压，在含有 `package.json` 的目录打开 PowerShell。以稳定版附件为准，`main` 可能含有尚未发布的修改。

~~~powershell
npm ci
npm test
npm start
~~~

导入自己的 LangCore 角色可运行 `npm start -- --local-only`，或右键龙娘 →「更多操作 → 更换形象」。

## 来源与许可

角色原案 @ZipZipPipe，模型制作 [Sonata1015](https://github.com/Sonata1015/aigirls-live2d-usmodels/tree/main/characters/astra)。默认模型限个人非商业使用，遵循[独立许可](https://github.com/Sonata1015/aigirls-live2d-usmodels/blob/main/characters/astra/LICENSE.md)，不随源码分发。

非官方社区项目，主代码采用 [AGPL-3.0-only](LICENSE)。气泡和额度功能改编自 [T7moris/GPT-Niang](https://github.com/T7moris/GPT-Niang/tree/v1.4.0-beta.4/windows-js)，保留 [MIT 声明](lib/LICENSE)。[代码与素材声明](THIRD_PARTY_NOTICES.md)
