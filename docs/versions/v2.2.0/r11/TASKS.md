# R11 · GitHub 任务索引

[总任务 #786](https://github.com/kaicreator-mm/tally/issues/786) · [计划 PR #787](https://github.com/kaicreator-mm/tally/pull/787) · [执行说明](LOCAL_AGENT.md)

设计提交 4c8ea5232470689b2f9a63b90498ebef2bba843b，tree e49f9481b3392b0e30548d2f4ef4ec2e35257a27。版本起点 a35bea05900323371b9c349a074d36c48d712046，已核实 [#1158](https://ci.kaicreator.com/repos/12/pipeline/1158/1) 和 [#1159](https://ci.kaicreator.com/repos/12/pipeline/1159/1) 成功。两个回执对应同一源码，未推断远端测试数。

13 个 GitHub Task 合同和类型均已回读。17 条原生依赖分别通过 blocked_by、blocking 两端核定。[核对快照](native.json) 只记录交接时的事实。执行前重新读取当前状态，不从表格推断已准入或已验收。

|Issue|任务卡|前驱|后继|
|---|---|---|---|
|[#788](https://github.com/kaicreator-mm/tally/issues/788)|[R11-A01 冻结跨项目输入与运行合同](L3.md#r11-a01)|无|789、790、791、792、793|
|[#789](https://github.com/kaicreator-mm/tally/issues/789)|[R11-B01 导入真实项目及冻结数据视图](L3.md#r11-b01)|788|794|
|[#790](https://github.com/kaicreator-mm/tally/issues/790)|[R11-C01 持久 Worker 与设备互斥](L3.md#r11-c01)|788|794|
|[#791](https://github.com/kaicreator-mm/tally/issues/791)|[R11-D01 Hy-MT3 1.8B 训练适配与重载](L3.md#r11-d01)|788|794|
|[#792](https://github.com/kaicreator-mm/tally/issues/792)|[R11-E01 双向评测与完整实验回放](L3.md#r11-e01)|788|794|
|[#793](https://github.com/kaicreator-mm/tally/issues/793)|[R11-F01 Task Chat 与跨日记忆的只读接入](L3.md#r11-f01)|788|795|
|[#794](https://github.com/kaicreator-mm/tally/issues/794)|[R11-G01 Host 接线及权限复核](L3.md#r11-g01)|789、790、791、792|795、796|
|[#795](https://github.com/kaicreator-mm/tally/issues/795)|[R11-H01 五阶段项目操作与可视化](L3.md#r11-h01)|793、794|798|
|[#796](https://github.com/kaicreator-mm/tally/issues/796)|[R11-I01 V100 单卡真实中断恢复](L3.md#r11-i01)|794|797|
|[#797](https://github.com/kaicreator-mm/tally/issues/797)|[R11-I02 同预算中缅双向实验](L3.md#r11-i02)|796|799|
|[#798](https://github.com/kaicreator-mm/tally/issues/798)|[R11-J01 Windows 全流程及迁移等价](L3.md#r11-j01)|795|799|
|[#799](https://github.com/kaicreator-mm/tally/issues/799)|[R11-V01 独立验证集成候选](L3.md#r11-v01)|797、798|800|
|[#800](https://github.com/kaicreator-mm/tally/issues/800)|[R11-Z01 R11 收官与经验回流](L3.md#r11-z01)|799|无|

## 首次执行

在计划工作树运行以下命令。第二条只读访问 GitHub，需本机 gh 可用。若关系漂移，按 Task DAG 治理要求说明差异，并核定是否有新的合法替代基线，不自动覆盖远端。

```powershell
node docs/versions/v2.2.0/r11/verify.mjs
node docs/versions/v2.2.0/r11/verify-native.mjs
```

入口 #788。#789–#793 在 #788 合入后可并行。#794 汇合四项后端实现。#796 可以与 #795 并行。#799 和 #800 分别承担独立验收和收官，不由对应实现者自签。
