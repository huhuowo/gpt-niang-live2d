# Niang Motion Lab · 代码与素材声明

本项目是面向 Windows 的独立社区实验，复用了 [T7moris/GPT-Niang 的 Windows JavaScript 模块](https://github.com/T7moris/GPT-Niang/tree/v1.4.0-beta.4/windows-js)，另行实现了本地角色导入、实时显示和桌面交互。项目由社区独立维护，与上游、OpenAI、Live2D Inc.、LangCore 及角色作者均无官方隶属或背书关系。产品名和商标归各自权利人。

## 本项目与上游代码

本项目主代码及组合发布版本采用 **AGPL-3.0-only**，完整条款见 [LICENSE](LICENSE)。保留的上游代码同时带有各自的原始许可。素材的授权范围独立于程序许可。

### GPT-Niang

来源为 [v1.4.0-beta.4](https://github.com/T7moris/GPT-Niang/releases/tag/v1.4.0-beta.4) 的 `windows-js/`。下列文件沿用 **MIT**，原版权、许可及免责声明完整保存在 [lib/LICENSE](lib/LICENSE)。

> Copyright (c) 2026 T7moris
>
> Copyright (c) 2026 GPT-Niang contributors

| 本项目中的路径 | 复用内容 |
| --- | --- |
| [lib/src/core/layout.mjs](lib/src/core/layout.mjs) | 角色与气泡布局、拖动、位置限制及吸附计算 |
| [lib/src/core/quota.mjs](lib/src/core/quota.mjs) | 额度展示、重置倒计时和固定时间格式 |
| [lib/src/core/scene.mjs](lib/src/core/scene.mjs) | 气泡状态和显示时序 |
| [lib/runtime/plan.mjs](lib/runtime/plan.mjs) | 套餐及额度时间窗口标签 |

[语料格式](lib/src/core/quote-values.mjs)也沿用 MIT 原件。[气泡结构](src/index.html)、[样式](src/style.css)和[交互](src/bubble.mjs)改编自同一版本的 ui/index.html、widget.css 和 widget.mjs，沿用 MIT 声明。内置的排版数字来自本机 WPF 排版测量，使用匹配的本地语料文件才生效。

此外，[src/usage.mjs](src/usage.mjs) 的额度数据整理逻辑改编自 [runtime/usage.mjs](https://github.com/T7moris/GPT-Niang/blob/v1.4.0-beta.4/windows-js/runtime/usage.mjs)，保留 MIT 声明。新版按需查询，移除了身份指纹、历史和磁盘快照。

点击音效只读取本地上游的 press.wav 和 release.wav，不随本项目源码压缩包分发。

源码包不含上游完整仓库、安装器、内置立绘、图标、语录或音效。原挂件另有[角色及图片声明](https://github.com/T7moris/GPT-Niang/blob/v1.4.0-beta.4/gpt-niang-usage/assets/CHARACTER-NOTICE.txt)和[语录许可](https://github.com/T7moris/GPT-Niang/blob/v1.4.0-beta.4/gpt-niang-usage/assets/quotes-LICENSE.txt)。

## 播放器和运行环境

以下版本对应 [package-lock.json](package-lock.json)。依赖通过包管理器安装，源码包不含 `node_modules`。请以对应版本随附的许可及通知为准。

| 项目 | 版本 | 许可与用途 |
| --- | --- | --- |
| [banana-live2d-player](https://www.npmjs.com/package/banana-live2d-player/v/0.18.0) | 0.18.0 | [AGPL-3.0-only](https://github.com/banana-live2d/banana-live2d-player/blob/main/LICENSE.md)，WebGL2 实时角色渲染 |
| [Koffi](https://github.com/Koromix/koffi) | 3.3.4 | MIT，Niels Martignène，Windows 原生接口调用 |
| [Electron](https://github.com/electron/electron/tree/v45.3.2) | 45.3.2 | [MIT](https://github.com/electron/electron/blob/v45.3.2/LICENSE)，Electron contributors 与 GitHub Inc.，桌面运行环境 |

播放器的依赖还包括 `@mediapipe/tasks-vision` 0.10.35（Apache-2.0）及 `pinyin-pro` 3.29.5（MIT）。依赖表本身不能说明应用启用了摄像头或语音功能。

如另行发布已打包的软件，请保留上述许可及实际随包组件的版权和第三方通知，包括 Electron 和 Chromium 的许可文件。按 [AGPL 第 4 至 6 条](LICENSE)提供对应版本的完整源代码、构建及安装所需脚本和修改说明。若把修改后的程序作为网络服务提供给远程交互用户，还需核对第 13 条的源代码提供要求。

## 模型来源与使用范围

本项目支持 [LangCore Live2D Studio](https://github.com/Misakago/langcore-live2d-studio) 使用的原生角色包格式，使用独立的 WebGL2 播放器。这里的「Live2D」描述动态立绘的表现形式，当前导入器不读取 Cubism 的 `.moc3` 或 `.model3.json`。源码包不附带角色模型、绑定数据、贴图或预览图。

仓库首页的额度演示图取自本项目的挂件演示，使用下述 Astra 角色和模拟额度。角色美术限个人非商业使用，演示图不随项目制作的稳定版源码 ZIP 或自动更新包分发。

首次主动启动时，若没有已选角色，挂件会从 [Sonata1015 的固定版本](https://github.com/Sonata1015/aigirls-live2d-usmodels/tree/13845c2d0b8988f794b0979861f77ff05f44cff9/characters/astra)单独下载银白龙姬。GitHub 下载失败时尝试 jsDelivr 的同一版本。角色数据、贴图及许可文件按原样存放，默认取景、视线跟随与展翅由挂件运行时适配。程序不打包角色。

- 角色原案为 [ZipZipPipe](https://space.bilibili.com/4168597) 的 [《AI 娘化》第 3 页](https://www.pixiv.net/artworks/148186519)。[作者在 B 站的分享说明](https://www.bilibili.com/video/BV1bARXBYEZz/)提到允许再创作，文末的 CC BY-NC-SA 4.0 声明专门指向鲸鱼娘。
- GPT 娘模型由 [Sonata1015](https://github.com/Sonata1015/aigirls-live2d-usmodels) 制作。请阅读[仓库说明](https://github.com/Sonata1015/aigirls-live2d-usmodels/blob/main/LICENSE.md)和 [GPT 娘使用范围](https://github.com/Sonata1015/aigirls-live2d-usmodels/blob/main/characters/astra/LICENSE.md)。
- 该角色包限个人、非商业使用。保留署名、来源及改动说明，分享时保留对应角色目录内的 `LICENSE.md`。商业使用或超出上述范围的用途，请事先征得有关权利人许可。导入其他人物时，依其各自条款处理。
