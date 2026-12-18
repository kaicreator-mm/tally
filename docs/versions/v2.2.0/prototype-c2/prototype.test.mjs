import { JSDOM, VirtualConsole } from "jsdom";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const html = readFileSync("Tally-v2.2.0-C2-LLM.html", "utf8");
const vc = new VirtualConsole(),
  errors = [];
vc.on("jsdomError", (e) => {
  errors.push(e.message);
  console.error(e.message);
}).on("error", (e) => {
  errors.push(String(e));
  console.error(e);
});
const dom = new JSDOM(html, {
  runScripts: "dangerously",
  virtualConsole: vc,
  pretendToBeVisual: true,
  beforeParse(w) {
    w.scrollTo = () => {};
    w.HTMLDialogElement.prototype.showModal = function () {
      this.open = true;
    };
    w.HTMLDialogElement.prototype.close = function () {
      this.open = false;
    };
  },
});
const doc = dom.window.document;
const flush = () => new Promise((resolve) => setTimeout(resolve, 45));
const find = (s) => doc.querySelector(s);
const hit = async (s) => {
  let b =
    typeof s === "string" && s.startsWith(".")
      ? find(s)
      : [...doc.querySelectorAll("button,label,summary")].find((e) =>
          typeof s === "string"
            ? e.textContent.trim() === s
            : s.test(e.textContent),
        );
  if (!b || b.disabled)
    throw Error(
      "Not actionable " + s + " " + find("#root").textContent.slice(-400),
    );
  b.click();
  await flush();
};
let checks = 0;
function ok(s) {
  let t = find("#root").textContent;
  assert(t.includes(s), "missing " + s + ": " + t.slice(-220));
  checks++;
}
await flush();
assert.equal(doc.querySelectorAll("nav button").length, 9);
ok("确认订单导出范围");
await hit(/判断依据/);
ok("P36-EXPORT");
await hit(/按最新数据重建/);
assert(doc.querySelectorAll("input")[1].checked);
await hit("确认并继续");
ok("正在修改导出任务处理器");
await hit("暂停");
ok("运行已暂停");
await hit("恢复");
await hit("查看首次验证");
ok("重复提交失败");
await hit("查看复验结果");
ok("候选已通过独立验证");
await hit("核对验证结果");
ok("1,284 单");
ok("4 / 4 通过");
await hit(/第 1 次 · c14a280/);
ok("3 / 4 通过");
ok("同一任务生成两份文件");
await hit("查看最新复验");
ok("4 / 4 通过");
await hit("查看交付资格");
ok("未取得发布许可");
ok("未发布");
await hit("任务");
await hit("Task DAG");
ok("选择项目与版本后查看依赖");
await hit(/查看 Atlas/);
ok("验收通过");
await hit("重置演示");
await hit("确认重置");
ok("重启后，应该导出哪些订单？");
await hit(/评审公共接口/);
ok("保留独立入口");
await hit("确认方案");
ok("已保留独立入口");
await hit("返回工作台");
ok("确认订单导出范围");
await hit(/确认 Relay 正式发布/);
await hit("检查授权目标");
ok("确认模拟授权");
await hit("取消");
ok("检查授权目标");
await hit("新需求");
await hit("缺陷修复");
await hit("开始修复");
ok("已在授权范围本地领取");
await hit("治理");
await hit("模型与规则");
ok("未启用");
await hit("设置");
await hit("切换外观");
ok("深色模式");
await hit("项目");
await hit(/v2.1.0历史版本/);
ok("这个版本还没有相关记录");
await hit("切换版本");
ok("CSV 表头");
await hit("需求");
await hit("新需求");
await hit("自由草稿");
let input = find("textarea");
Object.getOwnPropertyDescriptor(
  dom.window.HTMLTextAreaElement.prototype,
  "value",
).set.call(input, "增加可访问性检查");
input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
await flush();
await hit("自由草稿");
assert.equal(input.value, "增加可访问性检查");
await hit("订单导出");
await hit("自由草稿");
assert.equal(input.value, "增加可访问性检查");
await hit("保存草稿");
ok("增加可访问性检查");
await hit("工作台" + doc.querySelector("nav em").textContent);
await hit("稍后处理");
ok("稍后处理");
await hit(/确认订单导出范围/);
ok("恢复原快照");
await hit("确认并继续");
await hit("查看首次验证");
await hit("查看复验结果");
await hit("核对验证结果");
ok("1,248 单");
await new Promise((r) => setTimeout(r, 4300));
await hit(/CSV 表头修复/);
ok("2 / 2 通过");
await hit("需求");
await hit("新需求");
await hit("缺陷修复");
await hit("查看已有任务");
ok("已验证");
await hit("重置演示");
await hit("确认重置");
await hit("新需求");
await hit("订单导出");
await hit("提交需求");
ok("重启后，应该导出哪些订单？");
await hit(/按最新数据重建/);
await hit(".picker");
await hit(/^Relay\s*v1/);
ok("允许 Relay 发布到生产环境？");
await hit(".picker");
await hit(/^Atlas\s*v2/);
assert(doc.querySelectorAll("input")[0].checked);
await hit(".picker");
await hit(/^Relay\s*v1/);
await hit("检查授权目标");
await hit("确认模拟授权");
ok("已授权 · 未执行");
ok("未发布");
await hit("返回工作台");
ok("当前范围没有待办");
await hit("重置演示");
await hit("确认重置");
await hit("运行监控");
await hit(/发布准备/);
await hit("Task DAG");
await hit(/查看 Relay/);
ok("返回全部项目监控");
await hit("运行监控");
assert.equal(find(".picker").textContent.trim(), "全部项目");
ok("断点续传与去重");
ok("消息重试与超时策略");
await hit("返回工作台");
ok("确认订单导出范围");
await hit("交付");
ok("候选尚未生成");
ok("当前基线 · 72db81a");
await hit(/CSV 表头修复/);
ok("当前基线 · c6119be");
await hit(/发布准备/);
ok("候选提交");
ok("a7c139e");
await hit("重置演示");
await hit("确认重置");
await hit("设置");
ok("LLM 配置");
await hit(/^本机兼容服务/);
ok("127.0.0.1:11434/v1");
const saveModel = () =>
  [...doc.querySelectorAll("button")].find(
    (e) => e.textContent === "保存模型配置",
  );
