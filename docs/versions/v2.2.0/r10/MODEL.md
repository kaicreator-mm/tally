# R10.8 · Model 0.2.0 工程候选

## R10.7 增量审核

从 7dcb347f 到 d066fd5c，源码 92a5964e 的树为 0c1b134d16c897ee416f4c1375bbd7ddd78c99ad。之后仅文档与证据变更。逐项校验 data-local/SHA256SUMS 39/39，通过原始 R10 17/17 复跑。安装依赖未结束时的首次探测缺 yaml，安装完成后重跑。复核了许可与预算、方向提示、HF 内容编码、交付后批次证明与撤权。Windows 32 项及真实教师请求沿用该源码的本地证据。

补充发现：JSON 转义可能使译文超出预留空间。逐次修正剩余预计长度，包括恢复时已完成行，超限保留在途状态并停止发起后续请求。新增七种子反例验证只请求一次。首个异常响应仍可能计费。数据工程离线与已有本地证据范围通过。兼容 HF 数据集的全流程、供应商未知计费重试及 Windows 系统缩放未获验收。planning 分支受 CI 过滤，无远端通过声明。

## 使用方法

1. 在数据项目按 [DATA](DATA.md) 验收 Data 0.2.0 的 dataset。小试限定单一方向、每池至多 32 行、每句至多 64 字符、FIT 字符表至多 64 字。超限时建立缩小的独立试验集。不得将保护集移入 FIT。
2. 在新的模型项目先到方案绑定一个已验收 dataset，消费任务填 recipe。返回需求锁定 model.finetune。已有锁需要先显式解锁再修改依赖。历史目录按自身摘要回放。
3. 执行页选择 CPU 训练。提供独立的 DEV_SELECTION JSONL，字段沿用数据工程七字段。建议先用 8 步、rank 2、seed 42。勾选暂停会保存半程检查点。恢复时使用新标签、原始数据与参数，取消暂停，选择原检查点。恢复只消费一次。工作进程意外终止不自动恢复。
4. 开启 D2 会比较同一半程状态分出的两个分支。SFT 顺序采样，D2 优先训练 FIT 高损失样本，按步对齐监督 token 数。可另填 RETENTION JSONL，D2 造成保留集损失升高时回退 SFT。未提供该池时无保留能力证明。DEV 平局优先 SFT。
5. 在验证页检查 E1 每臂的协议、候选、预算与损失，E2 记录最终选择。确认后导出含适配器的 JSON 正文。新评测项目在锁定 model.evaluate 前绑定该 model 到 score-dev，再输入相同 DEV JSON 数组，重新加载并复算。外部 xModel model-ref 仍仅核对独立评测引用。
6. 真机部署、真实大模型权重和独立评测另行验证。当前 CPU_FIXTURE 禁止自动部署。训练示例用于验证梯度更新、导出和恢复，不代表真实翻译质量。

## H01–H04 实现边界

- H01 固定 copy-prior-v1、unicode-char-v1、CPU、Python、机器架构、训练模块 SHA、输入与 DEV 摘要、种子和预算。运行时检查 CPU 可见性及浮点精度。仅提供受限 CPU 能力，未接入 CUDA、量化后端和远程训练。
- H02 在 xModel-Ext bc00afe9 的角色冲突案例基础上，内联行、JSONL、带摘要的视图均保留角色。评测不接收任意服务器文件路径。FIT、独立评测与保留集不能冒充 DEV。校验样本族、ID、方向及词面重叠。无法判定操作者伪造的原始角色。
- H03 复用 xModel 的 ComparisonReport、ExportReceipt、RecoveryReceipt 合同，参考 mt-pruning-platform 45d7113b 的低秩残差、难例训练与回退方法。以实际重载的权重计算字符条件负对数似然，越低越好。合成反例固定 seed 1，D2 胜出、落败和保留集触发回退均需复现。旧隔离函数只接受 FIT 起点，已将比较逻辑独立，避免错误标记 DEV。未移植 Hy-MT3 权重或多层 GPU 内核。
- H04 固定拷贝先验加可训练低秩残差，纯 Python SGD。沿用 domain-harness 7775242a 核心包及 Host 事务、租约和权限复核。核心包 SHA256 与仓库锁一致。核对 domain-elements R12 9dcca379，数据三模块及 Executor workflow 与已用版本逐字节一致。沿用已固定的本地 Executor/File，未整体替换不同版本的进程实现。模型正文随 SQLite 候选保存，临时目录删除后仍可重评。
- 测试源码树 edc35f20d0b1d2a2587f728549dbd7348856b40f。独立 R10.8 复核、Windows 和完整私有 SDK 归档资格另列。无需 GPU 或付费 API 复验本轮 CPU 路径。

## Linux 验证结果

Node 24.24.0。node scripts/v220/verify.mjs --task R10 为 22/22，含 Host、Contracts 类型检查。R10、R91、H10、K03、E01、R81/C06 migrations 联合 85/85，包含专项。Web 183/183，类型检查、构建、runtime-gate 通过，仍有大分块提示。浏览器组件 390/1280 通过。两次 cutover/smoke 均为 954 个文件，清单 bda4240a0a031267754c9ab2acca31c665059d2da4d517725051c1a5081ca111。覆盖浏览器首启、恢复及篡改拒绝。完整训练与跨项目重评通过 Host 测试，浏览器训练表单使用模拟保存。
