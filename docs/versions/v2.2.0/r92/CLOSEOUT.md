# Tally v2.2.0 R9.2.6 全局验收

**R9.2.1 至 R9.2.6 工程范围全部验收通过，R9.2 收官。** 截至本次复核，未关闭的产品问题 P0/P1/P2 为 0/0/0。PR #785 保持草稿，未合并，未签发 v2.2.0 发布资格。

## R9.2.6 独立增量结论

复核 [ab6cd47](https://github.com/kaicreator-mm/tally/commit/ab6cd4730bb2abf8e237dd044d0f8233636d4d3f)，树 09be1fc90a3229be5054adc3525de1d063f7049f。自 07d3064 起的 7788a66 和 ab6cd47 仅修改文档与证据。apps、packages、scripts 与 6e89039 一致，tests 与 07d3064 一致。本次收官新增核验脚本与回归，不改变产品。沿用相同生产源码上的全局验收结果。

- 独立核对 Windows 最终回执的九项 Git 对象摘要、六张截图及尺寸、三个系统缩放档、阶段状态重置和八个派发请求的项目、版本、阶段、任务标识。原生报告记录每档四次 Q 节点打开和一次切换后的 IT 打开，共 15 次，均无误派发和重读。软件旅程的八次主动派发单独计数。
- 核对失败记录。原生 0.314 CSS 像素取整差异在一像素容差内。该容差只用于几何位置，未放宽打开次数、追踪时机和派发断言。按截图复核了长标签、滚动范围和横纵布局。原生临时驱动未归档，结论依据 Windows 回执与独立 Linux 复验。
- 独立 Linux Chromium 复验覆盖 390/1280 两档宽度、1/1.25/1.5 模拟设备像素比、横纵布局及 Q1/Q2/Q3/QA。48 次鼠标按住期间卡片位置、已打开任务和追踪状态均不改变，松开后每次只打开目标完整键，派发和重新读取均为零。以卡片边界核验布局，避免把按钮按下时 CSS 自带的 1px 位移误作布局变化。
- 远端 CI 尚无提交状态，讲述人朗读内容、线上训练和生产部署未验证。保留主包体积提醒及两份历史日志缺失。验收只覆盖上述工程范围。

## 评审范围

[草稿 #785](https://github.com/kaicreator-mm/tally/pull/785) 指向 #782 的 d23f079。独立复核提交 [e3d31fe](https://github.com/kaicreator-mm/tally/commit/e3d31fed9bcbd1fe805c9aba90aa12c60b72988c)，树 8513f96b568330eeb24bc7b64bfbd2c23282b72a。对比 Windows 验证的 1e99ccfd8ea759a3d339fbe354229555c8a3b30d，apps、packages、scripts 三棵子树完全一致。a29a8cf 补测试和证据，e3d31fe 记录传输恢复。R9.2.6 [修复源码](https://github.com/kaicreator-mm/tally/commit/6e89039a072ccd23104363293f8de930d4b0d3cf) 树 2516346ae740ed1ced29cc45cdedd0442c366cd8。生产差异限于 DagCanvas.tsx。后续记录不改变生产源码。

## 全局旅程发现与修复

1. 搜索 D1 会同时返回依赖它的 IT。原测试在整个列表中查找执行按钮，严格定位失败。改为在指定任务行内操作并逐次断言 dispatch 的完整 TaskKey。保留依赖检索行为。
2. 验证阶段 Q1 首次点击时依赖栏展开但未进入任务。焦点事件先于点击，提前改变布局可能移动目标。子按钮的指针操作改在 click 后更新追踪，键盘可见焦点和卡片导航仍即时更新。新增窄屏按住、等待两帧、松开回归。夹具先用 hover 让 Playwright 稳定滚动并检查真实焦点，避免依赖瞬时 CSS 状态。
3. Linux 复跑 W04 及 16 组 DAG 矩阵通过。受控模型与校验器、独立 owner/reviewer 会话完成 PRD、ARCH、D1、IT、Q1、Q2、Q3、QA 八次派发，生成候选、验收、创建运维项目通过。Windows 旧回执不覆盖此指针修复。

## R9.2.5 独立增量审核

- 检查授权顺序和数据流。Host 读取先验证当前项目和版本，搜索 SQL 按账户授权过滤，排除当前版本与未验收候选。索引只含元数据，请求结束关闭。撤权后新查询没有旧命中，清单读取拒绝。选择行只定位输入来源，写入仍由 Host 校验。
- 检查新增跨版本夹具、篡改正文拒绝、短中文、缅文、Unicode 规范化、字面符号、50 项返回上限和最近 1000 项检索窗口。数据集、报告、软件、模型、配方、里程碑六种清单使用受控行验证，另用安装版下载 FIT 成果核验真实文件。模型摘要只覆盖引用。
- 独立回读 [Windows 证据](R925_LOCAL_VALIDATION.md)，复算每档 8 个样本。10、100、1000 项搜索中位数分别为 6.113、33.844、222.818 ms。1000 项最慢 286.978 ms。同步创建内存索引会占用 Host 事件循环，保持显式提交查询。扩大上限前需测多用户并发和撤权后的缓存失效。
- Windows 已验证中文和空格路径、安装目录只读、拒绝只读数据目录、重启、偏好及 FTS5。当前复核没有重新执行 Windows ACL。task-check 日志显示三个未定义任务均跳过，不能作为类型与测试通过的依据。

## 全局复验

| 范围 | 结果 |
|---|---|
| 组件来源 | Web R10.7 的 104 个描述符和 Host R10.8 的 9 个上游模块各重复导入，工作树无差异。目录数不代表实际调用数。 |
| 实际复用 | 表格与列表、Graph 分层、Progress、字段校验、Localization、Document、Config 和存储、Record、Search、Artifact。业务写入、权限、执行与取消仍归 Host。 |
| 自动化 | Linux Node 24.24.0，Web 183/183，Node 54/54、C08 23/23，均无跳过。Node 包含 Windows 新增用例在 Linux 上的复验，未与历史重复计数。 |
| 生产包 | Vite 主包 689.21 kB，gzip 237.38 kB，体积提示保留。runtime-gate 无发现。生产路由模拟 HTTP 通过。 |
| 交互 | Chromium 131，指针修复前 390 和 1280 像素各跑中文浅色与英文深色。覆盖表单、项目、版本、交接键盘操作、五阶段窄屏标签。修复后 R8 的 1280/390、W04、C08 与软件全程均复验通过。 |
| 安装 | 全新安装通过工作台、项目版本、偏好、FIT 校验清单与选择、模型引用、软件 QA 至运维项目、重复接续和重启。Linux 使用 30 秒操作及断言等待，Windows 回执为默认等待。 |

## 历史证据范围

R9.2.6 之前的四份 SHA256SUMS 共登记 48 项。46 项按 Git 原始字节校验通过。R9.2.3 的 r8-windows-before.log 与 r8-windows-after.log 未入库，匹配仓库 *.log 忽略规则。保留原始摘要，移除失效链接。Windows 结论引用同期回执，不能称为已核对这两份原始日志。R9.2.5 自身 5/5 齐全。新增 R9.2.6 九项全部可验，累计 55/57 项。核验脚本分开检查两批记录并报告两个历史缺项，后续产品子树变化需要重新验收。

## 复验入口

在完整 Git 检出根目录执行。设置 CHROMIUM_PATH，安装 Python Playwright、rclone 及锁定依赖。Linux Chromium 在默认图形配置下两次额外探测无输出，R8 和软件 UI 改用禁用 GPU 和软件光栅化的浏览器启动包装器。只采信实际结束的运行。复核旧 Windows 资料使用 Git 对象，避免检出时转换换行符。

```sh
node tests/v220/journeys/r92/verify-evidence.mjs
python tests/v220/journeys/r92/pointer.py
node scripts/v220/import-elements-r107.mjs ../domain-elements
node scripts/v220/import-host-r108.mjs ../domain-elements
git diff --exit-code -- apps
npm --prefix apps/tally-web test
apps/tally-web/node_modules/.bin/tsc -p apps/tally-web
apps/tally-host/node_modules/.bin/tsc -p apps/tally-host
node --test --test-concurrency=2 'tests/v220/nodes/{R91,W02,W03,W04,W07,W10,R8}/*.test.mjs' tests/v220/nodes/I01/cases.test.mjs tests/v220/nodes/I01/version-record.test.mjs
npm --prefix apps/tally-web run build -- --manifest
node scripts/v220/runtime-gate.mjs --web-dist apps/tally-web/dist
python tests/v220/nodes/R9/production.py
python tests/v220/journeys/r92/interaction.py
python tests/v220/nodes/R8/browser.py
python tests/v220/nodes/W04/browser.py
python tests/v220/nodes/W04/dag_matrix.py
node --test 'tests/v220/nodes/R81/C08/*.test.mjs'
node tests/v220/nodes/R91/chat.mjs --software
R91_EXPECT_MS=30000 R91_ACTION_MS=30000 python tests/v220/nodes/R91/installed.py
```

## R9.2.6 Windows 最终回执

[Windows 最终增量复验](R926_LOCAL_VALIDATION.md) 已通过。三档真实系统缩放下 Q1/Q2/Q3/QA 的按住期间依赖栏均不提前展开，松开后仅打开一次完整 TaskKey；横纵布局、长中英文、Tab/Shift+Tab/方向键、键盘高亮和阶段状态隔离通过，未发生误执行或重复派发。W04、16 组 DAG 矩阵、受控八任务软件旅程、C08 2/2 与历史证据核验均退出 0。P0/P1/P2=0/0/0，本轮生产修复为零。R9.2.3 两份原始临时日志目录已不存在，记录 NOT_AVAILABLE，未补造。
