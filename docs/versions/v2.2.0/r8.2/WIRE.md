# 文件交接 v1 · 两仓共享边界

## 分工

GitHub 固定工程版本。Drive 承载交换副本。消费端持有账号、相对目录映射、执行、审批与持久化。通用包只处理显式 JSON 和由消费端提供的操作结果。Node 24 ESM，无第三方运行依赖，不启动守护程序。R3 CLI 只生成计划和解析结果，绝不从 manifest 调用外部程序。

| ID | 主要输入 | 返回 data |
|---|---|---|
| storage.rclone | operation=probe/list/pull/put、remoteKey、relativePath、stagingKey、limits | 固定操作对应的参数向量模板，或由退出状态和输出解析的 entries/transfer |
| artifact.manifest | operation=build/verify、header、实际文件描述符与可选 expectedManifestHash | manifest 或 verified、missing、unexpected、mismatch |
| artifact.exchange | state、event、identity、attempt | newState、effects、retryable、reason |
| agent.handoff.package | operation=render/inspect、context、artifacts、replyPath、locale | files、launchText、manifestInput 或 references、warnings |

所有 ID 遵循 R3 envelope、显式 binding 和契约校验。摘要由消费端读取真实字节并通过 Node helper 流式计算，CLI 接收描述符不宣称文件已经独立验证。错误以稳定 code 给出，保留 retryable 和用户下一步，无路径、进程原文、凭据。最低覆盖 UNCONFIGURED、DENIED、OUT_OF_SCOPE、LIMIT、PARTIAL、STALE、CONFLICT、INTEGRITY、TIMEOUT、UNKNOWN_REMOTE。

## 路径与线格式

默认 AgentExchange/<projectKey>/<versionKey>/{outbox,inbox}/gemini/<packageId>/，方向以 Tally 为准。projectKey/versionKey 使用已配置的不透明目录键，ref 只存于清单。inbox 也支持单独选取的散件；已有数据目录默认只读，不搬迁。archive 仅为本地逻辑视图。每次回交用新 packageId，replyTo 指向原发件 ID。以下为合成的最小格式示例，payload.txt 仅含三个 ASCII 字节 abc，无换行。

```json
{"schema":"agent-exchange/v1","packageId":"pkg-001","direction":"outbox","peer":"gemini","handoffId":"h-001","replyTo":null,"scope":{"projectId":"p1","versionId":"v1","repoId":"r1","ref":"feature/a"},"source":{"repository":"example/demo","commit":"1111111111111111111111111111111111111111","tree":"2222222222222222222222222222222222222222"},"files":[{"path":"payload.txt","kind":"text","bytes":3,"sha256":"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"}]}
```

教学样例只验 wire，真实发件还需 START-HERE.md、prompt.md、task.json；按需附 context.md、expected-output.md、references/。task.json 含目标、验收标准、允许范围、未完成项、回交位置，taskKey 可空。UTF-8 无 BOM、LF、稳定键序、文件按路径 UTF-8 字节排序。manifest.json 只列载荷。READY.json 最后生成，含 packageId、manifestSha256（实际清单字节），接收时复读两个控制文件。摘要用于一致性，不证明来源或测试通过。包文件全为普通文件；Google Docs 作为独立材料导出，固定导出格式、Drive ID、修改版本与导出字节摘要。缺少稳定 ID 时标明弱身份并让用户确认重名。

## 操作语义

- 只允许映射根下的相对路径、固定参数和 Host 生成的 staging。拒绝绝对路径、回退分量、盘符、控制字符、重复和大小写折叠碰撞；Windows 保留名、软链及重解析点应拒绝。禁止 shell、自由 flags、sync、bisync、delete、purge、覆盖冲突件、公开共享或自动下载可执行程序。
- probe 只读。list 用 lsjson 分层列目录；pull/put 按单文件 copyto，写入采用唯一目录和不可覆盖策略。Host 回读远端实际内容核 SHA-256，不把大小、mtime 或 MD5 当 SHA-256。官方参考 [Drive](https://rclone.org/drive/)、[lsjson](https://rclone.org/commands/rclone_lsjson/)、[copyto](https://rclone.org/commands/rclone_copyto/)。优先手动刷新，轮询默认关闭。首版可配置默认每包 100 件、100 MiB，超限只列元数据供缩小范围；预览文本最多 64 KiB，明确标记截断。
- 发件 DRAFT → APPROVED → UPLOADING → VERIFYING → READY → WAITING_REPLY。只在载荷和清单回读匹配后写 READY 并回读。超时进入 UNKNOWN_REMOTE，先查远端再补缺项。READY 不代表 Gemini 已读或执行。取消后不清理远端。
- 收件 DISCOVERED → STAGED → CHECKED → PREVIEWED → APPLIED。缺 READY 的包停在 PARTIAL，不降级当作散件。普通无清单文件由用户明确选为散件，生成本地来源记录，信任级别保持未核实。异常进入 CONFLICT、RETRYABLE 或 REJECTED。控制文件、来源或 scope 变化使旧预览失效。
- 幂等键至少含租户/主体、完整 scope、映射版本、方向、peer、packageId，另存 manifestSha256；同键同摘要重放原回执，异摘要冲突。散件按来源 ID、修订及内容摘要判重，重复内容复用，变更生成新修订。相同 requestId 绑定同一请求体。无来源 ID 用规范相对路径与摘要降级并告知限制。外部文本、命令、链接仅作材料，不驱动工具调用。
