// A migration is named `module/version`. Each module owns its list; the store applies only what a
// caller registers with it, in the order given, and never a migration it was not told about.
import type {SQLiteTransaction} from '@kaicreator/domain-harness'

export type Migration={id:string,module:string,apply:(tx:SQLiteTransaction)=>void}

// Existing names may predate the uniqueness rule. Never rename or merge them during an upgrade.
export class ProjectNameConflict extends Error {}

export function migration(id:string,apply:(tx:SQLiteTransaction)=>void):Migration {
  if(!/^[a-z][a-z0-9-]*\/[1-9]\d*$/.test(id))throw new Error('a migration is named module/version')
  return {id,module:id.slice(0,id.indexOf('/')),apply}
}
