# 交接文档落地说明（2b-3 之后）

> 交接对象：`HANDOFF_TO_DS4.1.md`（写于 2b-3 开工前）
> 本文说明：交接文档与仓库现状的差异、本次实际执行了什么、产出物在哪、以及仍需人工决策的事项。

---

## 一、先说清差异：交接文档写的不是仓库现在的样子

| 交接文档的说法 | 仓库实际情况 | 本次处理 |
|---|---|---|
| 「当前任务：2b-3 山东 18 + 福建 9，共 27 个新单位待补内容」 | **2b-3 已完成**：山东 16 地级市 + 荣成市（县级市）= 17，福建 1 省级 + 9 地级市 = 10，合计 **27 条全部 verified**，门禁全绿 | 不重做。成果见 `docs/2b-3-shandong-fujian-report.md` |
| 文件结构 `data/regions.json`、`data/content.json`、`data/vehicles.json` | 实际是 `src/data/regions.generated.json`、`src/data/counties.generated.json`、`src/data/content/*.json`（按省分文件）；车牌数据在 regions 的 `plateAssignments` 里 | 按仓库实际结构执行 |
| 审计脚本 `audit-assertions.mjs` / `audit-neighbors.mjs` / `audit-sources.mjs` / `audit-completeness.mjs` | 实际是 `scripts/audit-claims.mjs`（断言覆盖）、`scripts/claim-support-map.mjs` + `scripts/claim-support-map-batch.mjs`（逐句支撑）、`scripts/symmetry-report-batch.mjs`（跨省对称）、`scripts/verify-sources.mjs`（浏览器核验） | 复用既有脚本，不新造一套 |
| 候选来源类型含「维基百科（备用）」 | 与项目铁律冲突：**不用维基/百科给 verified 段落做来源** | 未采用 |
| 「不要派生子代理」 | 2b-3 我用了两个子代理只做来源发现（内容由我写、门禁全绿、已如实写入 2b-3 报告） | **本次 follow-up 全程单会话完成，未派子代理** |
| 遗留待办「2b-2 的 2 个缺由来市」 | **属实**：合肥（340100）、宿州（341300）的 `etymology` 一直为空 | 本次已补齐，见第三节 |
| 「前置源页可达性检查」脚本 | 尚不存在 | 本次新建，见第二节 |

---

## 二、任务一：源页可达性前置检查

### 产出物

| 文件 | 说明 |
|---|---|
| `scripts/check-source-accessibility.mjs` | 新增脚本（未改动任何门禁脚本） |
| `docs/source-accessibility-report-2b3.json` | 2b-3 的 27 个单位、63 个已用来源的可达性报告 |
| `docs/source-accessibility-report-2b4.json` | 2b-4 前置预检：河北 11 + 山西 11 + 河南 17 = 39 个市府候选 |
| `work/source-check.log`、`work/issues.json`、`work/source-accessibility-cache.json` | 逐条日志、问题清单、探测缓存（`work/` 不入库） |

### 脚本能力（对应交接文档第三节）

1. 候选清单两种来源：`--candidates <TSV 文件>`（`名称<TAB>URL`，同名可多行）或 `--from-content <内容文件,...>`（直接用内容库已记录的来源 URL）。
2. 每个候选先试 https 再试 http，超时 10 秒、桌面 UA、跟随重定向、并发 5。
3. 输出四分类 + details，字段与交接文档给的结构一致（`accessible` / `needsHttpFallback` / `needsAlternative` / `timeout` / `details{url,status,protocol,responseTime}`）。
4. 缓存到 `work/source-accessibility-cache.json`，重复运行不重复探测，`--force` 重探。
5. 额外加了一个 `--browser` 开关：用真实浏览器（与 `verify-sources.mjs` 同款 Chromium）复核，输出 `falsePositives`（HTTP 说可用、浏览器实际渲染不出正文）。
6. 不可达/超时的条目自动写进 `work/issues.json`，供人工决策。

### 运行结果

| 批次 | 候选 | https 直通 | 仅 http | 需替代源 | 超时 | 浏览器假阳性 |
|---|---|---|---|---|---|---|
| 2b-3（已交付的 27 个单位、63 个来源） | 63 | 62 | 1 | 0 | 0 | 0 |
| 2b-4（冀晋豫 39 个市府候选） | 39 | 34 | 4 | 1（唐山市） | 0 | 未跑浏览器档 |

2b-4 的 39 个候选**不是我编的域名**，而是直接从三省省政府官网自己的「地市链接 / 各市动态 / 页脚」栏目里提取的官方链接（`hebei.gov.cn` 的部门及地市链接页、`shanxi.gov.cn/xxbs/gsdt/`、`henan.gov.cn` 首页页脚）。

### 两条方法论结论（比分类结果更重要）

