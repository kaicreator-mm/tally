# Tally v2.2.0 本地候选安装

面向受控的开发和验收环境。使用已验证的 Node 24、锁定依赖与本机平台的私有 DomainHarness 0.11.11。安装目录包含私有运行依赖，只在获准的设备生成和使用。不要推送制品、密钥、数据库或依赖目录。

在已通过 SDK 校验的候选根目录执行下列命令，先把 OUT、DATA 替换为现有父目录下的两个全新路径。两者互不嵌套，均在源码树外。第一条命令构建、扫描 Web、复制新运行入口，输出平台、文件数量及 pin。通过可信渠道另存该摘要，后续使用同一个值替换 PIN。

```sh
node scripts/v220/package/stage.mjs OUT
node OUT/scripts/v220/package/start.mjs init DATA 4173 PIN
```

只在独立测试环境访问 http://127.0.0.1:4173/app/ ，先由获准用户完成首次注册。关闭时用 Ctrl+C 正常释放写锁。重启用下列命令。

```sh
node OUT/scripts/v220/package/start.mjs open DATA 4173 PIN
```

入口校验安装清单与数据连续性，检查当前代次和写锁。锁仍在、身份漂移、制品漂移或切换中断时必须先核实现场。不要清库、删除锁或重新初始化绕过核查。离线构建不接受真实凭据。未接入的模型、审批、远程仓库和部署服务保持不可用。开发服务器仅用于查看 Web，真实联测使用上述同源入口。

## 验证

```sh
node scripts/v220/verify.mjs --task M01
node tests/v220/cutover/smoke.mjs
node tests/v220/cutover/smoke.mjs --browser
```

最后一项需要 Python Playwright 和 Chromium。用 CHROMIUM_PATH 指定浏览器，必要时用 PYTHON 指定解释器。仅在临时目录内首次注册。脚本会核对真实页面、模拟修改安装文件并验证启动拒绝，最后清理自己的目录。

## 本机长期启停（Windows）

`start-local.ps1`、`status-local.ps1`、`stop-local.ps1`、`restart-local.ps1` 与 `local-host.mjs` 位于源码 `scripts/v220/package/`，只调用本机 Node 24 与 Windows PowerShell，不下载运行时、不注册服务或开机自启、不保存凭据。`stage.mjs` 会将它们与 `start.mjs`、`integrity.mjs` 一并复制到 OUT 的 `scripts/v220/package/`，因此日常可直接使用验收制品内的同名脚本；脚本用 `-Out` 指向已核验的安装目录。路径参数可以是绝对路径，也可以相对当前工作目录；脚本自身资源按脚本位置解析，因此可从任意目录执行（下例在仓库根目录执行，在其他目录把脚本路径换成绝对路径即可）。

`local-host.mjs` 是受控启动器：它为 `start.mjs` 子进程保留 stdin 管道不关闭（避免 stdin 关闭触发退出），写入实例元数据并按匹配的停止控制文件请求优雅关闭（关闭子进程 stdin、等待其释放写锁后退出）。数据旁的 `<DATA>.local-host` 目录保存 `state.json`（Out、Data、Port、Pin、supervisorPid、childPid、instanceId、mode、generation、origin 等归属信息）、`stop.request.json` 控制文件和 `host.log`。不要手改或删除正在运行实例的元数据、锁或数据。

先完成附录 D 的打包并保存可信 pin，再按下列方式启动。首次仅允许对同时不存在 `DATA` 与 `DATA.continuity` 的全新路径显式使用 `-Init`；之后一律默认 `open`。启动会拒绝已有实例元数据、已占用端口（只拒绝，不触碰占用方）或非全新数据上的 `-Init`。

```powershell
# 首次：仅全新 DATA 与 DATA.continuity
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts\v220\package\start-local.ps1 `
  -Out C:\path\to\OUT -Data C:\path\to\DATA -Port 4173 -Pin <PIN> -Init

# 日常：默认 open
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts\v220\package\start-local.ps1 `
  -Out C:\path\to\OUT -Data C:\path\to\DATA -Port 4173 -Pin <PIN>

powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts\v220\package\status-local.ps1 `
  -Out C:\path\to\OUT -Data C:\path\to\DATA -Port 4173 -Pin <PIN>

powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts\v220\package\stop-local.ps1 `
  -Out C:\path\to\OUT -Data C:\path\to\DATA -Port 4173 -Pin <PIN>

powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts\v220\package\restart-local.ps1 `
  -Out C:\path\to\OUT -Data C:\path\to\DATA -Port 4173 -Pin <PIN>
```

- `status-local.ps1` 核对元数据中的 Out/Data/Port/Pin，通过进程命令行与父子关系确认 supervisorPid/childPid 归属，再请求回环 `http://127.0.0.1:PORT/app/`（期望 200）与未登录 `http://127.0.0.1:PORT/api/v1/session`（期望 401）。退出码：`0` 已运行且通过核验，`1` 未运行，`2` 归属或健康核验失败。
- `stop-local.ps1` 只在归属核验通过后写入匹配的 `stop.request.json`，由 supervisor 关闭子进程 stdin 并等待退出；不向未知进程发信号或强制结束。超时或归属不符会失败并保留现场供核查。退出码：`0` 已停止，`1` 未运行或等待超时，`2` 拒绝（元数据或进程归属未通过）。
- `restart-local.ps1` 在存在实例元数据时先执行同样的校验与优雅停止，再以 `open` 启动；停止失败或残留元数据时中止，不会使用 `-Init`。
- 启动失败时脚本只清理由本次 `instanceId` 创建且确认进程已退出的失败元数据，保留 `host.log`；遗留的 `ready`/`exited` 元数据、未知写锁或缺失见证必须先核实现场，不要清库、清锁或重新初始化。

浏览器访问 `http://127.0.0.1:PORT/app/`。持久实例的首个账户留给 Owner 在本机自行注册，脚本不设置默认密码；仅一次性测试库可注册测试用户。

## 旧链切换边界

[17 项意图、效果和替代模块](../../../apps/tally-host/src/cutover/index.ts) 供核查。控制器只能根据实际的独立证据调用 drain、switchGeneration、confirm 和 revertGeneration。排空时核对旧身份已撤权、在途动作清空、17 项逐条回执及宿主未决记录。目标安装、U1 及恢复点需在接管前验证。写者必须在同一事务中核对代次。接管中断后先读回原操作，确认唯一代次及恢复性读写，回退取得新代次。

这些函数没有对外 HTTP 切换入口。独立控制器和真实系统另行核实代次及权限。新建本地空安装不会接管旧仓库或发布。登记的迁移意图、受控故障注入和本地读写结果均不能代替 17 项真实效果验收。

## 由可信宿主挂载服务

默认命令行入口继续使用本地模式。它不从请求、配置文件、环境变量或命令行加载服务代码。需要业务服务的部署可由已获准的宿主进程调用安装目录内的同一入口。宿主须在导入前独立核验安装树和可信渠道提供的 pin，并保护安装目录免受其他写者修改。挂载代码运行在宿主权限下，不能来自项目工作区或浏览器。

```js
import {startInstalled} from './scripts/v220/package/start.mjs'

export async function openTally(location, pin, trustedServices) {
  const app = await startInstalled({mode:'open',location,port:'4173',pin}, trustedServices)
  return app
}
```

第二个参数为同步工厂。它只在安装清单、写锁、数据库和当前写者代次核验成功后运行一次，收到冻结的 `{origin,pin,generation}`。它按当前授权返回已有 registerRoutes 服务接口的子集。工作流用 `workflows`，会话准入用 `policy`，其他服务为 `catalog`、`workspace`、`deployment`、`credentials`、`gateway`、`log`。不允许重新指定 origin 或注册通用请求后门。服务应逐请求复核登录主体、目标和权限。禁止将密钥写入日志。没有服务时省略第二个参数。

启动返回 `{origin,pin,generation,stop}`。嵌入方管理进程生命周期，在关闭或切换前调用并等待 `app.stop()`。初始化已创建数据目录后若服务配置被拒绝，保留目录，排查后用 open 恢复。不要删除写锁。启用计划读取与草拟并不授予审批、发布、CLI 或部署权限。

M01 的隔离安装测试通过受控的需求样本检查真实 HTTP、身份、草案持久化、重开和拒绝路径。它不连接真实托管仓库或模型。生产仍需单独提供可信服务及双平台资格证据。

### 项目资料、蓝图与只读运维

