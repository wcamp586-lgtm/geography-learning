# 经纬记合并开发进度

原仓库：`wcamp586-lgtm/geography-learning`（经纬记 + 星图远征）
工作区：`/Users/fengzhao/WorkBuddy/2026-11-24-15-00-20/geography-memo`
参考副本：`../repo`（只读参考，不要修改）

## 最终目标

产出一个单文件 HTML 应用，在 macOS 上双击即可离线使用，用于记忆中国的
省市县三级行政区划与车牌代码，以及美国的州与县。无需本地服务、无需
安装包、无需打包成 EXE/APK。

## 已确认的用户决策

| 决策项 | 结论 |
|---|---|
| 交付形态 | 单 HTML，file:// 下可完整运行（方案甲） |
| 体积 | 不设限，8–12 MB 可接受，再大也不必担心 |
| 内容策略 | 宁缺毋滥：来源不可靠即标「待核」，绝不编造 |
| 优先顺序 | 中国线优先，美国线最后接入 |
| 县级几何 | 做（自动采集，成本低） |
| 县级内容 | 后置（成本高，收益低于加深地级） |
| 平台 | macOS 优先，Windows 保留兼容 |
| 工作方式 | 按阶段推进，每阶段跑通门禁后由用户确认再继续 |
| 自动化 | 不需要每日自动执行（已删除） |

## 检查点进度

### 阶段 0：跨平台化与工程基线 ✅ 已完成

**改动**

- 新增 `local-runtime/platform.mjs`：平台相关外壳调用的唯一出口
  （打开浏览器、打开数据目录、桌面目录、安装目录）。Windows 用
  `cmd.exe start` / `explorer.exe`，macOS 用 `open`，Linux 用 `xdg-open`。
- `local-runtime/server.mjs`：不再直接调用 `explorer.exe`，改用 `openFolder`。
- `local-runtime/desktop-launcher.mjs`：不再直接调用 `rundll32.exe`。
- 新增 `local-runtime/launch-jingweiji.mjs`：安装目录内的跨平台启动器。
- 新增 `scripts/install-local.mjs`：跨平台安装脚本，替代仅 Windows 的
  PowerShell 脚本。固定 Node 运行时（优先硬链接），保留既有个人数据。
- 新增 `scripts/start-local.mjs`：`npm start` 一键启动（自动重建 → 起服务
  → 开浏览器）。
- 新增 `scripts/release-local.mjs`：跨平台发布脚本，保留确定性构建校验。
- 新增 `scripts/verify-file-protocol.mjs`：真实浏览器验证 file:// 运行，
  已接入 `verify` 门禁。
- 新增 `src/test/cross-platform.test.ts`：11 项守卫。

**关键修正**

健康检查现在返回 `dataRoot`，启动器比对后才复用服务。此前若端口上跑着
另一个实例（不同安装目录 / 项目副本），会静默复用并把进度写进错误的
保险箱 —— 界面上完全看不出来。已实测覆盖：同实例正确复用，不同副本
报「端口已被占用」并提示换端口。

**验收结果**

```
check:data   333 地级 / 34 省 / 39 特殊区 / 372 地图 ID / 348 车牌码
单元测试     37 项通过（新增 11 项跨平台守卫）
保险箱测试   7 项通过（原子写/日志链/冲突/损坏恢复/API/来源保护）
lint         通过
build        通过，产物 dist/index.html = 1.5 MB
file://      真实 Chrome 验证通过：34 省界渲染、4 导航、无控制台错误、
             无页面异常、localStorage 可写、正确降级为 browser 模式
npm start    实测通过，服务自动启动并打开浏览器
安装脚本     实测通过，运行时硬链接成功，启动器可执行
```

### 阶段 0.5：交互契约定型 ✅ 已完成

**为什么前置**：进度主键 `cardKey(level, mode, itemId)` 依赖题型与层级。若等阶段 3
才加题型，已积累的进度会因主键体系变化而全部失效，操作日志的哈希链也会断裂。
这是不可逆的兼容性债，必须在生成内容和积累进度之前定死。

**a. 题型与层级契约**

- `PracticeMode` 增加 `neighbor-recall`（邻接题）与 `dictation`（默写题）
- `StudyLevel` 增加 `county`（县级纵深）
- `Question` 接口用 `kind: 'choice' | 'map' | 'input'` 判别三种作答形态，
  取代原先靠 `options.length` 二元推断的写法
