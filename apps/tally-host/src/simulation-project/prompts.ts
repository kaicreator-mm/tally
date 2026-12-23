// Fixed prompt builders for the two model calls of the rehearsal (spec, implementation). The text is
// host-owned: the model is told exactly what envelope to answer with and what the CSV contract is, and
// is told explicitly that no self-declared verification counts. The host still validates everything.

export const SIM_KIND='orders-csv-static-web'
export const SPEC_HEADINGS=['## 需求','## 架构','## 验收'] as const

export type SpecInput={title:string,requirements:string,constraints?:string[]}
export type Prompt={system:string,user:string}

const COMMON_RULES=[
 '只输出一个 JSON 文档,不得在 JSON 之外输出任何文字、解释或代码围栏以外的内容。',
 '不得声称或暗示任何验证、测试或验收已经通过;真实结局由宿主执行决定,你无权判定。',
 '不得要求网络访问、远程脚本、外部字体或任何远程资源;这是一个纯本地静态项目。',
 '不得输出除 JSON 结构以外的状态声明(status/passed/verdict 等自评字段会被忽略)。',
].map(line=>'- '+line)

export function specPrompt(input:SpecInput):Prompt{
 const constraints=(input.constraints??[]).map(c=>'- '+c).join('\n')
 return {system:[
  '你是需求与架构助理,为一个独立演练项目(订单 CSV 导出静态 Web 小项目)撰写结构化需求/架构文档与验收清单。',
  ...COMMON_RULES,
 ].join('\n'),
 user:[
  '项目标题:'+input.title,
  '需求描述:',
  input.requirements,
  constraints?'附加约束:\n'+constraints:'',
  '',
  '请只返回一个 JSON 对象,结构如下:',
  '{',
  '  "markdown": "结构化 Markdown 全文(字符串)",',
  '  "acceptance": [ {"id":"TS-01","title":"...","detail":"..."} ]',
  '}',
  '',
  'markdown 必须包含且仅使用以下小节标题(逐字):',
  ...SPEC_HEADINGS.map(s=>'- '+s),
  'acceptance 规则:id 形如 TS-01 且唯一;title 非空不超过 200 字;detail 不超过 2000 字;总数 1..24。',
  '验收条目描述可客观检验的行为(如 BOM、CRLF、逗号/引号/换行转义、行列完整),不描述主观评价。',
 ].filter(Boolean).join('\n')}}

const CSV_CONTRACT=[
 'csv.js 必须导出具名函数 ordersToCsv(rows),契约逐字如下,不得更改名称、参数或语义:',
 '- rows 是对象数组,各对象字段一致;ordersToCsv 返回一个字符串。',
 '- 输出以 BOM(U+FEFF) 开头;行结束符为 CRLF;最后一行以 CRLF 结尾。',
 '- 表头取第一行对象的键,按声明顺序;每行输出的列数与表头一致,缺失字段输出空字符串。',
 '- 单元格用 String(value) 转为文本(数字不得本地化格式化,如 1200 → "1200"、19.5 → "19.5")。',
 '- 若单元格包含英文逗号、双引号、CR 或 LF,整格用双引号包裹,内部双引号翻倍(RFC 4180)。',
 '- rows 为空数组时仅返回 BOM。',
].map(line=>'- '+line).join('\n')

const FILE_RULES=[
 '- index.html:必须含 <meta http-equiv="Content-Security-Policy" content="default-src \'self\'; connect-src \'none\'">;',
 '  不得出现内联脚本、内联事件(on*=)、iframe/object/embed/base、javascript: 或任何 http(s)://、//、data: 外链;',
 '  脚本只允许 <script type="module" src="app.js"></script>。',
 '- styles.css:纯本地样式,不得 @import 或 url() 引用远程资源。',
 '- app.js:浏览器端模块脚本(可用 import 引 ./csv.js);禁止 fetch/XMLHttpRequest/WebSocket/EventSource/sendBeacon/eval/new Function/动态导入/document.write/Worker。',
 '  必须提供 id="download-csv" 的下载按钮;生成后启用。点击时必须把 ordersToCsv 的原始返回值直接放入',
 '  new Blob([原始返回值],{type:"text/csv;charset=utf-8"}),以 orders.csv 下载;不得从 textarea.value 取下载字节,',
 '  不得移除 BOM 或把 CRLF 规范化。textarea 仅用于显示;复制路径也应尽量使用原始返回值。',
 '- csv.js:纯函数模块,除 export 声明外不得有任何 import;遵守上方 CSV 契约。',
 '- csv.test.mjs:用 node:test 与 node:assert/strict,只允许 import "node:test"、"node:assert/strict"、"./csv.js";',
 '  必须至少注册一个测试,覆盖 BOM、CRLF、逗号、引号、换行、完整行列;禁止任何其他导入与网络。',
 '- README.md(可选):简要说明运行方式。',
].map(line=>'- '+line).join('\n')

export function implementationPrompt(input:{specDigest:string,acceptance:ReadonlyArray<{id:string,title:string,detail:string}>,feedback?:string}):Prompt{
 const acceptanceList=input.acceptance.map(a=>'- '+a.id+' '+a.title+(a.detail?':'+a.detail:'')).join('\n')
 return {system:[
  '你是实现助理,为独立演练项目(订单 CSV 导出静态 Web 小项目)按给定需求与 CSV 契约交付六个以内的静态文件。',
  ...COMMON_RULES,
 ].join('\n'),
 user:[
  '已审定需求文档摘要的 sha256:'+input.specDigest,
  '必须满足的验收条目:',
  acceptanceList,
  input.feedback?'上一轮宿主实测反馈(必须修复):\n'+input.feedback:'',
  CSV_CONTRACT,
  '文件白名单(只允许这些名字,扁平无目录):index.html, styles.css, app.js, csv.js, csv.test.mjs, README.md(可选)。',
  '硬性规则:',
  FILE_RULES,
  '',
  '请只返回一个 JSON 对象:',
  '{"files":{"index.html":"...","styles.css":"...","app.js":"...","csv.js":"...","csv.test.mjs":"...","README.md":"..."}}',
  '每个值是完整文件全文;不得省略必交文件,不得加目录前缀,不得输出 JSON 以外的内容。',
 ].filter(Boolean).join('\n')}}
