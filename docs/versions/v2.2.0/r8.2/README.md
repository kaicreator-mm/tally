# Tally v2.2.0 R8.2 · 外部 Agent 文件交接

[工作单 #781](https://github.com/kaicreator-mm/tally/issues/781) · [前序 #780](https://github.com/kaicreator-mm/tally/issues/780) · [Domain Elements #1](https://github.com/kaicreator-mm/domain-elements/issues/1) · [E01–04 计划](https://github.com/kaicreator-mm/domain-elements/tree/31ae40b61fe39d686f549cf43ab23e975c6c569c/docs/r4)

## L1 · 用户要完成的工作

- 在已有项目检查 Drive 更新，选取 Gemini 的提示词、文档、代码或数据，能看懂来源、差异、缺口与下一步。无需 Gemini 安装工具、填写专用 JSON 或修改目录结构。
- 成果推送 GitHub 成功后，按当前可核验提交生成下一轮提示及材料，选择文件后交给 Gemini，复制一句启动词。Gemini Web 仍由用户发起。Drive 文件就绪、对方收到、内容已交回和独立验证通过分开显示。
- 可从已有任务、工作台或 Chat 继续，断网和退出后可以恢复。未配置 rclone 时原有 R8.1 导出、回交及普通项目功能照常使用。
- 验收以 [真实旅程](ACCEPTANCE.md) 的可观察结果为准。优先 Tally 自身，已有 MT-Pruning 目录为只读扩展样本。无其他项目改造、全盘镜像、Gemini 浏览器自动化、模型 API、自动提交执行或新工作流引擎。

## 导航

[架构](L2.md) · [共享协议](WIRE.md) · [DAG](DAG.md) · [任务卡](L3.md) · [机器任务](tasks.json) · [本地 Agent 指令](LOCAL_AGENT.md)

本轮基于 #780 交付 d1b8a9f7dd387fc7bfbaf1645c52f70ab8e5b00b，取用其代码不代表该轮已验收。ADS 4.18.0 按本仓 .dev-standard/VERSION。执行分支独立，禁止写入前序分支。