- 新增 `LEVEL_MODES`（各层级可用模式）与 `AVAILABLE_LEVELS`（实际可选层级）；
  县级数据尚未采集时**不暴露县级入口**，否则点进去是空训练
- 新增 `normalizeStudySettings`：旧进度里的失效范围被收敛到合法组合，
  **卡片与历史记录一律保留**——那是用户的学习痕迹
- 新增 `normalizeProgressSettings` 并接到进度解析路径

**b. 输入题判定**（`src/lib/dictation.ts`）

用 `pinyin-pro`（星图远征原本就有）而非手写拼音表——手写表实测有 17 个重复键
和 3 个非法键，JS 对象字面量会静默取最后一个。

判定四级：精确 → 忽略后缀 → 拼音全拼 → 拼音首字母。
两个关键约束：
- 后缀剥离只剥一次最长匹配，且要求两侧后缀兼容，
  因此「石家庄县」不会与「石家庄市」互相误判
- 地名与车牌**不混在同一张答案表里**。有车牌考车牌，没车牌考地名。
  混在一起会让「写地名」的题因答案表里也有车牌而放水

**c. 内容 schema 与记忆卡片**

- 新增 `Content` 类型：性格 / 名称由来 / 地标 / 记忆锚点 / 易混对象 /
  来源 / 核验日期 / 状态（verified | pending | draft）
- 新增 `MemoryCard` 组件：层级靠容器与字重表达，不靠小标签堆叠
- `StudyItem` 与 `Region` 增加 `neighbors`（拓扑精确计算）与 `content` 字段

**d. unslop 界面改造**

装了 `unslop` skill（heydamir/unslop，12k+ star），按其九道工序审计并改造。
审计结论是**轻 slop**：配色、图标、动效、字体都已是设计过的，缺的是层级表达。
详见 `work/audit.md`。

- 消除辅助标签堆：车牌码从「每个码一个盒子 + 盒内套小标签」合并成一张卡片，
  角色/状态/可信度降为文字；保险箱从 5 个带边框的 dt 格改为 3 组事实项；
  四宫格的单位并入数字
- 卡片层次化：新增 `.plate-card`（淡底 / 圆角 12px / 内边距 / 字重对比）、
  `.memory-card`（性格最大字号，分段用分隔线）、`.region-note` 从左侧色条
  升级为真卡片
- 间距归整到 4px 网格（9 处）
- 小字从 11px 提到 13px
- 训练页标题随层级变化，副标题改为动态计数（今天几题复习、几个新单元）

**保留不动**：纸墨配色、楷体标题、自建图标系统、印章动效。
这些是真实风格，不是 slop。

**验收结果**

```
check:data        333 地级 / 34 省 / 39 特殊区 / 372 地图 ID / 348 车牌码
单元测试          71 项通过（新增 27 项：默写判定 20、契约收敛 10，减去替换的旧项）
保险箱测试        7 项通过
lint              通过
build             通过，产物 dist/index.html = 1.9 MB
file://           真实 Chrome 验证通过，零控制台错误
四种形态          真实浏览器验证通过：choice / dictation / map / neighbor-recall
```

新增 `scripts/verify-modes.mjs`，用真实浏览器点击、输入、提交四种形态，
已接入 `verify` 门禁。

**过程中发现并修掉的真实缺陷**

1. 手写拼音表 17 个重复键 + 3 个非法键 → 改用 `pinyin-pro`
2. 后缀剥离循环剥导致「石家庄县」与「石家庄市」互相误判 → 只剥一次 + 后缀兼容校验
3. 拼音匹配未考虑省略后缀，`sjz` 判不了「石家庄市」 → 核心名也参与比较
4. 默写题把地名与车牌混在一张答案表 → 拆成两个独立目标
5. 默写题判定结果与反馈条重复显示「正确答案」→ 判定处只留图标状态
6. 县级入口在没有县级数据时可见 → 用 `AVAILABLE_LEVELS` 门控
7. 旧进度若含失效层级会被整份丢弃 → 改为收敛范围、保留学习记录

### 阶段 1：中国线数据扩展到县级 ⏳ 待开始

**数据源（已核实可用）**

