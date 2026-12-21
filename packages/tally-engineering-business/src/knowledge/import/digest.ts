import {createHash} from 'node:crypto'
export const HEX64=/^[a-f0-9]{64}$/
export const sha256Hex=(data:Uint8Array|string):string=>createHash('sha256').update(data).digest('hex')
// A Git blob id is the SHA-1 of "blob <size>", NUL and the bytes. Recomputing it ties a file to its object.
export const gitBlobId=(bytes:Uint8Array):string=>createHash('sha1').update(`blob ${bytes.byteLength}\0`).update(bytes).digest('hex')
