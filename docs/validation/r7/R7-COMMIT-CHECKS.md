# R7 提交前检查与脱敏交付回执

日期：2026-12-24

## 源码与分支

- 独立分支：`task/tally-i724-native-r7-k3`
- R6.1 基线：`0865551b23be560c736daafdcf7f8cba96f80f19`
- R7 源码提交：`44908465a8a9662380d40bfca7d03e42908d86ba`
- 源码提交 tree：`4775db25eda199bbb4304576701fbb8d7302355c`
- 源码提交包含 16 个既定文件，+1013/-4；提交前未暂存差异为空，`git diff --cached --check` 通过。

## 强制检查与实际测试

| 项目 | 状态 | 说明 |
|---|---|---|
| `tools/task-check.sh` | 全绿，但三项跳过 | 根 `package.json` 未定义 lint/typecheck/test 脚本，分别显示“仓库未定义, 跳过”；不将这些跳过项写成测试通过。 |
| 四包 TypeScript | 本次提交前重新执行并通过 | Host、Business、Contracts、Web 均输出 `TYPECHECK_OK`。 |
| R7/双修复/安装聚焦测试 | 本次提交前重新执行 | 31/31 通过，0 失败、0 跳过。 |
| 完整 Windows 原生回归 | 已在同一目标树验收时通过，本次未重复执行 | 已核对保存日志：Business 196/196、Web 167/167、节点 1112/1112、J01–J08 共 46 条通过，原生测试跳过项为 0。 |
| 平台差异 | 已记录 | 唯一 cloud-only 为 Linux 树暂停/恢复用例；Windows `localOnly=[]`。 |
| 真实模型/live/付费消融 | 未运行 | 两套矩阵均为受控 `NOT_LIVE` fixture，真实供应商调用为 0；冻结 pilot 计划尚未执行。 |

## 独立复核

代码复核结论为 `PASS_WITH_LIMITATIONS`，阻断项为 0。保留两项低严重性健壮性注意及已记录的诊断、通用性限制；未修改产品源码、断言、评分、题库或锁文件来消除这些限制。

## 脱敏 ZIP

- 文件名：`Tally-v2.2.0-R7-Native-Acceptance.zip`
- SHA-256：`520680a446f7ead0b4db00cfa4d1f74976f15ae36c005c8818cf1e9edfd256f8`
- 重新计算摘要一致；重新解压后共 14 个文件，内部 13 项 SHA-256 全部通过，且与交付源文件逐字节一致。
- ZIP 内部原始清单保存为 `R7-ACCEPTANCE-ZIP-SHA256SUMS`；其中条目以 ZIP 内文件为基准，不是仓库根路径。
- ZIP 二进制本身不进入本证据提交；`R7-DELIVERY-RECEIPT.json` 保存验证回执。

本提交只包含脱敏 Markdown、JSON 和校验清单，不包含 API/假密钥、临时账号名、个人绝对路径、原始提示词或模型响应全文、请求头、数据库、账本原件、实验 Git 对象、服务控制脚本或本地运行日志。Windows fixture、Docker、浏览器及失败现场继续保留在本地工位外部验收目录。
