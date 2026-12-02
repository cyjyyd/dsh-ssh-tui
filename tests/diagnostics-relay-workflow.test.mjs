import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const RELAY = new URL('../.github/workflows/diagnostics-relay.yml', import.meta.url)
const CI = new URL('../.github/workflows/ci.yml', import.meta.url)
const SCRIPT = new URL('../scripts/relay-diagnostics.mjs', import.meta.url)

test('relay workflow is default-branch pinned, environment-scoped and read-only', async () => {
  const text = (await readFile(RELAY, 'utf8')).replace(/\r\n/g, '\n')
  assert.match(text, /^name: diagnostics-relay$/m)
  assert.match(text, /^on:\n  workflow_run:\n    workflows: \["ci"\]\n    types: \[completed\]$/m)
  assert.equal(text.includes('pull_request_target'), false)
  assert.match(text, /^permissions: \{\}$/m)
  assert.match(text, /^    environment: diagnostics-relay$/m)
  assert.match(text, /^      actions: read$/m)
  assert.match(text, /^      contents: read$/m)
  assert.equal(/contents: write|pull-requests: write|id-token: write/.test(text), false)
  assert.match(text, /persist-credentials: false/)
  assert.match(text, /ref: \$\{\{ vars\.DSH_RELAY_CODE_SHA \}\}/)
  assert.match(text, /git merge-base --is-ancestor "\$DSH_RELAY_CODE_SHA" origin\/main/)
  const uses = [...text.matchAll(/^\s+- uses: (\S+)(?:\s+#.*)?$/gm)].map((match) => match[1])
  assert.ok(uses.length >= 2)
  for (const use of uses) {
    assert.match(use, /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+@[0-9a-f]{40}$/, use)
  }
})

test('receiver secrets appear only in the publish step, never in intake', async () => {
  const text = (await readFile(RELAY, 'utf8')).replace(/\r\n/g, '\n')
  const publish = text.indexOf('name: Publish metadata-only bundles')
  assert.ok(publish > 0)
  const beforePublish = text.slice(0, publish)
  assert.equal(beforePublish.includes('secrets.'), false)
  assert.ok(text.slice(publish).includes('secrets.DSH_DIAGNOSTICS_CERT_PEM'))
  assert.ok(text.slice(publish).includes('secrets.DSH_DIAGNOSTICS_KEY_PEM'))
  assert.equal(text.includes('continue-on-error'), false)
})

test('the PR workflow carries no receiver secret and is read-only', async () => {
  const text = (await readFile(CI, 'utf8')).replace(/\r\n/g, '\n')
  assert.match(text, /^permissions:\n  contents: read$/m)
  assert.equal(text.includes('pull_request_target'), false)
  assert.equal(text.includes('secrets.'), false)
  assert.equal(text.includes('DSH_DIAGNOSTICS_'), false)
})

test('the relay script downloads bytes with manual redirects and never extracts', async () => {
  const text = (await readFile(SCRIPT, 'utf8')).replace(/\r\n/g, '\n')
  assert.match(text, /redirect: 'manual'/)
  assert.match(text, /skipData:/)
  assert.equal(text.includes('gh run download'), false)
  assert.equal(/extract\s*\(/.test(text), false)
  assert.equal(text.includes('unzip'), false)
  assert.equal(text.includes('Authorization'), false)
  assert.match(text, /authorization: `Bearer \$\{token\}`/)
})
