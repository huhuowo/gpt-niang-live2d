# Codex 龙娘挂件 · 复制这段话给 Codex 安装

~~~text
请在 Windows 上安装并验证 https://github.com/huhuowo/gpt-niang-live2d
检查环境，复用已有目录或独立克隆，保留旧挂件及设置。首次安装运行 npm ci，再用 npm test 和 npm start 验证。
只用我提供的本地授权模型。缺模型时给出来源与许可链接，等我选择 pack.json。不要替我配置或批准 Codex 钩子。
确认托盘紫星和角色是否显示，告诉我安装位置、如何关闭随 Codex 启动，以及还缺什么。
~~~

## 手动安装

在 Windows 10/11 x64 上准备 Node.js 22.12+、npm 和支持 WebGL 2 的显卡驱动。[下载源码](https://github.com/huhuowo/gpt-niang-live2d/archive/refs/heads/main.zip)并解压，在含有 `package.json` 的目录打开 PowerShell。

~~~powershell
npm ci
npm test
npm start
~~~

模型需自备。可按 [Astra 授权](https://github.com/Sonata1015/aigirls-live2d-usmodels/blob/main/characters/astra/LICENSE.md)从 [Sonata1015 的仓库](https://github.com/Sonata1015/aigirls-live2d-usmodels)取得模型，完整解压后选择 `characters/astra/pack.json`。仅限个人非商业使用。人设原案 ZipZipPipe，模型 Sonata1015。

切回桌面版 Codex，看到龙娘和托盘紫星即启动成功。点角色可查额度，需登录 Windows 商店版 Codex。右键紫星 →「显示与位置」可单独关闭「随 Codex 启动」。

Niang Motion Lab 是独立社区挂件，支持实时视线跟随、摸头和展翅。详见[使用指南](docs/GUIDE.zh-CN.md)和[可选任务联动](docs/HOOKS.zh-CN.md)。

主代码采用 [AGPL-3.0-only](LICENSE)，复用 [T7moris/GPT-Niang](https://github.com/T7moris/GPT-Niang/tree/v1.4.0-beta.4/windows-js) 的 [MIT 模块](lib/LICENSE)。[代码与素材声明](THIRD_PARTY_NOTICES.md)