assert(saveModel().disabled);
await hit("模拟连接失败");
await hit("模拟检查");
ok("连接不可用");
assert(saveModel().disabled);
await hit("模拟连接失败");
await hit("模拟检查");
ok("模拟检查通过");
assert(!saveModel().disabled);
const change = (e, val) => {
  Object.getOwnPropertyDescriptor(
    dom.window.HTMLInputElement.prototype,
    "value",
  ).set.call(e, val);
  e.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
};
change(find(".fields input"), "65536");
await flush();
ok("请检查端口");
assert(saveModel().disabled);
change(find(".fields input"), "9999");
await flush();
assert(saveModel().disabled);
await hit("模拟检查");
await hit("保存模型配置");
ok("全局 r2");
await hit(/^工作台/);
await hit("确认并继续");
ok("启动配置 · 本机兼容服务 · local-code-small · 全局 r2");
await hit("暂停");
await hit("设置");
await hit(/^关闭生成使用/);
await hit("保存模型配置");
ok("全局 r3");
await hit("任务");
await hit("运行监控");
ok("启动配置 · 本机兼容服务 · local-code-small · 全局 r2");
ok("127.0.0.1:9999 · 无需凭据");
await hit(/CSV 表头修复/);
await hit("开始修复");
await hit(".dialogBody .btn.primary");
ok("未启用生成模型");
await hit("检查项目策略");
const pol = find(".binding select");
pol.value = "cli";
pol.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
await flush();
await hit("保存项目策略");
await hit("开始修复");
await hit(".dialogBody .btn.primary");
ok("启动配置 · 本地 Codex CLI · 经济型 · 项目预设");
await hit("设置");
ok("固定本地 Codex");
await hit("重置演示");
await hit("确认重置");
await hit("设置");
ok("全局 r1");
assert.equal(doc.querySelectorAll("input[type=password]").length, 0);

await hit(/^关闭生成使用/);
await hit("保存模型配置");
await hit(/^工作台/);
await hit(/确认 Relay 正式发布/);
await hit("新需求");
await hit("缺陷修复");
await hit("开始修复");
await hit("返回");
ok("允许 Relay 发布到生产环境？");
assert.equal(find(".picker").textContent.trim(), "全部项目");
await hit(/确认订单导出范围/);
await hit(/按最新数据重建/);
await hit("确认并继续");
await hit("前往模型设置");
await hit(/^本地 Codex CLI使用/);
await hit("模拟检查");
await hit("保存模型配置");
await hit("返回工作台");
assert(doc.querySelectorAll("input")[1].checked);
ok("确认并继续");
await hit("确认并继续");
await hit("查看首次验证");
await hit("查看复验结果");
await hit("核对验证结果");
ok("1,284 单");
assert.equal(errors.length, 0);
assert(!doc.querySelector("script[src],link[href],iframe,img[src]"));
console.log(
  "PASS assertions",
  checks,
  "+ 9 entries, radio, no external loading tags, 0 errors",
);
dom.window.close();
