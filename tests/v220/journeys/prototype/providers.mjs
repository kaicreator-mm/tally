// Trusted test providers for the installed JX journeys. Every value here is test input held by the
// embedding process; none of it is a real external service qualification or a production demo array.
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'

const HASH = text => createHash('sha256').update(text).digest('hex')
const reply = (scope, value) => ({scope, value})
const clone = value => structuredClone(value)
const BASELINE = 'b'.repeat(40)
const REPO = 'team/orders'

export function createProviderState(coordFile) {
  return {
    coordFile,
    generation: 0,
    settings: new Map(),
    settingsCalls: {probes: 0, saves: 0, savesDetail: []},
    specs: new Map(),
    specCalls: [],
    evidence: new Map(),
    evidenceCalls: [],
    runtimeCalls: 0,
    inspectCalls: [],
    patchCalls: [],
    patchPending: new Map(),
    models: new Map(),
    modelErrors: [],
    unexpectedWrites: 0,
  }
}

function configOf(state, projectId) {
  if (!state.coordFile) return {}
  try {
    const raw = JSON.parse(readFileSync(state.coordFile, 'utf8') || '{}')
    return raw?.projects?.[projectId] ?? raw?.[projectId] ?? {}
  } catch {
    return {}
  }
}

const scopeKey = scope => JSON.stringify([scope.projectId, scope.versionId, scope.phase])
const taskKey = (scope, taskId) => ({projectId: scope.projectId, versionId: scope.versionId, phase: scope.phase, taskId})
const defaultTask = phase => phase === 'requirements' ? 'PRD' : phase === 'architecture' ? 'ARCH'
  : phase === 'implementation' ? 'D1' : phase === 'testing' ? 'Q1' : 'O1'

function artifactsFor(phase) {
  const kind = phase === 'architecture' ? 'product' : phase === 'implementation' ? 'architecture'
    : phase === 'testing' ? 'runnable' : phase === 'operations' ? 'accepted' : null
  if (!kind) return []
  const ref = {kind: 'file', refId: 'ref-jx-' + kind, label: 'jx-' + kind,
    digest: HASH('jx-input-' + kind), mediaType: 'text/markdown', origin: 'fixture'}
  return [{kind, ref, verified: true}]
}

function rulesFor(phase, cfg) {
  if (phase === 'requirements') return {exit: 'PRD'}
  if (phase === 'architecture') return {exit: 'ARCH'}
  if (phase === 'implementation') return {exit: 'IT'}
  if (phase === 'testing') return {exit: 'QA'}
  return cfg.scriptsOnly === true ? {exit: 'SCRIPTS', scriptsOnly: true}
    : {exit: 'HEALTH', cutover: 'SWITCH', health: ['HEALTH']}
}

