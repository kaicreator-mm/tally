# 规划验证记录 · 2026-12-20

环境为临时工作区 Linux，Node 24.24.0。仅验证规划材料和演示行为。未获取本地执行者身份、真实部署环境或发行物。

| 结果 | 范围 | 复核方式 |
|---|---|---|
| PASS | 48 节点、120 边、20 层。唯一入口 A01，全部可达 Z01，未发现无依赖顺序的相交写集。十项产品条件均有功能责任和独验 | node plan.mjs --check |
| PASS | 对重复节点、未知前置、环、重复边、层错误、验证身份、空反例、并行写集重叠、缺验收、伪原生映射、边方向变异全部拒绝 | node plan.mjs --self-test |
| PASS | 48 个实施提示词逐项含写集、直接前置与反例。5 个验证提示词均可提取 | 逐个运行 node plan.mjs ID |
| PASS | 48 个预览的 data.contract 全部符合固定 [ADS schema](https://github.com/kaicreator-mm/ai-development-standard/blob/2c395c55569fe2edf3f4135f12d3d069e526d0b7/schemas/task-contract.schema.json) | 对每个 --issue ID 取首个 YAML 块，用 PyYAML safe_load 后以 jsonschema.validate 校验 data.contract。只证明结构符合 |
| PASS | 空目录、假目标提交与版本快照不同的本地 Git 夹具均返回 2 和 HOLD | node plan.mjs --preflight 临时路径。该检查不访问远端 |
| PASS | 原型 HTML SHA-256 同机器图，27 个行为检查通过，0 失败，0 跳过 | 在固定 prototype-teams 目录执行 node test.cjs |
| NOT_RUN | 本次未重做 U1、U2L、U2W、U3、U4。未做产品构建、真实外部效果、安装、对照及独审 | 见 PRE_FREEZE.md，未补证前不得宣称具备实施或发布资格 |

路径检查只覆盖计划中声明的相对文件与目录前缀。实际扩展写集、符号链接、大小写、同一可变资源、原生边和运行身份仍须在领取时核验。所有节点的 verify 是 A01 交付后的目标命令。
