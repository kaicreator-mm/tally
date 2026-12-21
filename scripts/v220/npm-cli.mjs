// Locate the npm cli that ships with the running Node, so npm runs without a shell.
import {existsSync} from 'node:fs'
import {dirname,join} from 'node:path'

export function npmCli(node=process.execPath) {
  const bin=dirname(node)
  return [join(bin,'node_modules/npm/bin/npm-cli.js'),join(bin,'../lib/node_modules/npm/bin/npm-cli.js'),
    join(bin,'../share/nodejs/npm/bin/npm-cli.js')].find(f=>existsSync(f))||null
}