export function createProviders({state, lib}) {
  const {proposePhase, applyPatch, graphDigest, digest, criteria, KEEP} = lib

  function phaseArgs(ctx, cfg) {
    const goal = cfg.goal || '交付版本目标'
    const baseline = cfg.baseline || BASELINE
    const modules = ctx.phase === 'implementation'
      ? (Array.isArray(cfg.modules) && cfg.modules.length ? cfg.modules : ['apps/app'])
      : ctx.phase === 'operations'
        ? (Array.isArray(cfg.opsModules) && cfg.opsModules.length ? cfg.opsModules : ['scripts/deploy', 'scripts/rollback'])
        : []
    const writeSet = [...new Set([...modules, 'scripts/deploy', 'scripts/rollback'])]
    const policy = {
      revision: 1,
      baseline,
      builder: 'codex-builder',
      reviewer: 'human-reviewer',
      required: ['snapshot'],
      factRefs: [criteria.criteria[0].proofs[0].ref],
      facts: {options: [KEEP]},
      readiness: {ready: true, verdict: {kind: 'ready', readOnly: false}},
      profiles: [
        {mode: 'agent', adapterId: 'codex', profileRevision: 1,
          capabilities: ['document', 'design', 'code', 'unit', 'test-plan', 'scripts'], writeSet},
        {mode: 'ci', adapterId: 'woodpecker',
          capabilities: ['integration', 'startup', 'system', 'acceptance', 'staging', 'cutover', 'health'], writeSet: []},
        {mode: 'human', adapterId: 'human', capabilities: ['review', 'approve'], writeSet: []},
      ],
    }
    const target = {
      kind: cfg.kind || 'fix',
      phase: ctx.phase,
      goal,
      criteria: {...criteria, target: {projectId: ctx.projectId, versionId: ctx.versionId}},
      ...(ctx.phase === 'implementation' ? {modules} : {}),
      ...(ctx.phase === 'operations' ? {modules, ...(cfg.scriptsOnly === true ? {scriptsOnly: true} : {})} : {}),
    }
    return [target, policy, artifactsFor(ctx.phase)]
  }

  function buildModel(ctx, cfg) {
    const plan = proposePhase(...phaseArgs(ctx, cfg))
    return {graph: clone(plan.graph), rules: clone(rulesFor(ctx.phase, cfg)), children: []}
  }

  function ensureModel(ctx, cfg) {
    const key = scopeKey(ctx)
    let model = state.models.get(key)
    if (!model) {
      model = buildModel(ctx, cfg)
      state.models.set(key, model)
    }
    return model
  }

  function specsFor(change, model) {
    const list = Array.isArray(change) ? change : change ? [change] : []
    const specs = []
    for (const patch of list) {
      if (patch?.op !== 'splitTask') continue
      const parent = model.graph.nodes.find(node => node.key.taskId === patch.key?.taskId)
      if (!parent) continue
      for (const child of patch.children ?? []) {
        specs.push({...structuredClone(parent), key: {...parent.key, taskId: child.taskId},
          goal: child.goal, dependsOn: [], rev: 1, expected: ['child-'+child.taskId]})
      }
    }
    return specs
  }

  function applyPendingModel(ctx, cfg) {
    const key = scopeKey(ctx), model = ensureModel(ctx, cfg), pending = state.patchPending.get(key)
    if (!pending) return model
    state.patchPending.delete(key)
    try {
      const result = applyPatch(model.graph, pending.patch, {
        ...model.rules,
        expectedRevision: model.graph.revision,
        baseDigest: graphDigest(model.graph),
        unresolvedEffects: [], later: [], active: [], specs: specsFor(pending.patch, model),
      })
      model.graph = result.next
      model.rules = {...model.rules, children: result.children}
      model.children = result.children
    } catch (error) {
      state.modelErrors.push({scope: key, error: String(error?.message ?? error), patch: pending.patch})
    }
    return model
  }

  function sourcesFor(ctx, cfg) {
    const model = applyPendingModel(ctx, cfg)
    const baseline = cfg.baseline || BASELINE
    return {
      documents: [],
      blueprints: [],
      proposals: model.graph.nodes.map(node => {
        const packet = {node, baseline, policyRevision: model.graph.policyRevision}
        return {node, packet, digest: digest(packet)}
      }),
    }
  }

  function parsePatch(text, scope, form) {
    if (form && typeof form === 'object' && typeof form.action === 'string' && form.action.trim()) {
      const action = form.action.trim()
      const target = String(form.target ?? defaultTask(scope.phase)).trim() || defaultTask(scope.phase)
      const key = taskKey(scope, target)
      if (action === 'reviseGoal') return {op: 'reviseGoal', key, goal: String(form.goal ?? form.check ?? '调整目标').trim().slice(0, 2000)}
      if (action === 'remove') return {op: 'remove', key}
      if (action === 'setDependencies') {
        return {op: 'setDependencies', key, dependsOn: String(form.dependencies ?? '').split(',')
          .map(x => x.trim()).filter(Boolean).map(x => taskKey(scope, x))}
      }
      if (action === 'splitTask') {
        return {op: 'splitTask', key, children: [{taskId: String(form.name ?? 'N1').trim(),
          goal: String(form.goal ?? '子任务').trim().slice(0, 2000)}]}
      }
      if (action === 'reorder') {
        const rawBefore = String(form.dependencies ?? '').trim()
        return {op: 'reorder', key, before: !rawBefore || rawBefore.toLowerCase() === 'end' ? null : taskKey(scope, rawBefore)}
      }
    }
    const raw = String(text ?? '').trim()
    let m
    if ((m = raw.match(/^revise:([^:]+):([\s\S]+)$/i))) return {op: 'reviseGoal', key: taskKey(scope, m[1].trim()), goal: m[2].trim().slice(0, 2000)}
    if ((m = raw.match(/^remove:([^\s:]+)/i))) return {op: 'remove', key: taskKey(scope, m[1].trim())}
    if ((m = raw.match(/^deps:([^=]+)=([^\n]*)$/i))) {
      const list = m[2].split(',').map(x => x.trim()).filter(Boolean).map(id => taskKey(scope, id))
      return {op: 'setDependencies', key: taskKey(scope, m[1].trim()), dependsOn: list}
    }
    if ((m = raw.match(/^reorder:([^:]+):(.+)$/i))) {
      const before = m[2].trim().toLowerCase() === 'end' ? null : taskKey(scope, m[2].trim())
      return {op: 'reorder', key: taskKey(scope, m[1].trim()), before}
    }
    if ((m = raw.match(/^split:([^:]+):([^:]+):([\s\S]+)$/i))) {
      return {op: 'splitTask', key: taskKey(scope, m[1].trim()), children: [{taskId: m[2].trim(), goal: m[3].trim().slice(0, 2000)}]}
    }
    return {op: 'reviseGoal', key: taskKey(scope, defaultTask(scope.phase)), goal: ('更新目标 · ' + raw).slice(0, 2000)}
  }

  function profilesFor(projectId) {
    if (!state.settings.has(projectId)) {
      state.settings.set(projectId, ['LLM', 'Agent', 'CI', 'GitHub', 'SDK'].map(kind => ({
        projectId, kind, alias: kind.toLowerCase(), address: kind.toLowerCase() + '.example', port: 443,
        credential: 'host', policy: 'PIN', revision: 1,
      })))
    }
    return state.settings.get(projectId)
  }

  function specDocs(ctx, cfg) {
    if (!state.specs.has(ctx.projectId)) {
      const content = {
        'requirements/product.md': 'Order export writes one CSV with the selected rows and complete columns.',
        'blueprints/DKE.md': 'Optional domain blueprint DKE (browse, review, freeze, adopt or reject).',
        'blueprints/SAP.md': 'Optional domain blueprint SAP (not adopted in this fixture).',
        'blueprints/DIS.md': 'Optional domain blueprint DIS; constraints are advisory until adopted.',
        'blueprints/ECP.md': 'Optional domain blueprint ECP; constraints are advisory until adopted.',
      }
      const list = Object.entries(content).map(([path, text]) => {
        const hash = HASH(text)
        return {path, hash, content: text, approved: true, review: hash, sources: ['fixture:jx-input'],
          tasks: path.startsWith('requirements/') ? ['PRD'] : ['ARCH'], counterexamples: ['optional blueprint omitted']}
      })
      state.specs.set(ctx.projectId, {
        scope: cfg.specScope || cfg.name || 'Orders',
        revision: '1',
        selected: ['requirements/product.md', 'blueprints/DKE.md'],
        list,
        frozen: false,
      })
    }
    return state.specs.get(ctx.projectId)
  }

  function evidenceRows(ctx, cfg) {
    if (!state.evidence.has(ctx.projectId)) {
      state.evidence.set(ctx.projectId, clone(Array.isArray(cfg.evidence) ? cfg.evidence : []))
    }
    return state.evidence.get(ctx.projectId)
  }

  function runtimeReport(ctx, cfg) {
    const release = {
      candidate: null, tree: '', artifact: '', report: '', target: 'testing', baseline: cfg.baselineVersion || 'v1',
      eligible: false, independent: false, staged: false, conflict: false, unknown: true, permit: null, effects: [],
      ...(cfg.release ?? {}),
    }
    return {
      runtime: {live: cfg.live || 'fixture-v1', checks: clone(cfg.checks ?? [{id: 'api', healthy: true}])},
      history: clone(cfg.history ?? []),
      release,
    }
  }

  function provide(sealed) {
    state.generation = sealed.generation
    const workflows = ctx => {
      const cfg = configOf(state, ctx.projectId)
      const facts = () => {
        const arts = artifactsFor(ctx.phase)
        return {
          ...ctx,
          head: cfg.baseline || BASELINE,
          repo: cfg.repo || REPO,
          repoId: Number.isSafeInteger(cfg.repoId) ? cfg.repoId : 101,
          rights: cfg.rights || ['read', 'draft', 'review', 'approve', 'freeze', 'publish', 'revise', 'requestReview', 'bind'],
          policyRevision: 1,
          upstream: arts.map(item => item.ref.digest),
          unresolved: [], active: [], later: [], qualified: false, mutationApproved: null,
        }
      }
      return {
        phase: () => {
          const args = phaseArgs(ctx, cfg)
          ensureModel(ctx, cfg)
          return args
        },
        rules: () => rulesFor(ctx.phase, cfg),
        specs: change => specsFor(change, ensureModel(ctx, cfg)),
        planner: [facts, () => sourcesFor(ctx, cfg), {start() {
          state.unexpectedWrites++
          throw new Error('unexpected external write')
        }}],
      }
    }

    const profiles = {
      read: scope => reply(scope, clone(profilesFor(scope.projectId))),
      probe: (scope, config) => {
        state.settingsCalls.probes++
        return reply(scope, typeof config?.address === 'string' && config.address.endsWith('.example'))
      },
      save: (scope, config, fence) => {
        state.settingsCalls.saves++
        state.settingsCalls.savesDetail.push({projectId: scope.projectId, kind: config.kind,
          revision: config.revision, policy: config.policy, fence: fence?.id, generation: fence?.generation})
        const list = profilesFor(scope.projectId)
        const at = list.findIndex(row => row.kind === config.kind)
        if (at < 0) return reply(scope, false)
        list[at] = {...config, revision: config.revision + 1}
        return reply(scope, true)
      },
    }

    const specifications = scope => reply(scope, clone(specDocs(scope, configOf(state, scope.projectId))))

    const decideSpec = (scope, command, fence) => {
      const cfg = configOf(state, scope.projectId)
      state.specCalls.push({actor: scope.actor, projectId: scope.projectId, versionId: scope.versionId,
        phase: scope.phase, action: command.action, pins: clone(command.pins), reason: command.reason ?? null,
        fence: fence?.id, generation: fence?.generation})
      const design = specDocs(scope, cfg)
      if (command.action === 'freeze') design.frozen = true
      if (command.action === 'review' || command.action === 'publish' || command.action === 'bind') {
        const paths = command.pins.map(pin => pin.path)
        for (const doc of design.list) if (paths.includes(doc.path)) doc.review = doc.hash
      }
      if (command.action === 'freeze' || command.action === 'publish') {
        design.selected = [...new Set(design.selected)]
      }
      design.revision = String(Number(design.revision) + 1)
      return reply(scope, true)
    }

    const evidence = scope => reply(scope, clone(evidenceRows(scope, configOf(state, scope.projectId))))

    const decideEvidence = (scope, command, fence) => {
      state.evidenceCalls.push({actor: scope.actor, projectId: scope.projectId, versionId: scope.versionId,
        phase: scope.phase, caseId: command.row?.caseId, task: command.row?.task, action: command.action,
        reason: command.reason, fence: fence?.id})
      const rows = evidenceRows(scope, configOf(state, scope.projectId))
      const found = rows.find(row => digest(row) === digest(command.row))
      if (found) found.qa = command.action === 'return' ? 'returned' : 'acceptance-requested'
      return reply(scope, true)
    }

    const runtime = scope => {
      state.runtimeCalls++
      return reply(scope, runtimeReport(scope, configOf(state, scope.projectId)))
    }

    const inspect = (scope, operation) => {
      state.inspectCalls.push({projectId: scope.projectId, versionId: scope.versionId, operation})
      return reply(scope, {effects: ['preview-' + operation], digest: HASH('inspect-' + operation)})
    }

    const proposePatch = (signed, window) => {
      const scope = signed.target
      const key = scopeKey(scope)
      const patch = parsePatch(window?.text, scope, window?.form)
      state.patchCalls.push({actor: signed.actor, scope: {...scope}, revision: signed.revision,
        intervalDigest: signed.intervalDigest, text: window?.text ?? '', form: clone(window?.form ?? {}), patch: clone(patch)})
      state.patchPending.set(key, {patch})
      return {revision: signed.revision, intervalDigest: window.intervalDigest, patch}
    }

    return {workflows, profiles, specifications, decideSpec, evidence, decideEvidence, runtime, inspect, proposePatch}
  }

  return {provide, state}
}
