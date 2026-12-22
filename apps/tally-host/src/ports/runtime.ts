import type {Id} from '../../../../packages/tally-contracts/src/index.ts'

// The UTC instant in the wire form of the contracts: 2026-12-20T09:30:00.000Z.
export type Clock={now():string}
// Opaque identifiers. Nothing may be read out of one: no order, time, repository or name.
export type Ids={next():Id}
// Structured records of what the host did. A record never carries a header, a cookie, a token,
// a password or a request body.
export type Log={write(record:Record<string,unknown>):void}