同一工厂也可按需提供以下服务。参数及返回值以 [services.ts](../../../apps/tally-host/src/routes/services.ts) 为准。方法可同步或异步，使用闭包持有服务状态，无需绑定 this。每个方法都要以真实数据来源的作用域返回 `{scope,value}`。宿主根据会话确定 actor，根据本地项目授权和版本目录核对请求。服务须自行核对来源、权限和最新修订，不得把请求标签直接当作外部材料的身份。返回值只放允许展示的字段。不要把密钥放进名称、内容或其他字符串。

| 入口 | 工厂成员 | 约束 |
|---|---|---|
| GET settings | profiles.read(scope) | 项目作用域为 actor 与 projectId。返回配置列表，同类至多一条。服务可为未设置的类型提供 revision 0 的受控初始配置 |
| POST check、settings | profiles.probe(scope, config)、profiles.save(scope, config) | 两个方法返回布尔值。probe 只能从本机预批准的连接表解析端点，不得直接连接任意用户输入的地址。save 必须原子比较原 revision，成功时递增一并持久化。宿主复读确认 |
| POST settings，action 为 bind | bindRepository(scope, repository) | 仅接受 owner/repo 格式。服务独立核验目标、设备授权和账户，绑定后的项目目录必须可读回 |
| GET specifications、POST spec-action | specifications(scope)、decideSpec(scope, command) | 以下作用域额外包含 versionId 和 phase。文件内容使用 UTF-8 原字节的 SHA-256。命令包含 action、revision、pins，服务端仍需原子核对修订、逐文件批准、当前授权和实际效果。请求复核不能作为批准，发布不得自动重放 |
| GET evidence | evidence(scope) | 限测试流程。空列表表示没有用例，缺少服务显示本地资料 |
| GET runtime | runtime(scope)、inspect(scope, operation) | 限运维流程。inspect 仅预览 recover 或 rollback。无 deployment 时界面只读。写入仍经独立的部署授权、快照或操作摘要与执行记录核验 |

profiles 必须整组提供。启用配置前，宿主绑定当前登录、项目、类别、旧值与拟保存值，签发 60 秒的一次性检查结果。提交后即消耗，停用只接受空检查编号。重启或重新登录需重新检查。服务负责实际连接策略和原子写入，示例测试中的服务仅返回受控数据。

### 两个离线复现入口

以下脚本在开发验证环境运行。使用 Node 24 及已构建、受保护的本机制品目录，pin 须来自独立可信记录。脚本均自建并清理临时数据库，不接受生产数据目录。浏览器测试需 Python Playwright 与 CHROMIUM_PATH。可用 PYTHON 指定解释器。

```sh
node tests/v220/journeys/installed-services.mjs "$CURRENT_DIR" "$CURRENT_PIN"
node tests/v220/cutover/rehearse.mjs "$PRIOR_DIR" "$PRIOR_PIN" "$CURRENT_DIR" "$CURRENT_PIN"
```

第一项用临时服务验证交互和安装接线，不调用付费模型或实际发布。第二项跑两次代次变更，验证中断、旧制品拒绝、回退及数据保持。旧系统清单、U1 资格与控制面确认证词来自测试夹具，结果不授予真实切换资格。

### 连续性与外部写入

首次初始化同时创建 DATA 和相邻的 DATA.continuity 目录。将后者置于受保护的独立恢复策略下。回滚 DATA 时须保留最新连续性记录。旧版内置记录只有在独立控制面核实最新身份、代次与修订并停止全部写者之后才可迁移，缺失或无法证明时保持隔离。启动器不会从待恢复目录自动采信旧记录。双包演练只在刚刚核验过的临时库中离线搬移记录。整台主机连同见证目录一起还原，仍需要外部控制面发现。

宿主可提供 proposePatch，绑定消息区间摘要和当前图修订。界面只能提交服务端返回的变更摘要。变更生成新草案并清空前次审批，任务发布须重新通过独立审批与宿主权限检查。未配置执行策略时只保存摘要。workspace 修改需要可请求重验的原任务，保留已有未完成会话。重试同一命令必须使用原输入。任一未知外部结果应按原编号核对，未确认前不要改号重发。

profiles.save、bindRepository、decideSpec、decideEvidence 和 workflows.pause 接收带编号及代次的写入凭据。提供器须校验当前代次、主体、目标、授权及原始证据，拒绝过期操作，保证幂等和读回后再确认。退回、增补、确认、冻结与验收申请不会自动授予批准。生产切换还需独立控制面和实机验收。
