# Tally v2.2.0 R3 · 环境回交核验与修复

2026-12-22 UTC+8 · cloud-codex-builder · [#670](https://github.com/kaicreator-mm/tally/issues/670) · [本地回交原件](https://github.com/kaicreator-mm/tally/issues/670#issuecomment-7923241691) · [上轮核验](../CLOUD_R3_REVIEW.md) · [取源故障 21 条明细与恢复顺序](./FETCH-R3.md)

**HOLD。** GitHub 回读 48 项中 26 项待审、20 项实现中、V01 和 Z01 待独立方领取。46 个开发候选均在原 SHA。附加草案 [#775](https://github.com/kaicreator-mm/tally/pull/775) 只修 H04 测试，任务分母不变。未代签独审、改标签、写原生依赖、合并、发布或切换。独审 P0/P1/P2 未评定。

## 1. 取源与验证

代理错误在两个 Woodpecker Agent 均出现。#752、#756–#774 和新增 #775 的取源步骤退出 128。日志均含四次连接失败。后续步骤未启动。没有通过改 CI 或修改业务源码处理连接问题。

从 GitHub 路径还原 Linux x64 工作树，以候选间的文件差异复原 #756、#757 所需源码并单独运行。采用 Node 24.24.0、npm 11.19.0、干净子环境、真实 Git 元数据和独立测试库。未将源码镜像等同于完整历史检出。私有归档、安装树和原始日志均不入库。

| 输入与命令 | 实际结果 |
|---|---|
| [E01 #756](https://github.com/kaicreator-mm/tally/pull/756) `ae92a289525461c4599a594184b8a9a7cb58c65f` · `node scripts/v220/verify.mjs --task E01` | Linux 7/7，Host 319/319，退出 0。Windows 回交 6/6，Host 319/319。Linux 信号用例仅在 Linux 注册 |
| [H06 #757](https://github.com/kaicreator-mm/tally/pull/757) `f84a5a91846fa9f3e3069746244e5374655f9a8a` · 同命令指定 H06 | Linux 12/12，Host 331/331，退出 0。Windows 回交同计数 |
| [M01 #774](https://github.com/kaicreator-mm/tally/pull/774) `6cdd4e7cbb6367edd8f24fa3cb6015c3136c65d3` 加 [H04 单文件改动](https://github.com/kaicreator-mm/tally/compare/6cdd4e7cbb6367edd8f24fa3cb6015c3136c65d3...ca2c1c647f6e6005125d39a13bceddc29b7d242b) 得到 #775 `ca2c1c647f6e6005125d39a13bceddc29b7d242b` | `node scripts/v220/verify.mjs --task H04` 65/65，Host 354/354，退出 0。远端 blob `ebfedd0d0c32f9d24a1e1d3f30d4e7d11cb98058` 与实测文件一致 |
| #775 · `node --test --test-concurrency=3 tests/v220/nodes/*/*.test.mjs` | 46 个任务目录，795/795。失败、跳过、取消均 0 |
| #775 · `node tests/v220/cross-stage/run.mjs` | J01–J08 的 8 条主记录与 38 条套件记录均 PASS。8 次请求重放均复用原 ID，临时 Git 基线无漂移。46 条 liveAcceptance 仍均为 NOT_RUN |
| #775 · `node scripts/v220/verify.mjs --ci` | 13 项 185/185，另 33 项依脚本标为 NEEDS_PRIVATE_SDK，退出 0。仅本地源检查 |
| #775 · 四包各自 `tsc --noEmit -p tsconfig.json` 与 `node scripts/v220/runtime-gate.mjs --web-dist apps/tally-web/dist` | Host、Business、contracts、Web 全部退出 0，运行时检查无发现。范围为还原的本版源文件。未另跑全量旧业务与旧 Web 套件 |
| #775 · `node tests/v220/cutover/smoke.mjs` 及另一次 `--browser` | 两次均退出 0，786 文件。前者另验冷重开，后者用真实 Chromium 创建项目、版本、会话并刷新续聊。两次均拒绝被修改的安装 |

各行有重叠，不累加。SDK 校验通过。原始归档 SHA-256 `c3607b166123ffd32afa25377b418a3af0c77978e98b5f936760ec72a6bf0e81`，核心 `5ea2a438f891cd7302b5e0764afa6bb35f341444166907e63ca48a233334e4d3`。对照上游 5406e32195e79971100d77eb7d1e1fdfdfe8c7d8 的 consumer-kit/distribution 四个文件后，运行 sdk-install.mjs --offline 和 sdk-check.mjs。独立目录重装锁一致，SDK_CONSUMER_CHECKED 0.11.11，锁 `aec24a4120dc8bb1ffc41b9f7cef0948a9a323ab363b17795ab6543fe0529461`。

## 2. 本轮修复与反例

### H04 多进程结果发布

在独立测试进程中对 result- 文件写入注入 200 ms 延迟，先打开文件、等待、再写入并关闭。原版五进程用例在 fixtures.mjs:252 出现 Unexpected end of JSON input。已有 Windows 连跑成功无法排除该时间窗口。修复对成功、拒绝、启动失败及屏障超时统一处理，先用 wx 写同目录的 .pending 文件，关闭后改名。父进程依旧只读最终文件，断言与计数不变。文件写入异常独立于领取异常。相同延迟覆盖临时文件，4/4 实进程竞争测试通过。此修复尚未在 Windows 复验。保留 #741 的原评审对象，后续集成需包含该增量并按实际组合重验。

### H06 写后列表延迟

接受原回交作为**一次限定实测**。三次创建各经历一次旧列表，恢复时沿用原请求与已发送记录。实际写入总数为建单 3、加边 1、关闭 3。未见重复创建。云端再次通过 GitHub 核对以下对象的身份、标记与 closed/completed。

| 对象 | ID | 关闭时间 UTC |
|---|---|---|
| [#3](https://github.com/kaicreator-mm/tally-reps-test/issues/3) | 7163254979 | 2026-12-21T18:16:59Z |
| [#4](https://github.com/kaicreator-mm/tally-reps-test/issues/4) | 7163307326 | 2026-12-21T18:16:52Z |
| [#5](https://github.com/kaicreator-mm/tally-reps-test/issues/5) | 7163336587 | 2026-12-21T18:16:45Z |

#4 blocking → #5、#5 blocked_by → #4 和回执 `6d84029b0c7d0690dbdd6e18e094a8e38d63688a0e6b9e1e6ce9a9c03c4b585e` 来自原本地双向读回。当前云端 Issue 接口未返回原生边，未据此另签独立证明。已用完一次性授权，禁止重放。

本目录 [控制器](./H06-CONTROL.mjs) 在预期前缀完整、已有对象均仍开放且仅缺新 Issue 时，分别等待 250、500、1000 ms 后重验目标并只读盘点。无新 POST 或 PATCH。超限保持未知，重复调用沿用日志。重复对象、身份不符或单边依赖不能凭等待通过。原脚本 3/3。增加延迟、超限后恢复、身份不符三个用例后，修复前 4/6，修复后 6/6。仅用假 API 与 #757 真实离线 probe，未向测试仓写入。

```sh
H06_PROBE=/absolute/path/to/757/tests/v220/nodes/H06/probe.mjs node --test H06-CONTROL.test.mjs
```

### M01 安装复现

Linux pin `3816d7000697448feb8337c6c8bf0f7947e72d3f73dece846412f3028afb5b56` 与原值一致。Windows 回交 `01dd13346bb4f2dfed1fc4b7e176dfe1170dded5571810fce34cef4aeaceacab`。[清单实现](https://github.com/kaicreator-mm/tally/blob/6cdd4e7cbb6367edd8f24fa3cb6015c3136c65d3/scripts/v220/package/integrity.mjs) 将 platform、arch、Node 模块 ABI 和逐文件摘要一起计算。跨平台 pin 预期不同。文件数相同不能证明逐文件等价，不跨设备复用批准。

保留隔离子环境。Windows 用户级 Playwright 依赖 APPDATA 时，用 PYTHON 指向已核准、可自行导入 Playwright 的虚拟环境解释器。不把整个用户配置目录传给安装版。Linux 首次选到缺少实际浏览器的系统启动脚本，改用临时安装的 Chromium 141，显式指定 CHROMIUM_PATH 后通过。SDK 首次安装因精简 PATH 缺 npm 入口退出，补齐固定 npm 的入口后用全新目录离线复核。首次 Web 构建遗漏基线 i18n/index.ts，按同一提交原字节补入后通过。未改依赖版本、应用入口或断言。

## 3. 资格边界

- U1 的隔离有状态服务与真实子进程测试中，原操作 `47cb649533653183158628efbd0d73a665e4d368607c058d11a295d5e300dd3e` 外部提交一次。存活写者被拒绝接管，读回中断后恢复，原结果修订 13，下一合法操作修订 9，均 SUCCEEDED、acknowledged。发送前中断零提交。U4 回归含 67 键、86 边和 359/360 标题边界。两项均留给独立方按冻结合同核对。
- U2L 的 Linux 联合读数为 A 暂停在 3，B 从 3 增到 8，恢复后 A 到 4。U2W 只有 Windows 宿主与受控用例。两平台均缺三身份、系统强制隔离、受信进程服务与宿主退出留子的组合实证。保持真实 Builder 停用。
- U3 仍缺真实旧写者排空、撤权、17 个效果逐项对应和新代次回退。不得切换。未有受信 CLI、模型预算和首版观测，不计提效。
- [V01](https://github.com/kaicreator-mm/tally/issues/726) 由独立主体预注册同任务三组对照后开展安装验收。[Z01](https://github.com/kaicreator-mm/tally/issues/728) 独立复核原生 48 项 120 边、当前提交、逐项 CI、评审、安装与交付。既有核对只作为输入。关闭与发布资格分别判定。
