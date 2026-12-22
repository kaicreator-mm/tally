# 按任务读取提示词

[GitHub 启动词](CODEX_START.md) · [任务图](TASK_DAG.md) · [设计合同](L3.md) · [前置验证](PRE_FREEZE.md)

仅在适用环境执行验证。实施请先核对真实 Issue、依赖、授权和领取。按任务选择一个文件即可。

## 前置验证

- [U1 · 持久动作与故障恢复](prompts/U1.md)
- [U2L · Linux 执行隔离](prompts/U2L.md)
- [U2W · Windows 原生执行隔离](prompts/U2W.md)
- [U3 · 切换与回退](prompts/U3.md)
- [U4 · 工程知识反证](prompts/U4.md)

## 实施与验收

| 层 | 提示词 | 直接前置 | 身份 |
|---|---|---|---|
| 1 | [A01 · 构建与 SDK 基线](prompts/A01.md) | 图外准入 | builder |
| 2 | [A02 · 共享运行时契约](prompts/A02.md) | A01 | builder |
| 3 | [A03 · 流程与会话协议](prompts/A03.md) | A02 | builder |
| 3 | [K01 · 知识来源导入](prompts/K01.md) | A02 | builder |
| 4 | [H01 · 宿主会话与项目接入](prompts/H01.md) | A02, A03 | builder |
| 4 | [K02 · 有界检索与反例](prompts/K02.md) | K01 | builder |
| 4 | [W01 · 登录与五流程统一外壳](prompts/W01.md) | A02, A03 | builder |
| 5 | [B01 · 目标与行为判据](prompts/B01.md) | K02 | builder |
| 5 | [B03 · 证据裁决与故障定位](prompts/B03.md) | K02 | builder |
| 5 | [H02 · 本地存储和迁移](prompts/H02.md) | H01 | builder |
| 6 | [B02 · 方案与最小抽象](prompts/B02.md) | B01 | builder |
| 6 | [H03 · 模型档位和项目策略](prompts/H03.md) | H01, H02 | builder |
| 6 | [H04 · 任务领取与原生依赖](prompts/H04.md) | H01, H02 | builder |
| 6 | [H07 · 版本任务索引与筛选](prompts/H07.md) | H02, A03 | builder |
| 6 | [H08 · 任务尝试与证据归档](prompts/H08.md) | H02, A03 | builder |
| 6 | [H09 · 持续会话及增量检查点](prompts/H09.md) | H02, A03 | builder |
| 7 | [B04 · 任务编排与交接](prompts/B04.md) | B01, B02, B03, H04, A03 | builder |
| 7 | [E04 · 对话模型与动态表单](prompts/E04.md) | H03, H09, A03 | builder |
| 7 | [H05 · 持久动作与故障恢复](prompts/H05.md) | H02, H04 | builder |
| 7 | [H11 · 账户与集成配置](prompts/H11.md) | H03, H04 | builder |
| 7 | [H12 · 组件目录和版本锁定](prompts/H12.md) | H02, H04 | builder |
| 7 | [W03 · 全项目 Task 工作台](prompts/W03.md) | W01, H07 | builder |
| 8 | [B05 · 经验与 DM1 边界](prompts/B05.md) | B03, B04 | builder |
| 8 | [B07 · DAG 变更与失效传播](prompts/B07.md) | A03, B04 | builder |
| 8 | [E01 · 本地执行隔离](prompts/E01.md) | H03, H05, B04 | builder |
| 8 | [W10 · 组件浏览与选择](prompts/W10.md) | W01, H12 | builder |
| 9 | [B08 · 五流程计划与执行策略](prompts/B08.md) | B07, K02 | builder |
| 9 | [E03 · CLI 执行与工具适配](prompts/E03.md) | E01, H11, H08 | builder |
| 10 | [B09 · 可选蓝图与工厂任务](prompts/B09.md) | B08 | builder |
| 10 | [E02 · 独立验证及候选发布](prompts/E02.md) | E03, B03, H08 | builder |
| 11 | [B06 · 制品、交付与维护](prompts/B06.md) | E02, B05 | builder |
| 11 | [H06 · 版本规划与任务发布](prompts/H06.md) | H05, B04, B07, B09 | builder |
| 12 | [D01 · 测试方案、缺陷与验收](prompts/D01.md) | B03, H08, H06, E02 | builder |
| 12 | [H10 · 完成请求与 DAG 调度衔接](prompts/H10.md) | H06, H09, H08, B08, E03, H07, H12, E04 | builder |
| 12 | [W02 · 项目版本与配置分区](prompts/W02.md) | W01, H03, H06, H11 | builder |
| 13 | [D02 · 预发布、切换与故障处置](prompts/D02.md) | D01, B06, H11 | builder |
| 13 | [E05 · 工作区文件与补丁服务](prompts/E05.md) | E03, H10 | builder |
| 13 | [W04 · 通用五流程 DAG 与列表](prompts/W04.md) | W01, H06, H10 | builder |
| 13 | [W06 · 持续对话页面及历史检索](prompts/W06.md) | W01, H09, E04, H10 | builder |
| 14 | [W07 · Task 详情和多次尝试](prompts/W07.md) | W01, H08, H10, E05 | builder |
| 15 | [W05 · 质量、交付与治理](prompts/W05.md) | W01, B05, B06, D01, D02, W07 | builder |
| 15 | [W08 · 代码编辑与修订](prompts/W08.md) | W07, W06, E05 | builder |
| 15 | [W09 · 需求架构与蓝图浏览](prompts/W09.md) | W01, B09, H06, W07 | builder |
| 16 | [I01 · 真实端到端接线](prompts/I01.md) | W02, W03, W04, W05, W06, W07, W08, W09, W10 | builder |
| 17 | [I02 · 安装前跨流程回归](prompts/I02.md) | I01 | builder |
| 18 | [M01 · 旧链退出和可逆切换](prompts/M01.md) | I02 | builder |
| 19 | [V01 · 安装验收与效果对照](prompts/V01.md) | M01 | independent-validator |
| 20 | [Z01 · 版本交接复核](prompts/Z01.md) | V01 | independent-validator |
