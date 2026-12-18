// Build only the portable review copy. No browser-side imports.
const fs = require('node:fs');
const path = require('node:path');
const lucide = require('lucide');
const read = name=>fs.readFileSync(path.join(__dirname,name),'utf8');
const license = fs.readFileSync(path.join(path.dirname(require.resolve('lucide/package.json')),'LICENSE'),'utf8');
const selected = `LayoutDashboard Boxes Settings SlidersHorizontal CircleHelp RotateCcw CloudOff
ChevronDown ChevronRight ChevronLeft ArrowRight ArrowUpRight ArrowLeft ArrowDown
Building2 Layers FolderKanban Hammer PackageCheck Activity Blocks Check CircleCheck CheckCheck
FileText BookOpen Network GitBranch Box Monitor Cog ClipboardList ChartNoAxesCombined X TriangleAlert
FlaskConical Users Plus Download Save Send Copy History Menu RefreshCw Server ShieldCheck Wrench
ListChecks ShoppingCart Package Search GitCompareArrows BookOpenCheck Workflow FileBox Inbox
CircleDot Dot Cpu Archive Clock3 Library LockKeyhole ExternalLink Globe Database Zap Play Braces
ListFilter UserRound BadgeCheck Link2 Trash2 CornerDownRight CircleAlert ScanLine Cable Sparkles MessageSquareText CirclePause CirclePlay Redo2 ChevronUp FileCode2 GitFork Terminal ArrowDownToLine PackageOpen Beaker Timer List TreePine ClipboardCheck BrainCircuit Bot FileCheck2 CalendarCheck PanelsTopLeft CircleDotDashed CodeXml Component SlidersVertical GitCommitHorizontal FolderGit2 Cpu HardDrive Network History ArrowUpRight CircleX PanelRight X Search Filter ArrowUpDown Braces GitPullRequest ScrollText Gauge ScanEye`.split(/\s+/);
const icons = Object.fromEntries(selected.map(name=>[name,lucide[name].map(([tag,a])=>
  '<'+tag+' '+Object.entries(a).map(([k,v])=>k+'="'+v+'"').join(' ')+'/>').join('')]));
const scripts = ['resources.js','archive.js','blueprint.js','governance.js','qualification.js','workflow.js','model.js','intake.js','ui.js','engineering.js','review-ui.js','delivery.js','delivery-workspace.js','admin.js','workbench.js','settings.js','catalog.js','actions.js'].map(read).join('\n');
const page = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">
<link rel="icon" href="data:,"><title>Tally · 采购协同</title>
<!-- Lucide 1.8.0
${license}
-->
<style>${read('style.css')}
${read('workspace.css')}
${read('studio.css')}</style></head>
<body><div id="app"></div><dialog id="dialog" aria-labelledby="dialog-title"></dialog>
<div role="status" id="toast"></div>
<script>
'use strict';
const paths=${JSON.stringify(icons)};
const blueprintSpec=${JSON.stringify(read('BLUEPRINT.md')).replaceAll('<','\\u003c')};

${scripts}
</script></body></html>\n`;
fs.writeFileSync(process.argv[2]||'Tally-v2.2.0-Delivery.html',page);
