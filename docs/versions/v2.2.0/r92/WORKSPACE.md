# R9.2.3 工作台、项目、版本与配置

基于 #785 的 bfb33b9，保留 R9.2.2 Windows 窄屏修复。实测源码 [22f08ed](https://github.com/kaicreator-mm/tally/commit/22f08edb6d69845e77a7f33a62659d18fbf4cdf0)，树 1be1d06d30851d23a64b98bfb45ec0816ec79792。后续文档提交不影响实测源码。

## 用户操作与范围

| 页面 | 操作 | 数据边界 |
|---|---|---|
| 工作台 | 查看本页任务、等待和失败数，按日期和时区核对范围，Esc 收起日期，读取失败可重试 | 保留阶段上下文，本页数字不推断全库总数 |
| 项目 | 从概览筛出未绑定仓库或暂无版本的项目，再搜索排序 | 重置分类、关键词、排序和页码，焦点回到搜索框 |
| 版本 | 按有无目标筛选，提示已选版本，查看计划、跳过记录和快照，按流程、状态、作者或摘要检索 | 隐藏行不改变选中版本，导出完整记录，切换版本不沿用旧搜索 |
| 配置 | 区分共享和项目范围，显示个人偏好未保存状态，支持撤销及保存反馈 | 仅语言、背景和最大并发数写入账户内存草稿，持久化仍经 Host，密钥不进入草稿 |

## 组件来源

固定 [domain-elements R10.6](https://github.com/kaicreator-mm/domain-elements/commit/08ff01c8d2b8bba5e77e58dba1ff1e6b06c6e8ea)。目录为 101 个描述符。重复导入无差异。沿用摘要一致的列表投影、DataTable 与 FilterBar。Tally 的 Overview 统一概览和分类按钮，Localization 提供中英文文案与数字格式，Document 将版本说明分段并保留纯文本回退。Config 和带范围的 memoryStorage 管理偏好。Record、Search 的 SQLite 入口留给 R9.2.5 Host 集成，浏览器只筛选已获准读取的记录。

## 复验

按 [README](README.md) 设置环境、构建和运行 installed.py。另在仓库根目录执行以下命令。

```sh
node --test 'tests/v220/nodes/{W02,W03,W10,R8}/*.test.mjs' tests/v220/nodes/I01/version-record.test.mjs
python tests/v220/journeys/r92/interaction.py
python tests/v220/nodes/W02/browser.py
python tests/v220/nodes/W02/project-create-browser.py
python tests/v220/nodes/W02/settings-preferences-browser.py
python tests/v220/nodes/W03/browser.py
python tests/v220/nodes/W10/browser.py
python tests/v220/nodes/R8/browser.py
```

Linux 上 Web 183/183、Node 33/33、类型检查、构建及运行时检查通过。主 JS 682.47 kB，gzip 234.75 kB，仍有体积警告。上述浏览器入口通过，交互矩阵覆盖 390 和 1280 像素下中文浅色、英文深色。临时安装版通过工作台、项目、版本记录、偏好撤销与保存刷新，以及模型引用、软件 QA、FIT 接续重启检查。未进行外部训练或线上部署。

跨平台经验：通过 esbuild JS API 构建浏览器夹具，避免用 Node 直接解释 Linux 二进制。W03 分开验证工作台五列和阶段七列，避免过时的统一列数掩盖页面差异。Windows 中文输入法、系统缩放、对比主题和讲述人另行确认，R9.2.2 证据不沿用为本轮通过。#785 保持草稿。
