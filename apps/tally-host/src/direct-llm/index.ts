// The host's direct LLM configuration: settings values, the secret files, the stored facts and the
// provider that composes them. Nothing here performs a real network call unless the composed fetch
// does; tests inject one that answers on loopback.
export {ALLOWED_HOSTS,llmKey,llmModel,llmName,llmUrl,llmUrlShape,parseCompletion,parseModels} from './values.ts'
export type {CompletionReply,KeySource,LlmProfile,LlmInput} from './values.ts'
export {fileSecrets} from './secrets.ts'
export type {Secrets,SecretFile} from './secrets.ts'
export {DIRECT_LLM} from './schema.ts'
export type {DirectLlmRecord} from './schema.ts'
export {createDirectLlm} from './provider.ts'
export type {CheckReceipt,CompleteInput,CompleteReply,DirectLlm,DirectLlmOptions,SecretInput} from './provider.ts'