1. **HTTP 200 ≠ 页面上有正文。** 市政府门户大量使用 `col/colXXXX` 异步加载栏目，纯 HTTP 拿回来的是空壳，搜索引擎反而能索引到渲染后的内容——这正是本项目坚持用浏览器核验的原因。所以「可达」只应作为前置筛选，**能不能当来源必须以浏览器渲染为准**。脚本因此保留 `--browser` 复核，并单列 `falsePositives`。
2. **HTTP 探测也会假阴性。** 福州 `www.fuzhou.gov.cn` 的 https URL 在 Node fetch 下握手失败、http 回落成功，被脚本判成 `needsHttpFallback`；但浏览器渲染 https 完全正常（`verify-sources` 139/139 通过）。**「仅 http 可用」≠「浏览器打不开」**，这条分类只能当作提示。

### 唐山市：需要人工另找源

- `www.tangshan.gov.cn` 整站对本机 **405 / 412**（http、https、政务公开子路径都一样）。
- 下辖的迁安、遵化、滦州等县级市站点连接被重置；只有 **玉田县 `https://www.yutian.gov.cn/`** 可用。
- 建议 2b-4 优先找：河北省情网 / 河北省政府驻唐山机构的官方页 / 唐山市地方志办独立域名。**不建议用县级页面代表地级市**。

---

## 三、任务二：补齐合肥、宿州的「由来」

两市的市级官网此刻对本机均不可达，因此改用**省级厅局官网**上同样权威、且能正常渲染的中文页面：

| 城市 | 主站状况 | 实际采用的来源 | 关键原文 |
|---|---|---|---|
| 合肥市 | `www.hefei.gov.cn` 全站 **521**（投资促进局、政务服务子站同样 521） | **安徽省水利厅**「东南西北话淝河」`https://slt.ah.gov.cn/xwzx/mtgz/29482371.html` | 「东淝河与南淝河在逍遥津汇合，称合肥，安徽省会……合肥之名，最早出现在司马迁的《史记·货殖列传》中。秦汉之交，合肥正式建立"合肥县"，属九江郡……明清时为庐州府治，故又别称为"庐州"。」 |
| 宿州市 | `www.ahsz.gov.cn`、`ct.ahsz.gov.cn`、`www.szyq.gov.cn` 全部 **405** | **安徽省水利厅**「宿州：千年运河流新韵」`https://slt.ah.gov.cn/xwzx/mtgz/122600281.html` | 「唐元和四年（公元809年），为保漕运，析徐州符离县、蕲县和泗州虹县设立宿州。」 |

写入的正文：

- 合肥：`「合肥」之名最早见于司马迁《史记·货殖列传》；秦汉之交置「合肥县」属九江郡；明清时为庐州府治，故别称「庐州」`
- 宿州：`唐元和四年（公元809年），为保漕运，析徐州符离县、蕲县和泗州虹县设立宿州；通济渠开通后，埇桥渐为运河沿线重要关津与商埠`

两点说明：

- 安徽省人民政府 PDF（`ah.gov.cn/.../hf.pdf`）里也有合肥得名，但 **PDF 不能作为可核验来源**，未采用。
- 合肥市政府自己的「魅力合肥·历史沿革」页（`hefei.gov.cn/mlhf/rwhf/lzfh1/111787966.html`）写得更完整，但整站 521 打不开；等该站恢复后可以把水利厅这一条换成它。

---

## 四、门禁输出（补由来后重跑）

```
$ npm run check:data
{"ok":true,"summary":{"total":333,"地级市":293,"盟":3,"自治州":30,"地区":7,"counties":2814,"countyIsolated":6},...}

$ npm run check:content
{ "ok": true, "revision": "zj-2026-11-25", "entries": 71, "checked": 71, "provinces": 6,
  "landmarks": 266, "anchors": 326, "sources": 139 }

$ npm run build
dist/index.html  10,242.13 kB │ gzip: 3,019.08 kB
✓ built in 1.67s

$ npm run lint
（0 warning）

$ npm run test:sources
来源核验：139/139 个来源通过

$ node scripts/audit-claims.mjs anhui-shanghai.json
{ "totals": { "cited": 239, "gap": 0, "absent": 0 } }   （18 条全部「已引用」）

$ node scripts/claim-support-map-batch.mjs anhui-shanghai.json
正文句子共 159 句；全部有来源片段支撑 159 句；无支撑 0 句
```

---

## 五、仍需你决定

1. **2b-4 的执行策略**：建议沿用「HTTP 预筛 + 浏览器复核」双轨（`scripts/check-source-accessibility.mjs --candidates ... --browser`），河北/山西/河南 39 个市里只有唐山需要人工找源，其余 38 个市府 https 可用。
2. **山东 7 个市主站仍只有 http 可用**（枣庄/东营/日照/聊城/菏泽/滨州/荣成），本批用的是山东省政协网「市县」资料库；2b-4 若遇到同类情况，可直接沿用这一条路径（省政协网覆盖全部 16 市，https 正常）。
3. **浙江 59 句、江苏 50 句的遗留缺口**是否安排回头按本批严格规则复核（会改动既有内容）。
4. **合肥/宿州的由来**：现在用的是省水利厅页面；等两市的市级站点恢复后，是否换成市政府原页（内容更完整）。
5. 交接文档提到的「车牌数据 95% 待核」「县级 2800 条」两件遗留，与本批无交集，未处理。
