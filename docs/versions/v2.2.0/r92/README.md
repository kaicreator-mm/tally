# Tally v2.2.0 · R9.2 组件复用与交互一致性

**工程范围已收官，PR #785 保持草稿。**

[R9.2.6 独立审核与最终验收](CLOSEOUT.md) · [R9.2.6 Windows 最终增量复验](R926_LOCAL_VALIDATION.md) · [R9.2.5 Windows 本地验证](R925_LOCAL_VALIDATION.md)

[R9.2.5 Host 组件与 R9.2.4 增量复核](HOST.md)

[R9.2.4 任务、执行与依赖图](TASKS.md) · [R9.2.4 Windows 本地定向验证](R924_LOCAL_VALIDATION.md)

[R9.2.3 工作台、项目、版本与配置](WORKSPACE.md) · [R9.2.3 Windows 本地定向验证](R923_LOCAL_VALIDATION.md) · [R9.2.2 交互约定、复验与后续范围](INTERACTION.md) · [R9.2.2 Windows 本地定向 UX 验证](R922_LOCAL_VALIDATION.md) · [草稿 PR #785](https://github.com/kaicreator-mm/tally/pull/785)

当前 #785 的目标分支为 #782 的 R9.1，覆盖 Web、Host、打包与回归。以下首批记录仅描述 R9.2.1。

首批基线为 R9.1 `2adde8ac717ce6753e2dccc721056544c5afb410`。首批只修改 Web、导入工具和回归测试。R9.1 的取消复验和版本裁决仍独立进行。

## 组件来源与边界

首批固定 [domain-elements R10.5](https://github.com/kaicreator-mm/domain-elements/commit/9dafa58caf7beb205658f4fc600666b855f582d6)，从 Git 对象提取 CLI index 和 R10 groups。建立一对一映射并拒绝重复、缺失或未归类的入口。目录只读，展示 98 个入口的分类、可用环境、输入输出、影响范围和导入路径。旧 14 项检索及项目组件锁保持不变。

| 入口 | 使用场景 | 限制 |
|---|---|---|
| Schema | 研究指标按行检查配对数字，定位首个无效位置 | 保留 Host 的最终计算和裁决，逐组检查避免限制合法长列表 |
| Progress | 五阶段表单的保存等待状态 | Host 未提供写入取消时不提供取消按钮，不推测百分比 |
| Lifecycle | 通过 Progress 注册与清理 DOM | React 按项目、版本和阶段切换实例，避免反馈跨作用域 |

浏览器只携带需要的五个模块，保留上游实现，仅将 Progress 的包导入改为本地 fields 相对路径。摘要位于 `apps/tally-web/src/elements/r105/pin.json`。目录在展开后加载。Storage、Record、Config 的授权、数据迁移与冲突策略需要各自验证，本轮未替换 Host 存储或用户设置。

## 交互约定

五阶段导航保留当前项目与版本，标明当前步骤。保存中禁用重复提交，失败时保留输入。需求区分目标和验收条件，方案列明依赖，执行展示缺失数据集的修正入口，验证与成果沿用相同的筛选和清空方式。候选与已交付成果仍分开。下游部署、运维通过成果创建独立项目。

## 复验

在仓库根目录运行，首行仅在需要重建快照时使用。将路径替换为包含固定提交的上游仓库。

```sh
node scripts/v220/import-elements-r107.mjs ../domain-elements
npm --prefix apps/tally-web test
apps/tally-web/node_modules/.bin/tsc --noEmit -p apps/tally-web/tsconfig.json
npm --prefix apps/tally-web run build -- --manifest
node scripts/v220/runtime-gate.mjs --web-dist apps/tally-web/dist
python tests/v220/nodes/R91/installed.py
node tests/v220/nodes/R91/chat.mjs --software
```

浏览器检查需要 Python Playwright 和 CHROMIUM_PATH。staged 安装版使用独立临时数据库。软件测试使用受控模型与校验器。涵盖小屏布局、目录筛选、无效数据焦点、负结果、成果消费、重启和后续项目。没有执行真实训练或部署。

## 经验

只读取各包 elements.json 会遗漏 55 个可复用入口，完整来源应为 CLI 描述符索引。首次构建使用了非标准包元数据字段，生产检查拒绝打包。已恢复使用标准 package 字段，保留原运行时检查。Vite 主包大小警告保留。

## 首批实测

Linux / Node 24.24.0 / Chromium 131。重复导入无差异。Web 180/180 通过，TypeScript、生产构建及 dist 运行时检查通过。目录按需加载的独立 JS 为 36.36 kB，gzip 5.48 kB。安装版三条旅程及软件五阶段 UI 通过。390 像素检查覆盖需求和组件目录，桌面检查覆盖 1024 至 1920 像素。未对全部页面进行移动端或双语视觉验收。
