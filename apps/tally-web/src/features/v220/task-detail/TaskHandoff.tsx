import type {TaskKey, Id} from '../../../../../../packages/tally-contracts/src/index.ts'
import type {Scope, Handoff} from '../../../../../../packages/tally-contracts/src/continuity/index.ts'
import type {HandoffPackage, HandoffMode} from '../../../../../../packages/tally-engineering-business/src/continuity/handoff.ts'
import {ContinuityHandoff} from '../continuity/Handoff.tsx'
import type {HandoffClientPorts, HttpLike} from './handoff.ts'

export type TaskHandoffOptions = {
  scope?: Scope
  repoId?: string
  ref?: string
  ports?: HandoffClientPorts
  http?: HttpLike
  csrfToken?: string
  revision?: number
  mode?: HandoffMode
  handoffId?: string
  initialHandoff?: Handoff | null
  initialPackage?: Partial<HandoffPackage> | null
  autoLoad?: boolean
}

export type TaskHandoffProps = {
  target: TaskKey
  lang?: string
  options?: TaskHandoffOptions
}

// Task-detail integration wrapper: supplies TaskKey and optional repository/ports/http overrides.
// repoId/ref are optional because Host resolves them from the project binding when omitted.
export function TaskHandoff({target, lang = 'zh', options}: TaskHandoffProps) {
  const scope: Scope = options?.scope ?? {
    projectId: target.projectId,
    versionId: target.versionId,
    repoId: (options?.repoId ?? '') as Id,
    ref: options?.ref ?? '',
  }
  return <ContinuityHandoff
    scope={scope}
    taskKey={target}
    lang={lang === 'zh' ? 'zh-CN' : lang}
    revision={options?.revision ?? 0}
    mode={options?.mode ?? 'execute'}
    {...(options?.handoffId !== undefined ? {handoffId: options.handoffId} : {})}
    {...(options?.initialHandoff !== undefined ? {initialHandoff: options.initialHandoff} : {})}
    {...(options?.initialPackage !== undefined ? {initialPackage: options.initialPackage} : {})}
    {...(options?.ports !== undefined ? {ports: options.ports} : {})}
    {...(options?.http !== undefined ? {http: options.http} : {})}
    {...(options?.csrfToken !== undefined ? {csrfToken: options.csrfToken} : {})}
    {...(options?.autoLoad !== undefined ? {autoLoad: options.autoLoad} : {})}
    compact
  />
}

export default TaskHandoff