| 层级 | 来源 | 接口 | 备注 |
|---|---|---|---|
| 省 | cn-atlas | 本地 npm 包 | 已是 TopoJSON，邻接精确 |
| 地级 | cn-atlas | 本地 npm 包 | 已是 TopoJSON，邻接精确 |
| 县级 | DataV | `{adcode}_full.json` | 需 34（省）+ 333（市）= 367 次请求 |

坑：省直管县级市（如济源 419001）**没有**独立 `_full` 接口（返回
`NoSuchKey`），其几何需从所属省的响应中提取（该响应含 `level: district`
的条目）。

**邻接算法**：DataV 返回 GeoJSON 而非 TopoJSON，用 `topojson-server` 的
`topology()` 推断共享弧后计算，得到精确邻接（不是共享边段哈希近似）。
需先 `npm i -D topojson-server`。

**名录交叉校验**：AreaCity-JsSpider-StatsGov 的省市区三级数据
（`ok_data_level3.csv`，含拼音）。

**待做**

- `scripts/fetch-cn-districts.mjs`：采集 + 缓存到 `raw/`
- `scripts/build-cn-topology.mjs`：推断拓扑、算三级邻接
- 扩展 `scripts/build-regions.mjs`：并入县级与邻接
- 扩展 `scripts/check-data.mjs`：县级覆盖、父级完整、邻接对称、无自环、
  无孤立单元、三级 ID 唯一
- `src/data/types.ts`：`StudyItem` 扩 `level: 'county'`、`neighbors`
- `src/data/catalog.ts`：加载县级数据集

### 阶段 1：中国线数据扩展到县级 ✅ 已完成

**采集**：`scripts/fetch-cn-districts.mjs`

DataV `areas_v3/bound` 接口语义（已实测）：

```
{省码}_full.json → 该省直接下辖的地级单位
{市码}_full.json → 该市直接下辖的县级单位
```

采集 34 省 + 333 市 = 360 次请求，结果 356 个文件 / 25 MB，缓存到 `raw/`，
重跑零请求。

4 个 404 是预期的：东莞、中山、儋州、嘉峪关是**不设区的地级市**，本就没有下级。

**拓扑与邻接**：`scripts/build-cn-topology.mjs`

用 `topojson-server` 的 `topology()` 推断共享弧，邻接由拓扑直接给出，
不依赖浮点比较。

| 层级 | 数量 | 共享弧 | 三方歧义 | 孤立 |
|---|---|---|---|---|
| 地级 | 363 | 43546 | 1 | 2（舟山、三沙，岛屿） |
| 县级 | 2728 | 269309 | **0** | 10（岛屿与飞地） |

10 个孤立县级全是真实地理：长海、岱山、嵊泗、加格达奇、独山子、奎屯、
金门、南澳、西沙、南沙。它们标 `isolated: true` 而不是留空。

省—地级邻接走**行政隶属**而非坐标匹配：省级几何来自 cn-atlas（TopoJSON）、
地级来自 DataV（GeoJSON），顶点切分方式不同，边界不重合。

**产物**

- `src/data/counties.generated.json`（928 KB）—— 县级条目与三级邻接
- `src/data/county-geometry.generated.json`（7.4 MB）—— 按市分组的县界 TopoJSON
- 单文件产物 10.3 MB

**应用接入**

- `StudyLevel` 增加 `county`；`AVAILABLE_LEVELS` 在县级数据就位后自动解锁
- `ProgressSettings` 增加 `selectedCityId`；进度 schema 升到 3，v2 自动迁移
- 导入的进度文件**严格校验**，不做静默修正；本机旧进度则**先收敛再校验**
- `StudyControls` 增加「聚焦地级市」选择器，只列出有下辖县的市
- `AtlasMap` 支持县级渲染

**门禁**

`check:data` 扩展 11 项县级与邻接校验，含 18 组**人工核对过的已知邻接**
（郑州各区、杭州各区、河南与浙江地级市接壤）。邻接一旦算错立刻失败。

新增 `scripts/verify-county.mjs`：真实浏览器验证县级训练，已接入 `verify`。

```
check:data   333 地级 / 34 省 / 39 特殊区 / 372 地图 ID / 348 车牌码
             2728 县级 / 10 孤立 / 平均 3.32 邻居
单元测试     76 项通过
保险箱       7 项通过
lint/build   通过，产物 10.3 MB
file://      真实 Chrome 通过
四种形态     真实浏览器通过
县级验证     真实浏览器通过：13 个区轮廓渲染正确、邻接题 4 选项、零错误
```

