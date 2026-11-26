# 关键数据摘要

> 项目：经纬记　|　仓库：`/Users/fengzhao/WorkBuddy/2026-11-24-15-00-20/geography-memo`
> 数据采集时间：2026-11-27　|　全部数字由仓库现有文件实跑统计得出，未做估算

---

## 一、行政区划数据

- **省级**：34 个（已完成基础数据）
  - 类型分布：直辖市 4（京、津、沪、渝）、特别行政区 3（港、澳、台）、省 23、自治区 5
- **地级**：333 个（已完成基础数据）
  - 类型分布：地级市 293、盟 3、自治州 30、地区 7
- **县级**：2814 个（已完成基础数据）
- **特殊区（specialRegions）**：39 个
- **地图 ID**：372 个
- **县级孤立节点**：6 个（无县级邻接，属正常地理事实）
- **县级平均邻接数**：5.61

### 拓扑与几何

| 项目 | 状态 |
|---|---|
| 县级几何 | ✅ 2814 条（`src/data/county-geometry.generated.json`，7.1 MB） |
| 县级拓扑 | ✅ 全国共享弧（`build-cn-topology.mjs` + `topojson-server`） |
| 跨市邻接 | ✅ 支持（直辖市区亦纳入） |
| GeoJSON 环方向 | ✅ 已修正为 d3-geo 外环顺时针约定 |
| TopoJSON 负 arc 索引 | ✅ 已按 `-arc-1` 处理 |

## 二、邻接关系

- **状态**：已精确完成（所有 333 个地级与 2814 个县级的 `neighbors` 字段均已填充）
- **验证**：门禁在 2b-1 有效拦截过错误（苏州—常州并不接壤，宜兴位于两者之间）；`npm run check:data` 每次都复验邻接与孤立节点
- **跨省对称性**：42 组结构化跨省锚点，方向全部严格互反或容差内（1 扇区）；另有 21 条「仅文字」锚点待对方批次回填

## 三、内容库状态

| 阶段 | 省份 | 条目数 | 状态 |
|------|------|--------|------|
| 2a | 浙江 | 12 | ✅ verified |
| 2b-1 | 江苏 | 14 | ✅ verified |
| 2b-2 | 安徽 + 上海 | 18 | ✅ verified（含整批返工） |
| 2b-3 | 山东 + 福建 | 27 | ✅ verified |
| 交接落地 | 补齐合肥、宿州「由来」 | 2 | ✅ verified |
| **合计** | **6 个省级单位** | **71** | **✅ 全部 verified，pending 0** |

### 层级分布

| 层级 | 已建 | 总数 | 覆盖率 |
|------|------|------|--------|
| 省级条目 | 5 | 34 | 14.7% |
| 地级条目 | 65 | 333 | **19.5%** |
| 县级条目 | 1 | 2814 | 0.04% |

省级条目为：浙江省、江苏省、安徽省、上海市、福建省。**山东省没有省级条目**（官方站 https 不可用，见「已知缺口」）。

### 内容库文件

| 文件 | 条目 | revision |
|------|------|----------|
| `src/data/content/zhejiang.json` | 12 | zj-2026-11-25 |
| `src/data/content/jiangsu.json` | 14 | js-2026-11-25 |
| `src/data/content/anhui-shanghai.json` | 18 | ah-sh-2026-11-26 |
| `src/data/content/shandong.json` | 17 | sd-2026-11-26 |
| `src/data/content/fujian.json` | 10 | fj-2026-11-26 |

### 内容维度总量

| 维度 | 数量 |
|------|------|
| 条目 | 71 |
| 官方来源 | 139 |
| 来源原文片段（keywords） | 640 |
| 锚点 anchors | 326 |
| 地标 landmarks | 266 |
| mentions | 784 |

### 质量核验

| 检查 | 结果 |
|------|------|
| 来源浏览器逐句核验 | **139 / 139 通过** |
| 正文断言覆盖审计 | **239 条断言，0 缺口** |
| 逐句支撑映射 | **159 / 159 句有支撑，0 无支撑** |
| 源页可达性（2b-3 的 27 个单位 / 63 个来源） | 26 https 直通 / 1 仅 http / 0 需替代 / 0 浏览器假阳性 |

## 四、车牌数据

- **车牌分配总数**：348（`src/data/plate-codes.csv` 原始表 377 行含表头）
- **newIssueStatus = unknown**：331 / 348（**≈95% 待核验**）
- **confidence = dataset**：318 / 348
- **confidence = official**：16，**credible-secondary**：13，**reference**：1
- **primaryPlate 缺失**：0
- 已知保留缺口：桂 H 停止新增（缺桂林公安原始通告）；新 D / 新 F 的伊犁地域细分缺当地公安原始页面；三沙琼 C 仅作参考、不进入车牌训练

## 五、质量门禁脚本

