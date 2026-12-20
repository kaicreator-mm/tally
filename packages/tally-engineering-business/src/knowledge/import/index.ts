// Knowledge sources, itemized. K01 reads the pinned sources, compares each with its pin and lists every
// record with its qualification and location, plus a reverse index from a source to what depends on it.
// Retrieval, one-hop navigation and counterexamples belong to K02.
export {PINNED_SOURCES,SOURCE_DIGEST} from './pinned.ts'
export type {PinnedSource,SourceKind} from './pinned.ts'
export {loadPinnedSources,sourceSetDigest} from './read.ts'
export type {SourceInput,SourceRecord,SourceState} from './read.ts'
export {importKnowledge} from './inventory.ts'
export type {Affected,AffectedTarget,ChapterEntry,Completeness,Gap,GapCode,HistoricalNode,Imported,Inventory,NavigationEdge,
  Place,ReferenceRecord,Result,ReverseIndex,Standing,TitleEntry,Where} from './model.ts'
