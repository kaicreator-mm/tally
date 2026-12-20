import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
const here = new URL('.', import.meta.url)
const read = name => readFileSync(new URL(name,here),'utf8')
const entries = new Set()
for(const row of read('SHA256SUMS').trimEnd().split(/\r?\n/)){
  const match = /^([0-9a-f]{64})  ((?:teams-l3|prototype-teams)\/(?:prompts\/)?[a-zA-Z0-9_-][a-zA-Z0-9._-]*)$/.exec(row)
  assert(match,'Unexpected manifest path')
  const [,digest,name] = match
  assert(!entries.has(name),'Duplicate '+name)
  entries.add(name)
  const buffer = readFileSync(new URL('../'+name,here))
  const hash = data=>createHash('sha256').update(data).digest('hex')
  assert.equal(hash(buffer),digest,'Digest mismatch '+name+' (use git archive to preserve LF)')
}
const plan=JSON.parse(read('TASK_DAG.json'))
const all=[...plan.prerequisites,...plan.nodes.map(n=>n.id)]
assert.equal(new Set(all).size,53)
const index=read('PROMPTS.md'),browser=read('START.html')
const run=arg=>execFileSync(process.execPath,[fileURLToPath(new URL('plan.mjs',here)),arg],{encoding:'utf8'})
for(const cmd of ['--check','--self-test'])process.stdout.write(run(cmd))
for(const id of all){
  const path='prompts/'+id+'.md'
  assert(entries.has('teams-l3/'+path)&&index.includes('('+path+')'),id)
  const word=read(path)
  assert.equal(word,run(id),'Prompt drift '+id)
  if(!plan.prerequisites.includes(id))assert(browser.includes(JSON.stringify(word.trimEnd()).slice(1,-1).replaceAll('<','\\u003c')),id)
}
assert(entries.has('prototype-teams/Tally-v2.2.0-Teams.html'))
console.log('PASS · '+entries.size+' files · 53 indexed prompts · 48 browser cards')
