# v2.2.0 R3 · 取源故障逐项核对

2026-12-22 UTC+8 · [版本 #670](https://github.com/kaicreator-mm/tally/issues/670) · [原候选表](./CANDIDATES.md) · [回交核验](./RETURN-R3.md)

**远端 FAIL，检出 ENV_BLOCKED，后续测试 NOT_RUN。** 逐个回读 46 个开发草案的 head、目标分支和 GitHub 上的 `ci/woodpecker/pr/ci`，26 success，20 failure。#775 是 H04 的附加修复草案，单独计数。原有 20 项中 6502 有 8 项，6503 有 12 项。新增 #1126 在 6502 上同样失败。

每行均取自项目在 Drive 的流水线编号目录下的 `failure.log`。日志标题中的 SHA 是空值，核对使用实际 fetch 的完整对象、GitHub 头提交和状态链接三者。未使用别的流水线代替。所有行均符合以下观察。

- 工作流 ci 首个失败步骤 git，调用 `git fetch --no-tags --depth=1 --filter=tree:0 origin +<SHA>:`。
- 首个错误为 `Failed to connect to github.com:443 over proxy … Could not connect to server`。每条有初次失败与三次内部重试，共四次连接失败，最终退出 128。未进入源码检查。
- 只能确定两个执行端经代理连接失败。代理服务、路由、配置的具体故障点需要在执行端核实。H04 的读空异常发生在另一条本机测试路径。

| 任务 | PR | 候选 SHA | 流水线 | Agent | git 步骤 ID | 退出码 |
|---|---|---|---|---|---|---|
| [H05](https://github.com/kaicreator-mm/tally/issues/698) | [#752](https://github.com/kaicreator-mm/tally/pull/752) | `31f1d352d6d5a33d8b0729dde3a157861658b60d` | [1105](https://ci.kaicreator.com/repos/12/pipeline/1105/1) | 6502 | 38077 | 128 |
| [E01](https://github.com/kaicreator-mm/tally/issues/705) | [#756](https://github.com/kaicreator-mm/tally/pull/756) | `ae92a289525461c4599a594184b8a9a7cb58c65f` | [1106](https://ci.kaicreator.com/repos/12/pipeline/1106/1) | 6503 | 38089 | 128 |
| [H06](https://github.com/kaicreator-mm/tally/issues/713) | [#757](https://github.com/kaicreator-mm/tally/pull/757) | `f84a5a91846fa9f3e3069746244e5374655f9a8a` | [1107](https://ci.kaicreator.com/repos/12/pipeline/1107/1) | 6502 | 38101 | 128 |
| [E03](https://github.com/kaicreator-mm/tally/issues/709) | [#758](https://github.com/kaicreator-mm/tally/pull/758) | `c592dfd2dd5614ecbf8cc96e833d76186a0d4f32` | [1108](https://ci.kaicreator.com/repos/12/pipeline/1108/1) | 6502 | 38113 | 128 |
| [W02](https://github.com/kaicreator-mm/tally/issues/714) | [#759](https://github.com/kaicreator-mm/tally/pull/759) | `3694380f7183f186f74a96b00f5f2fc401e17b31` | [1109](https://ci.kaicreator.com/repos/12/pipeline/1109/1) | 6502 | 38125 | 128 |
| [E02](https://github.com/kaicreator-mm/tally/issues/710) | [#760](https://github.com/kaicreator-mm/tally/pull/760) | `d80d86d4778a80e374d4516bef8d8ad38ba8b7c1` | [1110](https://ci.kaicreator.com/repos/12/pipeline/1110/1) | 6503 | 38137 | 128 |
| [H10](https://github.com/kaicreator-mm/tally/issues/716) | [#761](https://github.com/kaicreator-mm/tally/pull/761) | `03081af19df1ee17905451a6008295f1372b5674` | [1111](https://ci.kaicreator.com/repos/12/pipeline/1111/1) | 6502 | 38149 | 128 |
| [B06](https://github.com/kaicreator-mm/tally/issues/711) | [#762](https://github.com/kaicreator-mm/tally/pull/762) | `d4c61ec09192af31cced75dee8ec21e2ce974463` | [1112](https://ci.kaicreator.com/repos/12/pipeline/1112/1) | 6503 | 38161 | 128 |
| [D01](https://github.com/kaicreator-mm/tally/issues/712) | [#763](https://github.com/kaicreator-mm/tally/pull/763) | `3ea6dadfca2fd9f3577ac2c781a5676a137ca76d` | [1113](https://ci.kaicreator.com/repos/12/pipeline/1113/1) | 6502 | 38173 | 128 |
| [E05](https://github.com/kaicreator-mm/tally/issues/715) | [#764](https://github.com/kaicreator-mm/tally/pull/764) | `0629a9a2d1d114e9236cad31ca1316d0f60b8dcb` | [1114](https://ci.kaicreator.com/repos/12/pipeline/1114/1) | 6503 | 38185 | 128 |
| [W04](https://github.com/kaicreator-mm/tally/issues/718) | [#765](https://github.com/kaicreator-mm/tally/pull/765) | `2b0c998331651324099db8fdc292b4b96b91bfef` | [1115](https://ci.kaicreator.com/repos/12/pipeline/1115/1) | 6503 | 38197 | 128 |
| [D02](https://github.com/kaicreator-mm/tally/issues/717) | [#766](https://github.com/kaicreator-mm/tally/pull/766) | `9e79716e9e02ee1fbc268d1aa391fdec2cf49c6e` | [1116](https://ci.kaicreator.com/repos/12/pipeline/1116/1) | 6503 | 38209 | 128 |
| [W06](https://github.com/kaicreator-mm/tally/issues/720) | [#767](https://github.com/kaicreator-mm/tally/pull/767) | `dd748787ced706ebb74c93b282365d17f70df26e` | [1117](https://ci.kaicreator.com/repos/12/pipeline/1117/1) | 6503 | 38221 | 128 |
| [W07](https://github.com/kaicreator-mm/tally/issues/721) | [#768](https://github.com/kaicreator-mm/tally/pull/768) | `56a7d41959dbd41549ef798fb71c0b35d0ec61c6` | [1118](https://ci.kaicreator.com/repos/12/pipeline/1118/1) | 6502 | 38233 | 128 |
| [W09](https://github.com/kaicreator-mm/tally/issues/725) | [#769](https://github.com/kaicreator-mm/tally/pull/769) | `d5793feb3787c4f03332dcda6123b31efebd6bd0` | [1119](https://ci.kaicreator.com/repos/12/pipeline/1119/1) | 6503 | 38245 | 128 |
| [W08](https://github.com/kaicreator-mm/tally/issues/722) | [#770](https://github.com/kaicreator-mm/tally/pull/770) | `8cea3d51e8308f9aef7974e0775fc7e2defaf16c` | [1120](https://ci.kaicreator.com/repos/12/pipeline/1120/1) | 6503 | 38257 | 128 |
| [W05](https://github.com/kaicreator-mm/tally/issues/719) | [#771](https://github.com/kaicreator-mm/tally/pull/771) | `64f02a7965c98a549c8dea6563a5af0c67624caa` | [1121](https://ci.kaicreator.com/repos/12/pipeline/1121/1) | 6503 | 38269 | 128 |
| [I01](https://github.com/kaicreator-mm/tally/issues/724) | [#772](https://github.com/kaicreator-mm/tally/pull/772) | `52794e7c8e1bfe04806ca8b857e09276d7350902` | [1122](https://ci.kaicreator.com/repos/12/pipeline/1122/1) | 6502 | 38281 | 128 |
| [I02](https://github.com/kaicreator-mm/tally/issues/723) | [#773](https://github.com/kaicreator-mm/tally/pull/773) | `290f588d693841b6f7a7f7a042e5bb6a5ca153c0` | [1124](https://ci.kaicreator.com/repos/12/pipeline/1124/1) | 6503 | 38305 | 128 |
| [M01](https://github.com/kaicreator-mm/tally/issues/727) | [#774](https://github.com/kaicreator-mm/tally/pull/774) | `6cdd4e7cbb6367edd8f24fa3cb6015c3136c65d3` | [1125](https://ci.kaicreator.com/repos/12/pipeline/1125/1) | 6503 | 38317 | 128 |
| [H04 Δ](https://github.com/kaicreator-mm/tally/issues/693) | [#775](https://github.com/kaicreator-mm/tally/pull/775) | `ca2c1c647f6e6005125d39a13bceddc29b7d242b` | [1126](https://ci.kaicreator.com/repos/12/pipeline/1126/1) | 6502 | 38329 | 128 |

## 恢复顺序

1. 在 6502、6503 的实际执行环境中分别核查现有代理服务与路由。使用原代理和相同只读检出身份，对仓库执行 `git ls-remote --exit-code https://github.com/kaicreator-mm/tally.git refs/heads/version/v2.2.0`。不要输出认证配置、绕开既有策略或更改产品工作流。
2. 两端连通后，先重新核对 #752 头提交与原 PR 事件。通过 Woodpecker 原生重试验证检出和后续全部步骤。核对实际 fetch 的 SHA 与新状态记录。若继续失败，按新的首错处理并停止该组。
3. 其余行只重试仍有效、头未变且未成功的 PR。发生替换或前置变动时，重新核验叠置关系并用新 SHA 取证。保留原失败和新 ID。禁止空提交刷状态、自动合并、重发业务写操作或将手工其他上下文标成 PR 成功。

本轮未重跑旧流水线。#1126 由 #775 的真实差异触发。控制面恢复前，原 20 项保留 implementing。原 26 项 review-ready 仍需独审。
