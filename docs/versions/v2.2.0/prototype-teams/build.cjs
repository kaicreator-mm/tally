const fs=require('node:fs'),path=require('node:path'),lucide=require('lucide');
const read=f=>fs.readFileSync(path.join(__dirname,f),'utf8');
const names='LogOut UserRoundCheck Cpu Server MonitorDot CodeXml ArrowDown FileCode2 MessagesSquare ChartNoAxesGantt SquareTerminal BadgeCheck CircleDot Ellipsis ListChecks PencilLine PanelsTopLeft FolderKanban Inbox Layers ListTodo ClipboardList GitBranch Activity FlaskConical PackageCheck Settings Boxes CircleHelp CircleCheck CircleAlert ArrowRight ChevronRight ChevronDown Plus History RotateCcw Play Pause Bot Send UserRound Clock FileText Check X Network List Columns3 LockKeyhole ScanEye Braces Pencil BookOpen ArrowLeft Megaphone Workflow RefreshCw FolderOpen Download Search Menu ArrowUpRight Terminal GitCommitHorizontal CircleCheck Check Check Check'.split(' ');
const paths=Object.fromEntries(names.map(name=>[name,lucide[name].map(([tag,a])=>'<'+tag+' '+Object.entries(a).map(([k,v])=>k+'="'+v+'"').join(' ')+'/>').join('')]));
const license=fs.readFileSync(path.join(path.dirname(require.resolve('lucide/package.json')),'LICENSE'),'utf8');
const out=`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">
<title>Tally · 项目工作台</title><link rel="icon" href="data:,">
<!-- Lucide ${license} --><style>${read('style.css')}</style><body><div id="app"></div><dialog></dialog><div id="toast" role="status"></div>
<script>'use strict';const paths=${JSON.stringify(paths)};
${['catalog.js','model.js','special.js','ui.js','chat.js','settings.js','app.js'].map(read).join('\n')}
</script></body></html>`;
fs.writeFileSync(process.argv[2]||'Tally-v2.2.0-Teams.html',out);
