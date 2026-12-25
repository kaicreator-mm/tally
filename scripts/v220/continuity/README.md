# R8.1 C09 外部 JSON CLI 与只读 stdio MCP

二者通过同一个已认证本地 Host 客户端（`apps/tally-host/src/continuity/client/`）调用本地 Host HTTP `/api/v1/continuity/*` 服务与现有会话/CSRF/项目权限；不直接打开数据库、不启动常驻服务、不新增依赖。

## 运行环境（Node 24）

- `TALLY_HOST_URL`（或 `--url`）：本地回环 Host origin，例如 `http://127.0.0.1:4173`。仅接受 `http(s)://127.0.0.1`、`localhost` 或 `[::1]`，拒绝非回环地址、userinfo、路径、query/hash。
- 凭证只从环境变量传入，禁止放入命令行参数、MCP 工具参数、日志或提示词：
  - `TALLY_SESSION_COOKIE`（`tally_session=...` 或裸 token；也接受完整 `Set-Cookie` 串，也支持 `TALLY_SESSION_TOKEN`），可选 `TALLY_CSRF_TOKEN`（未给时客户端用会话 Cookie 通过 `GET /api/v1/session` 获取）；
  - 或 `TALLY_USERNAME`（或 `TALLY_USER`）+ `TALLY_PASSWORD`（客户端通过 `POST /api/v1/session` 登录并捕获 Cookie/CSRF）。
- 超时：`TALLY_TIMEOUT_MS` 或 `--timeout-ms`（默认 `15000` ms，范围 50–120000）。超时错误码为 `TIMEOUT`，连接失败为 `HOST_UNREACHABLE`。

## JSON CLI

`node scripts/v220/continuity/cli.mjs <command> [options]`

- `stdout` 永远只输出一个 JSON 文档：成功为 Host 原始结果 JSON（与 Web 同端点响应一致），失败为 `{"ok":false,"error":{"code","message","status","retryable","path"?}}`。退出码 `0` 成功（含 `next` 返回 `status:"clarify"`），`1` Host/网络/超时失败，`2` 参数/配置/凭证位置非法。
- 命令：
  - `status`：`--project-id --version-id [--repo-id --ref --binding-revision]` -> `GET /continuity/state`。
  - `preview`：scope + `--sources '<json>'` / `--local '<json>'`（或 `--local-alias`）/ `--github false` / `--expected-revision` / `--decisions '<json>'` -> `POST /continuity/preview`（只暂存预览，不改活动快照，绝不 apply）。
  - `handoff`：默认显式导出交接（`POST /continuity/handoff`，需 `--task-id`/`--task-key`，可选 `--mode execute|review --lang`；`--request-id` 省略时按内容派生确定性 requestId 保证幂等）。`--handoff-id <id>` 或 `--read` 走只读 `GET /continuity/handoff`。
  - `receipt`：提交外部回交至统一预览（`POST /continuity/receipt`，支持 `--text`/`--report`/`--receipt-url`/`--urls`/`--branch`/`--commit`/`--handoff-id` 等，绝不自动 apply）；`--clues` 读 `GET /continuity/receipt`；`--lookup <requestId>` 读 `GET /continuity/apply` 回执。
  - `next`：`--project-id --version-id [--intent continue_next|中文或英文指令] [--lang zh|en] [--revision N]` -> `POST /continuity/next`（只读建议）。
- 参数合并顺序（后者覆盖前者）：`--stdin` JSON < `--input-file`/`--file` < 命令后单个 JSON 对象位置参数 < `--input '<json>'` < 显式命令行标志。
- 不存在的命令（`apply`、`restore`、`shell`、`exec`、`dispatch` 等）与凭证类标志（`--password`、`--token`、`--cookie`、`--csrf` 等）一律拒绝且不原样回显。

## stdio MCP（只读）

`node scripts/v220/continuity/mcp.mjs [--url http://127.0.0.1:PORT] [--timeout-ms 15000]`

- 换行分隔 JSON-RPC 2.0（MCP stdio 规范），`stdout` 只含 JSON-RPC 响应行；通知（无 `id`）不产生响应。
- 支持 `initialize`（协议版本协商 `2024-11-05` / `2025-03-26` / `2025-06-18`）、`ping`、`tools/list`、`tools/call`；其他方法 `-32601`，非法 JSON `-32700`。
- `tools/list` 恰好 3 个只读工具（`inputSchema.additionalProperties=false`）：
  - `status`：`{projectId, versionId, repoId?, ref?}`（或 `scope`）只读状态；
  - `next`：`{projectId?, versionId?, scope?, intent?, lang?, revision?, timeoutMs?, ...}` 只读建议；
  - `handoff`：`{handoffId}` 或 `{projectId, versionId, taskId?, phase?, repoId?, ref?}` 只读查询**已存在**交接（只走 `GET /continuity/handoff`）；不存在时返回 `isError:true`（`NOT_FOUND`），**绝不创建交接**。
- 工具参数 schema 违规、未知工具返回 JSON-RPC `error`（`-32602`）；Host 侧失败（401 `SESSION_REQUIRED`、403、404、422、`TIMEOUT` 等）返回 `result.isError:true`，`content[0].text` 为 JSON `{"ok":false,"error":{...}}`。错误发生后服务继续处理后续协议消息。
