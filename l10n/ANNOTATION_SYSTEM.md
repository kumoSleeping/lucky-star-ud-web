# 《Lucky☆Star Universe Destiny》批注系统与多语言规范（L10n & Annotation System）

> 适用范围：Web 化重制工程（kumo #184/#186 已拍板：GitHub 公开仓不放原包与原作资源，开源一键构建脚本——传入本地原包或公开链接即可构建可部署 Web 版；仅按原工程 ID 索引）。
> 目标：在不改动原作设计、数值、浮点/整数运算与演出节奏的前提下（kumo #26），提供忠实于 2008 年原作表达与圈层语境的多语言译文与可查证批注（kumo #85, #89）。

## 1. 目录结构

```text
l10n/
├── ANNOTATION_SYSTEM.md          # 本规范
├── STYLE_GUIDE.md                # 文风与翻译规范（含理论/文献依据，由子代理1产出）
├── style_table.json              # 可维护的角色口吻 / 役割語 / 用词对照表
├── master_glossary.json          # 全篇术语、角色、技能、客串与出处总词表
├── MEME_RESEARCH_REPORT.md       # 全篇玩梗、典故与存疑名词联网考据报告
├── schema/
│   ├── annotation.schema.json    # 批注条目 Schema
│   ├── style_table.schema.json   # 文风表 Schema
│   └── translation.schema.json   # ID 索引译文补丁 Schema
├── source/                       # 只读原文提取件（本地工作区，勿入公开仓）
│   ├── corpus_index.json         # 207 张有文本地图、129,824 字等统计与对半切分
│   ├── db.json                   # Actors/Classes/Skills/Items/Weapons/Armors/Enemies/States/System/MapInfos
│   ├── common_events.json        # 14 个含文本公共事件
│   ├── troops.json               # 15 个含文本敌群战斗事件
│   ├── scripts_strings.json      # Vocab 与 [090]–[106] 脚本中的日文硬编码字面量
│   └── maps/MapXXX.json          # 按 Map:Event:Page:CmdID 分组的对话/滚屏/选项
├── annotations/
│   └── master_annotations.json   # 最终合入的结构化批注库
├── translations/
│   ├── db_zh.json                # 数据库中文译文补丁
│   ├── ce_tr_scripts_zh.json     # 公共事件/敌群/脚本提示中文译文补丁
│   └── maps/                     # 逐地图中文译文补丁（按 ID 索引）
└── work/                         # 子代理中间产出与待交叉核对清单
```

## 2. ID 索引规则（确定性、与原文一一对应）

| 类型 | ID 格式 | 示例 |
| --- | --- | --- |
| 数据库字段 | `DB:<Table>:<ID>:<field>` | `DB:Skills:121:name`, `DB:Classes:3:name` |
| 系统术语/属性 | `SYS:term:<key>` / `SYS:element:<idx>` | `SYS:term:skill`, `SYS:element:18` |
| 地图名 | `MAPINFO:<map_id>:name` | `MAPINFO:19:name` |
| 地图对话框/滚屏/选项 | `Map<NNN>:E<EEE>:P<p>:C<CCCC>` | `Map019:E001:P0:C0000` |
| 公共事件 | `CE<NNN>:C<CCCC>` | `CE001:C0005` |
| 敌群对话 | `TR<NNN>:P<p>:C<CCCC>` | `TR012:P0:C0002` |
| 脚本字面量 | `SCRIPT:<idx>:L<line>` | `SCRIPT:106:L0042` |

所有译文补丁必须**完整保留控制符**（如 `\N[1]`、`\V[2]`、`\C[3]`、`\G`、`\.`、`\|`、`\!`、`\>`、`\<`、`\^`、`\$`）以及 AA 颜文字本体。

## 3. 批注系统设计（Web 端零侵入原则）

1. **默认不污染原对话框**：游戏对话框保持原作行文与节奏，只在出现批注锚点时于句末/角落挂轻量角标（如 `[注]` 或可关闭的侧边栏提示）；支持三档开关：`关闭` / `仅首见提示` / `全部显示`。
2. **批注分层**：
   - `level: "brief"`：悬停/气泡一行速览（≤ 40 字），不打断阅读节奏。
   - `level: "detail"`：展开侧栏/词典页（支持按章节、分类、关键词检索）显示完整考据、当年互联网背景、翻译取舍说明与查证来源 URL。
3. **剧透保护**：涉及中后期反转/Boss/结局的批注标 `spoiler: true`，未到达对应地图/开关前在“图鉴模式”默认折叠。
4. **分类枚举**：`meme_2ch`、`niconico`、`gundam_seed`、`lucky_star`、`anime_game_parody`、`cameo`、`net_slang_2008`、`original_typo`、`language_pun`、`mechanics_note`。
5. **可信度枚举**：
   - `verified`：已通过一手或权威维基/原视频/原帖等联网查证并附来源 URL。
   - `partial`：方向确认但当年原帖/细节待补源。
   - `needs_check`：存疑，禁止脑补，留给复审/人工确认。
6. **公开仓版权边界（kumo #184/#186 已拍板）**：GitHub 公开仓不放原包、音频、原作图片与 RTP（仅可附归档链接说明与 SHA-256 校验），仅保留引擎、一键构建脚本、按 ID 索引的译文、术语表、批注元数据与 SVG 叠加层；用户在本地运行脚本传入原包即可生成可部署的 Web 构建（后续再考虑私有化部署）。
