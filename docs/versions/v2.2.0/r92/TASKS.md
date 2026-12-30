# R9.2.4 任务、执行与依赖图

基于 #785 的 1543303，保留 [Windows R9.2.3 回执](R923_LOCAL_VALIDATION.md) 与 [Windows R9.2.4 定向验证](R924_LOCAL_VALIDATION.md)。实测源码 [39215e6](https://github.com/kaicreator-mm/tally/commit/39215e65e2f1d7431841dff1151737144d2b8785)，树 9823e58f61e3d3fc14f826acaa9cbd2e54e261b0。草稿未合并。

## 交互约定

| 场景 | 行为 |
|---|---|
| 任务 | 可检索状态、直接依赖和后继。进行中或已暂停包含启动、暂停及取消请求。筛选时显示列表，清除后恢复视图和搜索焦点。 |
| 依赖图 | 阶段和接续页共享 DagCanvas。可切换横纵布局、定位任务、用方向键移动卡片焦点。实线标出当前节点，虚线标出相邻节点。通过前置和后继按钮沿真实边跳转。方向键只作空间移动。 |
| 执行 | 等待 Host 确认时锁定执行操作。请求失败或响应丢失后只允许刷新状态，不自动重发。完成状态、权限和取消确认仍由 Host 决定。 |
| 执行记录 | 日志、提交、上下文和制品按当前页过滤。切换尝试或标签隔离结果。下一页失败保留当前页并按原游标重试。预览继续检查授权、摘要及过期时间。 |

固定 [domain-elements R10.7](https://github.com/kaicreator-mm/domain-elements/commit/7901d1d765310d78b94c4691b84f06d847528616)，目录 104 项。导入时检查已有 validateDag 源码一致，采用 ui.graph.layeredLayout 和 mountProgress。保留 Tally 双语节点、主题、FilterBar 和执行端口。没有引入第二套执行器或更改 Host。模型、数据集和媒体新增描述符可查，不代表已接入运行能力。

## 复验

按 [README](README.md) 设置 CHROMIUM_PATH 并安装依赖。根目录执行以下命令。

```sh
node scripts/v220/import-elements-r107.mjs ../domain-elements
node --test 'tests/v220/nodes/{W04,W07,R8}/*.test.mjs'
node --test 'tests/v220/nodes/R81/C08/*.test.mjs'
python tests/v220/nodes/W04/browser.py
python tests/v220/nodes/W04/dag_matrix.py
python tests/v220/nodes/W07/browser.py
python tests/v220/nodes/R8/browser.py
python tests/v220/nodes/R91/installed.py
```

Linux Chromium 下 Web 183/183、任务与资源 11/11、接续 C08 23/23 通过。C08 在目录标题与任务搜索文案、匹配字段最后修订前运行，接续代码未再变更。W04 覆盖 390 像素导航和执行响应丢失后仅重读，W07 覆盖页内过滤和读取失败恢复，R8 覆盖 390/1280。安装版覆盖目录版本、104 项计数、工作台、软件 QA、模型引用及 FIT 重启接续。类型、构建与运行时检查通过。主包 686.19 kB，gzip 236.24 kB，保留体积警告。

经验记录：浏览器夹具统一通过 esbuild JS API 构建。W07 原来按普通按钮查找资源标签，已按实际 tab 语义定位。目录标题和条目数分别断言，防止快照升级后标题过期。Windows 原生输入、缩放、对比主题与讲述人需单独记录。未做线上执行器实测。
