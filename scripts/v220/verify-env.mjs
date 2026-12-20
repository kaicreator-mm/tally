// Build and test children never receive a GitHub token.
export function childEnv(env=process.env) {
  const out={...env}
  for(const key of Object.keys(out))
    if(key==='NODE_TEST_CONTEXT'||/^(GH_|GITHUB_)[A-Z_]*TOKEN$/.test(key))delete out[key]
  return out
}
