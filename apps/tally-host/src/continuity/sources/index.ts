// R8.1 C02 continuity sources public entry.
// Exposes the GitHub read-only source and native read-only local Git source plus a combined factory
// for Host composition roots: real GitHub transport (createFetchTransport or host Transport) and the
// Host's registered workspace resolver, never test-only services.
import type {Transport} from '../../adapters/github/ports.ts'
import {createGithubReadPort} from '../../adapters/github/read.ts'
import type {GithubReadOptions} from '../../adapters/github/read.ts'
import {createGithubContinuitySource} from './github.ts'
import type {GithubSourceOptions} from './github.ts'
import {createLocalGitSource} from './local-git.ts'
import type {LocalGitOptions,LocalGitPorts} from './local-git.ts'

export {readGithubSource,createGithubContinuitySource} from './github.ts'
export type {GithubSourceInput,GithubSourceOptions} from './github.ts'
export {readLocalGitSource,createLocalGitSource,parsePorcelainV2Z,parseNameStatusZ} from './local-git.ts'
export type {LocalGitInput,LocalGitOptions,LocalGitPorts,LocalGitRunner,GitRunResult} from './local-git.ts'
export type {
  WatermarkCandidate,SourceDiagnostic,SourceReadResult,PreviousWatermarkInput,SourceInputBase,
} from './types.ts'
export {observationFacts} from '../delta.ts'

export type ContinuitySourceFactoryOptions={
  githubTransport:Transport
  githubPortOptions?:GithubReadOptions
  githubSourceOptions?:GithubSourceOptions
  localGit:LocalGitPorts
  localGitOptions?:LocalGitOptions
}

export function createContinuitySources(options:ContinuitySourceFactoryOptions){
  const githubPort=createGithubReadPort(options.githubTransport,options.githubPortOptions)
  return {
    github:createGithubContinuitySource(githubPort,options.githubSourceOptions),
    local:createLocalGitSource(options.localGit,options.localGitOptions),
  }
}