**过程中修掉的真实缺陷**

1. **环方向**（最隐蔽）：DataV 几何是逆时针，d3-geo 约定外环顺时针。
   逆时针环被当成「洞」，渲染出「整个画布减去这个区」的大矩形 ——
   看起来就是一个空白方框，但 path 数量和 bbox 都正常。修法：在送入
   `topology()` 前统一环方向。
2. **门禁规则写错两次**：地级跨省相邻（石家庄接阳泉）、县级跨地级相邻
   （新郑市接长葛市）都是真实地理事实。邻接是地理关系，不能被行政层级约束。
   已改为统计并输出，不作失败条件。
3. **TopoJSON 负 arc 索引**的约定是 `-arc-1`，不是 `~arc`。
4. **收敛必须在校验之前**：否则一个失效的下拉框值会让整份学习记录作废。
5. **严格模式与收敛要分开**：导入的外部文件必须严格合法（本项目原有测试
   明确要求拒绝非法导入），本机自己写出的旧进度才收敛。

### 阶段 2：内容体系 ⏳ 待开始

为 34 省 + 333 地级补齐：性格、名称由来、地标、记忆锚点、易混对象、
来源、状态。

内容 schema 需含 `status: 'verified' | 'pending' | 'draft'`；无 `sources`
的条目只能是 `pending`，界面上与已核内容视觉区分。

校验闸门（最强的是第 3 条）：

1. 覆盖率 100%
2. `sources` 非空时 URL 为 https、`verifiedAt` 为 ISO 日期
3. **内容里的 neighbors 必须与拓扑计算结果完全一致**（防编造邻接）
4. 提到的地名/下辖县必须在名录中存在（防幻觉地名）
5. 长度区间、同省 anchors 不重复

先完成浙江一省（1 省 + 11 地级）产出可核对样例，用户确认口味后再铺开。

### 阶段 3：训练与体验 ⏳ 待开始

- 记忆卡片（替代现有 11px 底部小字）
- 邻接题 `neighbor-recall`
- **输入型默写题**（拼音模糊匹配判定）—— 4 选 1 会让蒙对也算记住，
  这是记忆效率的质变
- 跨省混合池（README 第 7-8 周承诺过，代码里尚未实现）
- 学习目标可配置（`progress.ts:556,578` 与 `ProgressView.tsx:125` 仍是硬编码）
- 首次引导 + 学习路线视图
- 地图拖拽平移 + 悬停浮层（`AtlasMap.tsx:247` 目前只有 0.8–1.8 缩放，不能平移）
- 查阅页、深色模式、字号档位、记忆留存曲线

### 阶段 4：美国线接入 ⏳ 待开始

- `us-atlas` 的 `counties-10m.json`：州 + 县几何，**原生共享弧，邻接精确**
- SimpleMaps `uscities.csv`：城市与人口（`county_fips/state_id/population/lat/lng` 齐全）
- 美国县名五大来源课程内容（人名 / 印第安部落 / 地理特征 / 英文郡名 / 方位词），
  可把 3141 条的边际成本压低

## 内容层的现状缺口（阶段 2 的核心痛点）

- 地级单位讲解：仅 15 / 333（4.5%），省级连 note 字段都没有
- 车牌新发状态：331 / 348 为 `unknown`
- 车牌来源可信度：318 / 348 为 `dataset`

即 95% 的车牌码「新发状态待核验」。这是主战场里最大的缺口。

## 已知数据缺口（须显式保留，不得掩盖）

- 桂 H 停止新增：缺桂林公安原始通告，按历史参考、状态未知展示
- 新 D / 新 F 的伊犁地域细分：登记机关代码可核，地域解释仍缺当地公安原始页面
- 三沙琼 C：仅作参考，不进入车牌训练

## 环境备忘

- Node v22.22.2（README 原要求 Node 24，实测 22 满足）
- playwright-core 1.62.1 自带版本号与本机已装浏览器（1228/1248）不一致，
  `verify-file-protocol.mjs` 已显式在缓存目录里挑选可用的完整 Chromium
- macOS 上装的是 Google Chrome for Testing（arm64）
