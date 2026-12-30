# Lucky☆Star Universe Destiny · Web Engine & 2008 Localization Archive

2008 年 RPG Maker VX 跨界同人名作《Lucky Star Universe Destiny》（原作：**qwer** / 十姉妹の宿）的 1:1 数值保真现代 Web 重制引擎、全文本简体中文汉化、26 张 SVG 矢量改图覆盖层与 115 条 2008 年互联网文化考据注记系统。

## 目录结构

- `lsud-web/`：纯 TypeScript / Canvas 2D / Web Audio / IndexedDB 实现的 RGSS2 1:1 保真运行时与一键静态包构建器（零原作素材入库；默认原版 VX 键位，设置内可选现代 `WASD + F` 方案与移动端 4 向摇杆 / 滑动十字键）。
- `l10n/`：全量 207 张对话地图与数据库简体中文译文（7,734 条）、115 条年代典故注记、138 条统一术语表及 26 张纯路径 SVG 语言覆盖层（规范见 [ANNOTATION_SYSTEM.md](./l10n/ANNOTATION_SYSTEM.md)、[STYLE_GUIDE.md](./l10n/STYLE_GUIDE.md) 与 [WIKI_RESEARCH_METHODOLOGY.md](./l10n/WIKI_RESEARCH_METHODOLOGY.md)）。

## 原作存档与官方 RTP 获取链接

本开源仓库不包含任何受版权保护的原作压缩包、音画文件、`.rvdata` 或 Enterbrain / Gotcha Gotcha Games《RPG Maker VX RTP》。构建时请通过以下公开渠道获取原版文件（详参 [lsud-web/README.md](./lsud-web/README.md)）：

- **原作者**：`qwer`（`十姉妹の宿`，<http://qwer194.blog59.fc2.com/>）
- **原作存档链接（5ch フリーゲーム補完スレ）**：<https://mega.nz/folder/P0ZSyZYT#-0nh3MZqWMI_-zedcTHTpg/folder/K1wkySBI>
  - 标准压缩包大小：`139,961,820` 字节
  - 标准 `SHA-256`：`01954889b74b35cb42846aff01bec18d4c173f2820dc5f2cefb4128313b56486`
- **官方《RPG Maker VX RTP》（`vx_rtp202.zip`）**：由 `npm run build:bundle` 自动从 Gotcha Gotcha Games 官方分发源拉取并用纯 JS 解包校验（`SHA-256: ac668cd1ea09abd6fcd66fc67f8203a2ae8a0c4e696389241549973dcdde42d0`），也可手动传入 `--rtp-dir` 或 `--rtp-archive`。

## 本地构建完整静态包（自备原包 / 公开存档链接）

```bash
cd lsud-web
npm install
npm run check

# 方式 A：使用本地解包目录
npm run build:bundle -- --game-dir ../game --out ./dist-bundle

# 方式 B：使用本地原版 .7z 压缩包
npm run build:bundle -- --archive "/path/to/Lucky Star Universe Destiny.7z" --out ./dist-bundle

# 方式 C：直接传入公开存档链接
npm run build:bundle -- --url "https://mega.nz/folder/P0ZSyZYT#-0nh3MZqWMI_-zedcTHTpg/folder/K1wkySBI" --out ./dist-bundle
```

## 开源许可、无责声明与原作者权利声明

- **Web 引擎与构建脚本代码（`lsud-web/`）**：[MIT License](./lsud-web/LICENSE)
- **简体中文译文、115 条考据注记与 26 张 SVG 矢量改图（`l10n/`）**：[CC BY-NC-SA 4.0](./l10n/LICENSE.md)（署名-非商业性使用-相同方式共享 4.0 国际）
- **无责声明**：本网页重制引擎、构建工具、汉化译文、考据注记与矢量改图均按「现状（AS IS）」免费提供，仅供同人文化研究与怀旧体验，**不提供任何明示或默示担保**；因运行或使用本项目产生的任何数据损失、设备故障或其他风险，重制与汉化参与者概不承担任何责任。
- **原作与第三方权利保留**：原作《Lucky Star Universe Destiny》本体与素材归 **qwer** 及说明书所列各脚本/编曲作者（KGC Software、TYPE74 RX-T Presents、Space not far 等）所有；《RPG Maker VX RTP》归 Enterbrain 所有，均不适用上述开源协议。请严格遵守原附 `lsud説明書.txt`「素材の二次配布、無断使用はおやめください」之规定。
