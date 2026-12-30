# Tally v2.2.0 R9.1 · PR #782 工程验收与收官

[最新增量审核与取消重试整改](FINAL_DELTA_REVIEW.md)

[补充验证结果与当前待办](REMAINING_VALIDATION.md) · 下文保留对应阶段的记录。

| 项目 | 独立结论 |
|---|---|
| V01 | ACCEPT_SCOPED_ENGINEERING，验收下述源码与业务旅程 |
| Z01 | ACCEPT_SCOPED_ENGINEERING_CLOSEOUT，关闭 R9.1 已验证工程增量 |
| 完整版本、合并与发布 | HOLD，保留外部验证项。PR 为草稿，未合并 |
| GitHub 验收源码 | [5d57bc1803191fec36c6b32889abff35e433d375](https://github.com/kaicreator-mm/tally/commit/5d57bc1803191fec36c6b32889abff35e433d375) |
| 源码树 | 175784333f6bee6e28204a98c015c658ac13db3e，独立归档复验 926e462 与 GitHub 回拉逐文件一致 |

本记录更新 [历史审核](INDEPENDENT_REVIEW.md) 和 [Windows 剩余项](REMAINING.md) 的状态。其后仅提交文档。保留 [本地报告](LOCAL_VALIDATION.md) 的原始结论，Windows 证据只覆盖本地验证时的版本。

## 本地交付与整合

通过 git bundle verify，先决提交为 6431a481fbd0b06ee697ee96809c7d343b666ff0。与提供者给出的两组标识完全一致。

| 来源 | 提交 | 树 |
|---|---|---|
| Windows 验证源码 | ea45bee0480fac93f612879711ad7bdf4a68698f | f73a3df3e77245af51bbb2c091f3b801568481c7 |
| 本地交付 | 7065e85a000236db0de5079bf7e02c8e47d41ef1 | 6b70496298c4ccebfa675554c2a8f7804095ea30 |
| GitHub 整合 | 3b1e693ee9a79c0cb9de4c308832bd846431f4bc | 605a54fac349c528c0da7939052c8e7a9582316e |

ea45bee 到 7065e85 仅改三份文档。四个本地提交的净变更在 73a2da3 上以单个整合提交写入，独立核对 34 个变更文件 blob 一致，含七张截图、JSONL 和回执，保留既有 P1/P2 修复。原本地 Git 提交标识用于追溯 bundle。没有覆盖远端历史。

## 发现及复验

- 上轮两项已关闭。软件凭据绑定领域及前驱输入，无关项目权限变化不再阻止独立任务。
- 新 P1 已关闭。重复发起项目会重置下游 Research。已有链接时直接返回，仅初始化未修改的项目，只在预期的中断状态补链。保留用户编辑和手动解绑。独立浏览器复验从丢失配置变为保留。
- 新 P2 已关闭。真实 Agent 检查脚本识别两种模型目录拒绝码，Codex 诊断只保留分类，外部进程计数排除本次受管 PID。Windows 物理外设未在本轮 Linux 重新运行。
- Linux 上本地 Executor 输入输出、退出、超时、取消和清理通过。Windows 真实 SSH、Drive 往返与 ZCode 写入、取消、恢复按本地报告采信，限 provider 层及对应源码。SDK 双安装、摘要和安装锁复核通过。
- R81/R82 外层验证预算从 180 秒改为 900 秒，保留原用例计数与失败判定。Windows 统一入口仍待重跑，已有分组结果按原报告保留。

## 独立复验

独立会话从最终源码树的干净归档运行安装版与针对性测试。Node 专项 52 通过、1 Windows 专用跳过、0 失败。实际 Host、SQLite、Python、Chromium 131 安装版三条旅程通过。

1. 翻译 FIT 筛选、验收、下载和回读，创建 Study，追加 Research 后重放仍只有一个下游项目。生成 LoRA 配方、记录负结果、重启回读。
2. 使用测试摘要登记模型及评测引用，确认 REFERENCE_ONLY，交付后创建 DeployV01 并核对来源。未训练、加载权重或启动部署。
3. 使用测试提供者和测试角色，运行实际 planner 与 dispatch，从 PRD、ARCH 经 D1、IT 失败和修复至独立 QA。重启后浏览器提取软件、验收并创建 SoftwareOps。前半段以接口驱动，未声称全程 UI 或真实外部执行器。

开发侧复跑 R91 4/4、Web 177/177、Host 和 Engineering 类型检查、生产构建、I01 修复组 14/14、R9 H01 6/6。源 CI 可跑项 246/246，39 个目标按入口策略未运行。整合初测 H11/M01/I01/ZCode 145 通过、4 平台跳过。各组重叠，不累计。首次复用测试夹具时版本固定为 v1，真实版本 UUID 导致 ATTEMPT_REFUSED，改为使用当前版本后重新通过。未放宽产品检查。

## 仍待验证

- Windows Codex 报模型目录不可用。Linux 受限运行环境中 CLI 初始化遇只读文件系统，独立空配置未登录，未取得真实 Codex 任务通过证据。
- 安装版生产 Host 的受管派发、取消、外部进程隔离与重启恢复，以及外部 LLM 多轮 Task Chat 和纯 UI 软件流程仍需在具备服务的设备上复验。
- GitHub 合并状态不能代替 CI。源码提交查询未返回远程状态记录。旧 W01 全局选择器脚本与 R9 路由不匹配，Vite 大分块警告仍在。未以局部通过替代完整版本或发布资格。
