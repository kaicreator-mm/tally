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

## 旧链切换边界

[17 项意图、效果和替代模块](../../../apps/tally-host/src/cutover/index.ts) 供核查。控制器只能根据实际的独立证据调用 drain、switchGeneration、confirm 和 revertGeneration。排空时核对旧身份已撤权、在途动作清空、17 项逐条回执及宿主未决记录。目标安装、U1 及恢复点需在接管前验证。写者必须在同一事务中核对代次。接管中断后先读回原操作，确认唯一代次及恢复性读写，回退取得新代次。

这些函数没有对外 HTTP 切换入口。独立控制器和真实系统另行核实代次及权限。新建本地空安装不会接管旧仓库或发布。登记的迁移意图、受控故障注入和本地读写结果均不能代替 17 项真实效果验收。
