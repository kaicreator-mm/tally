import {fileURLToPath} from "node:url"
import {resolve} from "node:path"
import {createHash} from 'node:crypto'
import {lstatSync,readFileSync} from 'node:fs'
// The archive and the core package digests are pinned separately and are not interchangeable.
export const PINNED={archiveBytes:1521910,
  archive:'c3607b166123ffd32afa25377b418a3af0c77978e98b5f936760ec72a6bf0e81',
  core:'5ea2a438f891cd7302b5e0764afa6bb35f341444166907e63ca48a233334e4d3'}
export function checkBytes(kind,file,pins=PINNED) {
  if(kind!=='archive' && kind!=='core')throw Error('UNKNOWN_KIND')
  const stat=lstatSync(file)
  if(!stat.isFile() || stat.size>pins.archiveBytes || (kind==='archive' && stat.size!==pins.archiveBytes))throw Error('SIZE_OR_TYPE')
  const digest=createHash('sha256').update(readFileSync(file)).digest('hex')
  if(digest!==pins[kind])throw Error('DIGEST_MISMATCH')
  return {kind,digest,bytes:stat.size}
}
if(process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))console.log(JSON.stringify(checkBytes(...process.argv.slice(2))))
