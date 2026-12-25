// Verbatim read-only GitHub materials for R8.1 D02 pre-fix RED reproduction (#779, comment 8043808827,
// R8 source commit 468e0ecafc231b1ffad8394626d525250949fdb8 and evidence commit eb927157f02a098b7281db537686a9ba7b5769fc).
// Generated once from gh api read-only responses; committed as static test data so tests never hit network.
export const R8_MATERIALS = {
  "provenance": {
    "repository": "kaicreator-mm/tally",
    "branch": "task/tally-i779-r8-web-element-adoption",
    "issueUrl": "https://github.com/kaicreator-mm/tally/issues/779",
    "commentUrl": "https://github.com/kaicreator-mm/tally/issues/779#issuecomment-8043808827",
    "issueBodySha256": "186904b7765cfc48f0e93917e8be74316d174df3a55d3d267ef490680c125ce8",
    "commentBodySha256": "3c672b5cf615f0b8df6dbc47b4ce31fda374bc731cd38a8ab8e10bfc33228412",
    "sourceCommitUrl": "https://github.com/kaicreator-mm/tally/commit/468e0ecafc231b1ffad8394626d525250949fdb8",
    "evidenceCommitUrl": "https://github.com/kaicreator-mm/tally/commit/eb927157f02a098b7281db537686a9ba7b5769fc",
    "fetchedReadOnlyVia": "gh api repos/kaicreator-mm/tally/... (D00 read-only)"
  },
  "issue": {
    "number": 779,
    "title": "[v2.2.0 R8] Web Usability & Element Adoption · 项目列表、持续对话、Task DAG",
    "state": "open",
    "stateReason": null,
    "labels": [],
    "createdAt": "2026-12-24T19:05:37Z",
    "updatedAt": "2026-12-24T19:18:57Z",
    "body": "## R8 · 独立 Web 增量\n用户已指派 Codex 完成。目标版本 version/v2.2.0，工作分支基于 R7 证据提交 7bc3b9e3e0ce3c171c920d44a6c75d993663176e，源码 44908465a8a9662380d40bfca7d03e42908d86ba。采用 kaicreator-mm/domain-elements@b0a047437a0cc9efb9d621861cffa2593d8a2e81。固定快照已具备，根任务无待完成前置 Issue。沿用既有 W02/W04/W06 与 #724 宿主合同，不扩写 I01。\n## L3 与任务依赖\n- A 固定能力来源及公开接口，保证离线构建与回退。\n- B/C/D 分别依赖 A。B 项目、版本和会话列表检索排序分页，保留原操作。C Chat 检索、快捷发送与草稿保留，保留回执去重。D 任务图和列表切换、定位阻断与可执行任务，保留宿主授权检查。\n- E 依赖 B/C/D。类型检查、生产构建、浏览器宽窄屏交互、负例和证据。复用准则与缺口回写。\n## 边界\n写集限定 apps/tally-web、Web 测试、R8 文档和本任务回执。禁止更改模型、派发、历史实验或授权规则。独立分支交付，不合并、发布或部署。"
  },
  "comment": {
    "id": 8043808827,
    "issueNumber": 779,
    "author": "kaicreator-mm",
    "createdAt": "2026-12-24T19:18:57Z",
    "updatedAt": "2026-12-24T19:18:57Z",
    "body": "## R8 Web 独立分支交付 · IMPLEMENTATION_READY\n\n[分支](https://github.com/kaicreator-mm/tally/tree/task/tally-i779-r8-web-element-adoption) · [验收与复验说明](https://github.com/kaicreator-mm/tally/blob/eb927157f02a098b7281db537686a9ba7b5769fc/docs/validation/r8/R8-WEB.md)\n\n- GitHub 已回读。R7 7bc3b9e3e0ce3c171c920d44a6c75d993663176e → 源码 468e0ecafc231b1ffad8394626d525250949fdb8（树 aed4b5fd9d3db08c8a48b59ef537df94ce6efa91）→ 验收记录 eb927157f02a098b7281db537686a9ba7b5769fc（树 b8661bdbb08e9394187d4a6c3a4d0857c9b8d275）。\n- 已采用列表、对话、DAG 和草稿同步 4 项能力。14 项候选供组件库与本地 Agent 查询。未改变项目锁或 Host 模型与执行策略。\n- Web 类型检查、生产构建、167/167 Web 测试、8/8 Chromium 脚本通过。含两种屏宽和生产构建路由，使用合成 Host 响应。\n- 聚焦 Node 128/129。仅 W02 SDK 原包摘要测试因缺少原始 0.11.11 tgz 失败。需有原包的本地环境按文档仅复验该项并在此回报。未关闭任务、未合并或发布。"
  },
  "r8SourceCommit": {
    "sha": "468e0ecafc231b1ffad8394626d525250949fdb8",
    "treeSha": "aed4b5fd9d3db08c8a48b59ef537df94ce6efa91",
    "parentShas": [
      "7bc3b9e3e0ce3c171c920d44a6c75d993663176e"
    ],
    "committedAt": "2026-12-24T19:17:33Z",
    "message": "feat(web): adopt Domain Elements for lists, conversations and task graph navigation (#779)",
    "messageSummary": "feat(web): adopt Domain Elements for lists, conversations and task graph navigation (#779)",
    "files": [
      "apps/tally-web/src/elements/find.d.mts",
      "apps/tally-web/src/elements/find.mjs",
      "apps/tally-web/src/elements/r3/core.d.mts",
      "apps/tally-web/src/elements/r3/core.mjs",
      "apps/tally-web/src/elements/r3/index.json",
      "apps/tally-web/src/elements/r3/pin.json",
      "apps/tally-web/src/elements/r3/search.mjs",
      "apps/tally-web/src/elements/r3/ui.d.mts",
      "apps/tally-web/src/elements/r3/ui.mjs",
      "apps/tally-web/src/elements/search-context.mjs",
      "apps/tally-web/src/elements/views.ts",
      "apps/tally-web/src/features/v220/components/Catalog.tsx",
      "apps/tally-web/src/features/v220/components/ElementFinder.tsx",
      "apps/tally-web/src/features/v220/conversations/ConversationPage.tsx",
      "apps/tally-web/src/features/v220/conversations/index.ts",
      "apps/tally-web/src/features/v220/list/useList.tsx",
      "apps/tally-web/src/features/v220/projects/index.tsx",
      "apps/tally-web/src/features/v220/tasks/StageView.tsx",
      "apps/tally-web/src/features/v220/tasks/index.ts",
      "apps/tally-web/src/shell/registry.ts",
      "apps/tally-web/src/shell/views/shell.css",
      "apps/tally-web/tools/check-elements.mjs",
      "apps/tally-web/tools/find-elements.mjs",
      "tests/v220/nodes/R8/browser.py",
      "tests/v220/nodes/R8/element.test.mjs",
      "tests/v220/nodes/R8/production.py",
      "tests/v220/nodes/W02/project-create-browser.py"
    ]
  },
  "evidenceCommit": {
    "sha": "eb927157f02a098b7281db537686a9ba7b5769fc",
    "treeSha": "b8661bdbb08e9394187d4a6c3a4d0857c9b8d275",
    "parentShas": [
      "468e0ecafc231b1ffad8394626d525250949fdb8"
    ],
    "committedAt": "2026-12-24T19:18:39Z",
    "message": "docs: record R8 web checks and outstanding SDK archive verification (#779)",
    "messageSummary": "docs: record R8 web checks and outstanding SDK archive verification (#779)",
    "files": [
      "docs/validation/r8/R8-WEB.md"
    ]
  },
  "r8WebDocExcerpt": {
    "source": "docs/validation/r8/R8-WEB.md @ eb927157f02a098b7281db537686a9ba7b5769fc",
    "command": "node --test tests/v220/nodes/{W01,W02,W04,W06,W10,R8}/*.test.mjs",
    "summaryLine": "W01、W02、W04、W06、W10、R8 Node|128/129，0 跳过，命令退出非零",
    "failureDetail": "唯一失败是 W02/settings.test.mjs 的 SDK 信息检查，缺少 apps/tally-host/dist/vendor/kaicreator-domain-harness-0.11.11.tgz（ENOENT）。Host 锁文件 SHA-256 与界面记录一致。只使用原包 SHA-256 5ea2a438f891cd7302b5e0764afa6bb35f341444166907e63ca48a233334e4d3，禁止替换预期摘要。"
  }
}
