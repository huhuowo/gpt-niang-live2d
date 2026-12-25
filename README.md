# Codex 龙娘挂件 · 复制这段话给 Codex 安装

~~~text
请保留原挂件和设置，安装并启动 https://github.com/huhuowo/gpt-niang-live2d
~~~

首次运行自动安装龙娘（约 18 MB，限个人非商业使用），已有角色保持不变。安装完成后切回 Codex 即可看到她。

## 手动安装

在 Windows 10/11 x64 上准备 Node.js 22.12+、npm 和支持 WebGL 2 的显卡驱动。[下载源码](https://github.com/huhuowo/gpt-niang-live2d/archive/refs/heads/main.zip)并解压，在含有 `package.json` 的目录打开 PowerShell。

~~~powershell
npm ci
npm test
npm start
~~~

人设原案 ZipZipPipe，模型制作 [Sonata1015](https://github.com/Sonata1015/aigirls-live2d-usmodels/tree/main/characters/astra)。[模型许可](https://github.com/Sonata1015/aigirls-live2d-usmodels/blob/main/characters/astra/LICENSE.md)与代码许可独立。使用自己的角色可运行 `npm start -- --local-only`，或从托盘导入。

点角色可查额度，需登录 Windows 商店版 Codex。右键紫星 →「显示与位置」可单独关闭「随 Codex 启动」。

## 两档画质实测

| 画质 | 渲染分辨率 | 运行内存 | 平均帧率（取整） |
| --- | ---: | ---: | ---: |
| 轻量版 | 424×411 | 约 155 MiB | 60 FPS |
| 完整版 | 496×481 | 约 168 MiB | 60 FPS |

RTX 4060，Windows 缩放 175%，Astra 默认取景。数据取自静置后恢复跟随的同一段，内存为挂件进程组的专用工作集。渲染尺寸随窗口和系统缩放变化。两档互动目标均为 60 FPS，默认静置逐步降至 30、20 FPS，隐藏停绘。

Niang Motion Lab 是独立社区挂件，支持实时视线跟随、摸头和展翅。详见[使用指南](docs/GUIDE.zh-CN.md)和[可选任务联动](docs/HOOKS.zh-CN.md)。

主代码采用 [AGPL-3.0-only](LICENSE)，复用 [T7moris/GPT-Niang](https://github.com/T7moris/GPT-Niang/tree/v1.4.0-beta.4/windows-js) 的 [MIT 模块](lib/LICENSE)。[代码与素材声明](THIRD_PARTY_NOTICES.md)
