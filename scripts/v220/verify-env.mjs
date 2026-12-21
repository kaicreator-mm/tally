// Build and test children never receive a GitHub token.
export function childEnv(env=process.env) {
  const out={...env}
  for(const key of Object.keys(out))
    if(/^NODE_TEST_CONTEXT$/i.test(key)||/^(?:GH|GITHUB)_[A-Z0-9_]*TOKEN$/i.test(key))delete out[key]
  return out
}
