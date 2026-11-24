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
