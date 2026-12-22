/**
 * LICENSE identity is the repository LF bytes, not the checkout's newline style.
 *
 * Windows Git used to rewrite the working tree to CRLF, so a utf8 hash of the
 * checked-out file no longer matched the LF digest. The oracle here normalizes
 * to LF first, then hashes those bytes. A synthetic CRLF copy must still
 * produce the same identity.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

const LICENSE_SHA256 = '3604cc73ccb1f5f316f94df35fef7adb4b4f8b73faa94071f18368139a474101'

function lfBytes(buffer) {
  return Buffer.from(buffer.toString('utf8').replace(/\r\n/gu, '\n'), 'utf8')
}

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}

test('LICENSE identity is the LF byte digest even if the checkout is CRLF', () => {
  const raw = readFileSync(new URL('../LICENSE', import.meta.url))
  const lf = lfBytes(raw)
  assert.equal(sha256(lf), LICENSE_SHA256, 'LICENSE must remain the MITNC-1.0 LF bytes')
  assert.equal(raw.includes(0x0d), false, 'the checkout LICENSE must stay on LF bytes')
  assert.equal(sha256(raw), LICENSE_SHA256, 'the raw checkout bytes are the shipped identity')
  const crlf = Buffer.from(lf.toString('utf8').replace(/\n/gu, '\r\n'), 'utf8')
  assert.notEqual(sha256(crlf), LICENSE_SHA256, 'a CRLF rewrite is a different byte string')
  assert.equal(sha256(lfBytes(crlf)), LICENSE_SHA256, 'normalizing that rewrite recovers the LF identity')
})

test('.gitattributes pins LICENSE and source text to LF', () => {
  const attributes = readFileSync(new URL('../.gitattributes', import.meta.url), 'utf8').replace(/\r\n/gu, '\n')
  assert.match(attributes, /^LICENSE text eol=lf$/mu)
  assert.match(attributes, /^\* text=auto eol=lf$/mu)
  assert.match(attributes, /^\*\.png binary$/mu)
})