| 脚本 | 状态 | 作用 |
|------|------|------|
| `scripts/check-data.mjs` | ✅ 已定型 | 区划数据完整性、数量、邻接、孤立、车牌合法性 |
| `scripts/check-content.mjs` | ✅ 已定型 | 内容覆盖、来源合规（**强制 https**）、邻接一致性、方位、mentions、长度去重 |
| `scripts/verify-sources.mjs` | ✅ 已定型 | 真实浏览器逐句核对 keywords |
| `scripts/verify-content.mjs` | ✅ 已定型 | 内容运行时校验 |
| `scripts/audit-claims.mjs` | ✅ 已定型 | 正文断言与来源正文覆盖审计 |
| `scripts/claim-support-map-batch.mjs` | ✅ 已定型 | 逐句支撑映射 |
| `scripts/symmetry-report-batch.mjs` | ✅ 已定型 | 跨省对称性 + 待回填清单 |
| `scripts/check-source-accessibility.mjs` | ✅ 已定型 | 源页可达性前置检查（HTTP 预筛 + `--browser` 复核） |
| `scripts/check-keywords.mjs` | ✅ 已定型 | 本地按缓存秒级核关键词 |
| `scripts/anchor-directions.mjs` | ✅ 已定型 | 拓扑邻接 + 实测方位 |
| `scripts/fetch-urls.mjs` | ✅ 已定型 | 渲染抓取并缓存来源正文 |
| `scripts/verify-file-protocol.mjs` | ✅ 已定型 | file:// 下完整功能验证 |
| `scripts/verify-modes.mjs` | ✅ 已定型 | 训练模式验证 |
| `scripts/verify-county.mjs` | ✅ 已定型 | 县级数据校验 |

> 任务书模板里列的 `audit-assertions.mjs` / `audit-neighbors.mjs` / `audit-sources.mjs` / `audit-completeness.mjs` **在仓库中不存在**，其职能已由上表脚本承担，勿重复创建。

### 一键全量门禁

```
npm run verify
= check:data → check:content → test → lint → build
  → test:file-protocol → test:modes → test:content → test:sources
```

### 最近一次实测输出

```
check:data    → {"ok":true,"total":333,"counties":2814,"countyIsolated":6,"countyAverageNeighbors":5.61}
check:content → {"ok":true,"entries":71,"checked":71,"provinces":6,"landmarks":266,"anchors":326,"sources":139}
build         → dist/index.html 10,242.13 kB ✓
lint          → 0 warning
test:sources  → 139/139 个来源通过
```

## 六、工程与环境

- **Node**：v22.22.2（README 原要求 Node 24，实测 22 满足）
- **构建**：Vite + React + TypeScript，`tsc -b && vite build`
- **交付物**：`dist/index.html` 单文件 10.2 MB，`file://` 下可完整运行
- **浏览器内核**：本机 `ms-playwright` 缓存中的 Google Chrome for Testing (arm64)
  - 注意：`playwright-core` 自带版本号与本机已装浏览器（1228/1248）不一致，`verify-file-protocol.mjs` 已显式在缓存目录里挑选可用的完整 Chromium
- **平台**：macOS 优先，Windows 保留兼容（有 `.ps1` 脚本）
- **Git**：15 个提交，HEAD `cbc9dbd`（2026-11-26），工作区干净

## 七、已知缺口（须显式保留，不得掩盖）

1. **山东省省级卡片缺位**——省情官方站（省政府 www/m.、省文旅厅、省统计局、济南市长清区）在真实浏览器下 https 全部不可用（`ERR_SSL_VERSION_OR_CIPHER_MISMATCH` / `ERR_CERT_COMMON_NAME_INVALID` / `ERR_CONNECTION_CLOSED`），http 可用但门禁只认 https；宁缺毋滥，故只建 16 张市级卡片。
2. **21 条跨省仅文字锚点待回填**（2b-3 遗留，涉及江西、广东两批）。
3. **江苏→山东省的跨省锚点长期单向**（因山东省无省级条目）。
4. **浙江 59 句、江苏 50 句**在 2b-3 严格规则下有遗留缺口，尚未回头复核。
5. **福建省级地标与市级地标字面重名**，与「一个地标只在一张卡片」冲突，待裁决。
6. **枣庄、东营没有「专名来历」**——官方可核验页里确实没有字面来源。
7. **`Content.status` 只到条目级**，无法表达段落级 pending。
8. **图谱页 `src/views/AtlasView.tsx:103` 拦截直辖市**，点「上海市」无反应（训练页数据正常）。
9. **`build-regions.mjs` 的 `contentRevision` 仍是旧的 `zj-2026-11-25`**。
10. **车牌 ≈95% 待核验**（331/348 unknown）。
11. **县级内容近乎空白**（2814 个县级单位仅荣成市 1 条）。
