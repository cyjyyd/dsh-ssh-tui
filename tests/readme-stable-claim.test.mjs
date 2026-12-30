// DEV091-INSTALL.I1: the published-state and pinned-quickstart contract.
//
// 0.9.0 was published on 2026-11-26; 0.9.1-rc.1 (2026-12-07), 0.9.1-rc.2
// (2026-12-12), 0.9.1-rc.3 (2026-12-13) and 0.9.2-rc.1 (2026-12-20) were
// published as GitHub Pre-releases. 0.9.1 was published stable on 2026-12-15
// (GitHub Release + npm; latest = next = 0.9.1). 0.9.2 was published stable on
// 2026-12-21 (latest = 0.9.2; next remains 0.9.2-rc.1); the earlier 0.9.2
// development candidate identity was never published. The old contract in
// this file pinned 0.8.6/0.9.0 (and later 0.9.1) as current stable and called
// later releases unpublished; that state is historical. The oracle below is
// deterministic: it reads repository files and compares them with fixed
// release fixtures captured from official readbacks. It never performs a
// network request, so a mutable npm dist-tag or GitHub response cannot change
// the result of a test run.
//
// The release-claim matcher uses full version identities. A prefix match would
// either reject the published `0.9.2-rc.1` or accept an unpublished
// `0.9.2-rc.2` / `0.9.3` claim; the positive/negative controls pin both directions.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (name) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');

// Fixed release evidence: 0.9.2 stable (2026-12-21; latest = 0.9.2,
// next = 0.9.2-rc.1), published prerelease 0.9.2-rc.1 (2026-12-20), and the
// immutable 0.9.1 stable / older readback history.
const RELEASE = Object.freeze({
  version: '0.9.2',
  date: '2026-12-21',
  previousStable: '0.9.1',
  olderStable: '0.9.0',
  historicalPrerelease: '0.9.0-rc.1',
  currentPrerelease: '0.9.2-rc.1',
  latestAtReadback: '0.9.2',
  nextAtReadback: '0.9.2-rc.1',
  publishedPrereleases: Object.freeze(['0.9.1-rc.1', '0.9.1-rc.2', '0.9.1-rc.3', '0.9.2-rc.1']),
  publishedPrerelease: '0.9.2-rc.1',
  prereleaseDate: '2026-12-20',
  latestAtPrereleaseReadback: '0.9.1',
  nextAtPrereleaseReadback: '0.9.2-rc.1',
  historicalStableDate: '2026-12-15',
  latestAtHistoricalStableReadback: '0.9.1',
  nextAtHistoricalStableReadback: '0.9.1',
  historicalPrereleaseDate: '2026-12-13',
  latestAtHistoricalPrereleaseReadback: '0.9.0',
  nextAtHistoricalPrereleaseReadback: '0.9.1-rc.3',
  rc1Date: '2026-12-07',
  latestAtRc1Readback: '0.9.0',
  nextAtRc1Readback: '0.9.1-rc.1',
  exactHostExample: '0.3.0-rc.5',
  fallbackHostExample: '0.3.0-rc.3',
  quickstartPlugin: '0.9.3',
  nodeFloor: '24.9.0',
});

// The 0.9.2 stable published eight Hosts (0.9.1-rc.3 dropped 0.2.0 / 0.2.1
// and added 0.3.0-rc.1; 0.9.2 added rc.2 / rc.3). The 0.9.4-rc.2 candidate
// retires the 0.2.2 rc.1..rc.5 line and retains exactly the seven Hosts below:
// 0.3.0-rc.1..rc.5 and the exact 0.4.0-rc.1/rc.2 targets. The published 0.9.2
// scope stays historical at eight.
const HOSTS = Object.freeze([
  '0.3.0-rc.1',
  '0.3.0-rc.2',
  '0.3.0-rc.3',
  '0.3.0-rc.4',
  '0.3.0-rc.5',
  '0.4.0-rc.1',
  '0.4.0-rc.2',
]);
const UNION = HOSTS.join(' || ');

function firstFence(text) {
  const match = text.match(/```(?:bash|sh|powershell)\r?\n([\s\S]*?)```/);
  assert.ok(match, 'expected a quickstart fenced code block');
  return match[1];
}

// Full identities only. `(?![\w.-])` keeps `v0.9.2` from matching a longer
// prerelease, while the rc.4 / rc.2 / 0.9.3 stable rules reject claims that no
// authorized publication supports: 0.9.2 stable, 0.9.2-rc.1, 0.9.3-rc.1,
// 0.9.3-rc.2 and the prior published identities are real; the stable 0.9.3
// candidate is not published yet.
const UNAUTHORIZED_RELEASE_CLAIMS = Object.freeze([
  /releases\/tag\/v0\.9\.1-rc\.4(?![\w.-])/u,
  /dsh-ssh-tui@0\.9\.1-rc\.4(?![\w.-])/u,
  /(?<![\w.-])v0\.9\.1-rc\.4(?![\w.-])/u,
  /releases\/tag\/v0\.9\.2-rc\.2(?![\w.-])/u,
  /dsh-ssh-tui@0\.9\.2-rc\.2(?![\w.-])/u,
  /(?<![\w.-])v0\.9\.2-rc\.2(?![\w.-])/u,
  /releases\/tag\/v0\.9\.4(?![\w.-])/u,
  /dsh-ssh-tui@0\.9\.4(?![\w.-])/u,
  /(?<![\w.-])v0\.9\.4(?![\w.-])/u,
]);

function assertNoUnauthorizedReleaseClaims(name, text) {
  for (const pattern of UNAUTHORIZED_RELEASE_CLAIMS) {
    assert.doesNotMatch(
      text,
      pattern,
      `${name} must not claim an unauthorized release (${pattern})`,
    );
  }
}

const VERSION_PATTERN = '\\d+\\.\\d+\\.\\d+(?:-rc\\.\\d+)?';
const VERSION_RE = new RegExp(VERSION_PATTERN, 'gu');

/** All readback sentences that mention `date`, longest-first is not needed. */
function readbackSentences(text, date) {
  const sentences = [];
  let from = 0;
  for (;;) {
    const at = text.indexOf(date, from);
    if (at < 0) break;
    const rest = text.slice(at);
    const end = /[；;。]|\.(?=\s|$)/u.exec(rest);
    sentences.push(end === null ? rest.slice(0, 260) : rest.slice(0, end.index));
    from = at + date.length;
  }
  return sentences;
}

/** The version that follows a tag mention inside one sentence. */
function versionAfterTag(sentence, tag) {
  const match = new RegExp(`\`?${tag}\`?`, 'u').exec(sentence);
  if (match === null) return undefined;
  const after = sentence.slice(match.index + match[0].length);
  const versions = [...after.matchAll(VERSION_RE)].map(entry => entry[0]);
  return versions[0];
}

function parseDistTags(sentence) {
  const tags = {};
  for (const tag of ['latest', 'next']) {
    const version = versionAfterTag(sentence, tag);
    if (version !== undefined) tags[tag] = version;
  }
  return tags;
}

/**
 * Date/status relation with per-tag binding. A window that merely contains the
 * right strings passes neither a swapped pair, a longer `-rc.10` version, nor a
 * wrong value rescued by a correct version in a nearby note.
 */
function assertReadbackStatus(name, text, expected) {
  const sentences = readbackSentences(text, expected.date);
  assert.ok(sentences.length > 0, `${name} must record the ${expected.date} readback`);
  const sentence = sentences.find(candidate => {
    const parsed = parseDistTags(candidate);
    return parsed.latest !== undefined && parsed.next !== undefined;
  });
  assert.ok(sentence !== undefined, `${name} ${expected.date} readback must name latest and next`);
  const tags = parseDistTags(sentence);
  assert.equal(
    tags.latest,
    expected.latest,
    `${name} ${expected.date} readback must bind latest to ${expected.latest}`,
  );
  assert.equal(
    tags.next,
    expected.next,
    `${name} ${expected.date} readback must bind next to ${expected.next}`,
  );
}

function assertPublishedStateZh(text) {
  assert.match(
    text,
    /当前已发布的稳定版是 `0\.9\.2`（2026-12-21）/,
    'README.md must name 0.9.2 (2026-12-21) as the current published stable',
  );
  assert.match(
    text,
    /`0\.9\.1`（2026-12-15[^\n]{0,80}(?:历史|historical)/,
    'README.md must mark 0.9.1 (2026-12-15) as historical, not current',
  );
  assert.match(
    text,
    /`0\.9\.0`（2026-11-26[^\n]{0,80}(?:历史|historical)/,
    'README.md must mark 0.9.0 as historical, not current',
  );
  assert.match(
    text,
    /0\.8\.6[^\n]{0,80}(?:均为历史|历史版本|historical)/,
    'README.md must mark 0.8.6 as historical, not current',
  );
  assert.match(
    text,
    /0\.9\.0-rc\.1[^\n]{0,100}(?:均为历史|历史|historical)/,
    'README.md must mark 0.9.0-rc.1 as historical',
  );
  for (const rc of RELEASE.publishedPrereleases) {
    assert.ok(text.includes(rc), `README.md must record the published ${rc} prerelease`);
    assert.match(
      text,
      new RegExp(`releases/tag/v${rc.replace(/\./g, '\\.')}`, 'u'),
      `README.md must link the published ${rc} release`,
    );
  }
  assert.match(
    text,
    /`0\.9\.1-rc\.3`[^\n]{0,40}已发布/,
    'README.md must mark the 0.9.1-rc.3 prerelease as published',
  );
  assert.match(
    text,
    /`0\.9\.2-rc\.1`[^\n]{0,100}已发布/,
    'README.md must mark 0.9.2-rc.1 as published prerelease history',
  );
  assert.match(
    text,
    /releases\/tag\/v0\.9\.2(?![\w.-])/u,
    'README.md must link the published v0.9.2 stable release',
  );
  assert.match(
    text,
    /releases\/tag\/v0\.9\.2-rc\.1(?![\w.-])/u,
    'README.md must link the published v0.9.2-rc.1 prerelease',
  );
  assert.match(
    text,
    /package identity[^\n]{0,40}`0\.9\.2-rc\.1`/,
    'README.md must name 0.9.2-rc.1 as the published prerelease package identity',
  );
  assert.match(
    text,
    /`0\.9\.2` Stable 的 package identity 为 `0\.9\.2`/,
    'README.md must name 0.9.2 as the current stable package identity',
  );
  assert.match(
    text,
    /已发布 `0\.9\.2-rc\.1` 的 package identity 保持 `0\.9\.2-rc\.1`/,
    'README.md must say the published 0.9.2-rc.1 package identity stays 0.9.2-rc.1',
  );
  assert.match(
    text,
    /`0\.9\.1` 的 package identity 保持 `0\.9\.1`/,
    'README.md must say the published 0.9.1 package identity stays 0.9.1',
  );
  assertReadbackStatus('README.md', text, {
    date: RELEASE.date,
    latest: RELEASE.latestAtReadback,
    next: RELEASE.nextAtReadback,
  });
  assertReadbackStatus('README.md', text, {
    date: RELEASE.prereleaseDate,
    latest: RELEASE.latestAtPrereleaseReadback,
    next: RELEASE.nextAtPrereleaseReadback,
  });
  assertReadbackStatus('README.md', text, {
    date: RELEASE.historicalStableDate,
    latest: RELEASE.latestAtHistoricalStableReadback,
    next: RELEASE.nextAtHistoricalStableReadback,
  });
  assertReadbackStatus('README.md', text, {
    date: RELEASE.historicalPrereleaseDate,
    latest: RELEASE.latestAtHistoricalPrereleaseReadback,
    next: RELEASE.nextAtHistoricalPrereleaseReadback,
  });
  assertReadbackStatus('README.md', text, {
    date: RELEASE.rc1Date,
    latest: RELEASE.latestAtRc1Readback,
    next: RELEASE.nextAtRc1Readback,
  });
  assert.match(
    text,
    /HOLD/,
    'README.md must retain the independent registry/asset readback HOLD',
  );
  assert.match(text, /EVIDENCE_LIMITED/, 'README.md must retain the evidence limitation label');
  assert.match(
    text,
    /NOT_MEASURED|NOT MEASURED/,
    'README.md must retain the not-measured boundary',
  );

  // Negative contract: these old statements must be gone.
  assert.doesNotMatch(
    text,
    /当前已发布的稳定版是 `0\.8\.6`/,
    'README.md still calls 0.8.6 the current published stable',
  );
  assert.doesNotMatch(
    text,
    /当前已发布的稳定版是 `0\.9\.0`/,
    'README.md still calls 0.9.0 the current published stable',
  );
  assert.doesNotMatch(
    text,
    /当前已发布的稳定版是 `0\.9\.1`/,
    'README.md still calls 0.9.1 the current published stable',
  );
  assert.doesNotMatch(
    text,
    /`0\.9\.2-rc\.1`[^\n]{0,100}(?:尚未发布|未发布)/,
    'README.md still marks 0.9.2-rc.1 unreleased',
  );
  assert.doesNotMatch(
    text,
    /`0\.9\.1`[^\n]{0,20}(?:尚未发布|未发布)/,
    'README.md still marks 0.9.1 unreleased',
  );
  assert.doesNotMatch(
    text,
    /`0\.9\.1` 开发线仍为未发布未来线/,
    'README.md still calls 0.9.1 an unpublished future line',
  );
  assert.doesNotMatch(
    text,
    /0\.9\.1-rc\.3[^\n]{0,30}(?:未发布|unpublished)/u,
    'README.md still calls 0.9.1-rc.3 an unpublished candidate',
  );
  assert.doesNotMatch(
    text,
    /尚未公开发布的 `0\.9\.0` 稳定候选/,
    'README.md still calls 0.9.0 an unpublished stable candidate',
  );
  assert.doesNotMatch(
    text,
    /stable candidate in preparation/,
    'README.md still carries the pre-publication candidate status',
  );
  assertNoUnauthorizedReleaseClaims('README.md', text);
}

function assertPublishedStateEn(text) {
  assert.match(
    text,
    /current published stable release is `0\.9\.2` \(2026-12-21[,)]/i,
    'README.en.md must name 0.9.2 (2026-12-21) as the current published stable',
  );
  assert.match(
    text,
    /`0\.9\.1`[^\n]{0,80}(?:historical|previous stable)/i,
    'README.en.md must mark 0.9.1 (2026-12-15) as historical, not current',
  );
  assert.match(
    text,
    /`0\.9\.0`[^\n]{0,80}(?:historical|previous stable)/i,
    'README.en.md must mark 0.9.0 as historical, not current',
  );
  assert.match(
    text,
    /0\.8\.6[^\n]{0,80}(?:historical|previous stable)/i,
    'README.en.md must mark 0.8.6 as historical, not current',
  );
  assert.match(
    text,
    /0\.9\.0-rc\.1[^\n]{0,100}(?:historical|history)/i,
    'README.en.md must mark 0.9.0-rc.1 as historical',
  );
  for (const rc of RELEASE.publishedPrereleases) {
    assert.ok(text.includes(rc), `README.en.md must record the published ${rc} prerelease`);
    assert.match(
      text,
      new RegExp(`releases/tag/v${rc.replace(/\./g, '\\.')}`, 'u'),
      `README.en.md must link the published ${rc} release`,
    );
  }
  assert.match(
    text,
    /`0\.9\.1-rc\.3`[^\n]{0,80}were published/i,
    'README.en.md must mark the 0.9.1-rc.3 prerelease as published',
  );
  assert.match(
    text,
    /`0\.9\.2-rc\.1`[^\n]{0,120}(?:were published|published)/i,
    'README.en.md must mark 0.9.2-rc.1 as published prerelease history',
  );
  assert.match(
    text,
    /releases\/tag\/v0\.9\.2(?![\w.-])/u,
    'README.en.md must link the published v0.9.2 stable release',
  );
  assert.match(
    text,
    /releases\/tag\/v0\.9\.2-rc\.1(?![\w.-])/u,
    'README.en.md must link the published v0.9.2-rc.1 prerelease',
  );
  assert.match(
    text,
    /package identity[^\n]{0,50}`0\.9\.2-rc\.1`/i,
    'README.en.md must name 0.9.2-rc.1 as the published prerelease package identity',
  );
  assert.match(
    text,
    /`0\.9\.2` stable package identity is `0\.9\.2`/i,
    'README.en.md must name 0.9.2 as the current stable package identity',
  );
  assert.match(
    text,
    /published `0\.9\.2-rc\.1` package identity stays `0\.9\.2-rc\.1`/i,
    'README.en.md must say the published 0.9.2-rc.1 package identity stays 0.9.2-rc.1',
  );
  assert.match(
    text,
    /published `0\.9\.1` package identity stays `0\.9\.1`/i,
    'README.en.md must say the published 0.9.1 package identity stays 0.9.1',
  );
  assertReadbackStatus('README.en.md', text, {
    date: RELEASE.date,
    latest: RELEASE.latestAtReadback,
    next: RELEASE.nextAtReadback,
  });
  assertReadbackStatus('README.en.md', text, {
    date: RELEASE.prereleaseDate,
    latest: RELEASE.latestAtPrereleaseReadback,
    next: RELEASE.nextAtPrereleaseReadback,
  });
  assertReadbackStatus('README.en.md', text, {
    date: RELEASE.historicalStableDate,
    latest: RELEASE.latestAtHistoricalStableReadback,
    next: RELEASE.nextAtHistoricalStableReadback,
  });
  assertReadbackStatus('README.en.md', text, {
    date: RELEASE.historicalPrereleaseDate,
    latest: RELEASE.latestAtHistoricalPrereleaseReadback,
    next: RELEASE.nextAtHistoricalPrereleaseReadback,
  });
  assertReadbackStatus('README.en.md', text, {
    date: RELEASE.rc1Date,
    latest: RELEASE.latestAtRc1Readback,
    next: RELEASE.nextAtRc1Readback,
  });
  assert.match(
    text,
    /HOLD/,
    'README.en.md must retain the independent registry/asset readback HOLD',
  );
  assert.match(text, /EVIDENCE_LIMITED/, 'README.en.md must retain the evidence limitation label');
  assert.match(
    text,
    /NOT_MEASURED|NOT MEASURED/,
    'README.en.md must retain the not-measured boundary',
  );

  assert.doesNotMatch(
    text,
    /current published stable release is `0\.8\.6`/i,
    'README.en.md still calls 0.8.6 the current published stable',
  );
  assert.doesNotMatch(
    text,
    /current published stable release is `0\.9\.0`/i,
    'README.en.md still calls 0.9.0 the current published stable',
  );
  assert.doesNotMatch(
    text,
    /current published stable release is `0\.9\.1`/i,
    'README.en.md still calls 0.9.1 the current published stable',
  );
  assert.doesNotMatch(
    text,
    /`0\.9\.2-rc\.1`[^\n]{0,120}(?:unreleased|not yet published|future)/i,
    'README.en.md still marks 0.9.2-rc.1 unreleased',
  );
  assert.doesNotMatch(
    text,
    /`0\.9\.1`[^\n]{0,30}(?:unreleased|not yet published|future)/i,
    'README.en.md still marks 0.9.1 unreleased',
  );
  assert.doesNotMatch(
    text,
    /`0\.9\.1` development line remains an unpublished future line/i,
    'README.en.md still calls 0.9.1 a future line',
  );
  assert.doesNotMatch(
    text,
    /0\.9\.1-rc\.3[^\n]{0,40}(?:unpublished|not yet published)/i,
    'README.en.md still calls 0.9.1-rc.3 an unpublished candidate',
  );
  assert.doesNotMatch(
    text,
    /unreleased[^\n]{0,40}`0\.9\.0` stable candidate/i,
    'README.en.md still calls 0.9.0 an unpublished stable candidate',
  );
  assert.doesNotMatch(
    text,
    /stable candidate in preparation/i,
    'README.en.md still carries the pre-publication candidate status',
  );
  assertNoUnauthorizedReleaseClaims('README.en.md', text);
}

function assertPinnedQuickstart(name, text) {
  const fence = firstFence(text);

  assert.match(
    fence,
    /node --version/,
    `${name} quickstart must check Node before installing`,
  );
  assert.match(
    fence,
    />= ?24\.9\.0/,
    `${name} quickstart must state the Node >=24.9.0 floor`,
  );
  assert.ok(
    fence.includes(`npm i -g @deepseek-ai/dsh@${RELEASE.exactHostExample}`),
    `${name} quickstart must install the exact admitted Host ${RELEASE.exactHostExample}`,
  );
  assert.match(
    fence,
    /dsh --version/,
    `${name} quickstart must check the installed Host version before adding the Relay`,
  );
  assert.ok(
    fence.includes(`dsh plugin --profile tui add dsh-ssh-tui@${RELEASE.quickstartPlugin}`),
    `${name} quickstart must install the exact published Relay ${RELEASE.quickstartPlugin}`,
  );
  assert.match(
    fence,
    /dsh --profile tui/,
    `${name} quickstart must launch with an explicit profile`,
  );
  assert.match(
    text,
    /NOT_ADMITTED/,
    `${name} must explicitly mark newer, unadmitted Hosts as NOT_ADMITTED`,
  );

  // A host install without an exact version is the defect this test pins.
  assert.doesNotMatch(
    text,
    /npm (?:i|install) -g @deepseek-ai\/dsh(?:\s|$)/m,
    `${name} still contains an unpinned Host install`,
  );
  assert.doesNotMatch(
    text,
    /@deepseek-ai\/dsh@latest/,
    `${name} must not suggest the unadmitted latest Host`,
  );
  assert.doesNotMatch(
    text,
    /dsh plugin add --profile/,
    `${name} must keep --profile before the plugin subcommand`,
  );

  for (const line of text.split(/\r?\n/)) {
    if (/^\s*(?:npm i|dsh plugin)/.test(line)) {
      assert.doesNotMatch(
        line,
        /--force|--legacy-peer-deps/,
        `${name} must not suggest bypassing peer resolution: ${line.trim()}`,
      );
    }
  }
}

test('READMEs publish 0.9.2 as current stable and keep 0.9.1 / 0.9.0 / 0.8.6 / rc.1 historical', () => {
  const zh = read('README.md');
  const en = read('README.en.md');

  // Run both languages and report both failures: a Chinese mismatch must not
  // hide whether the English document still satisfies the contract.
  const failures = [];
  for (const [name, check, text] of [
    ['README.md', assertPublishedStateZh, zh],
    ['README.en.md', assertPublishedStateEn, en],
  ]) {
    try {
      check(text);
    } catch (error) {
      failures.push(`${name}: ${error.message}`);
    }
  }
  assert.deepEqual(failures, [], failures.join('\n'));

  // The fixture itself is the release identity, not whatever the package under
  // test happens to contain: a local version bump cannot make the docs "right".
  assert.equal(RELEASE.version, '0.9.2');
  assert.equal(RELEASE.date, '2026-12-21');
  assert.equal(RELEASE.previousStable, '0.9.1');
  assert.equal(RELEASE.olderStable, '0.9.0');
  assert.equal(RELEASE.historicalPrerelease, '0.9.0-rc.1');
  assert.equal(RELEASE.currentPrerelease, '0.9.2-rc.1');
  assert.equal(RELEASE.latestAtReadback, '0.9.2');
  assert.equal(RELEASE.nextAtReadback, '0.9.2-rc.1');
  assert.equal(RELEASE.publishedPrerelease, '0.9.2-rc.1');
  assert.equal(RELEASE.prereleaseDate, '2026-12-20');
  assert.equal(RELEASE.latestAtPrereleaseReadback, '0.9.1');
  assert.equal(RELEASE.nextAtPrereleaseReadback, '0.9.2-rc.1');
  assert.deepEqual(
    [...RELEASE.publishedPrereleases],
    ['0.9.1-rc.1', '0.9.1-rc.2', '0.9.1-rc.3', '0.9.2-rc.1'],
  );
});

test('READMEs distinguish the published 0.9.2 stable from the published 0.9.2-rc.1 prerelease and historical 0.9.1', () => {
  const failures = [];
  for (const name of ['README.md', 'README.en.md']) {
    const text = read(name);
    try {
      assert.ok(text.includes(RELEASE.currentPrerelease), `${name} must name the published 0.9.2-rc.1 prerelease`);
      assert.ok(
        text.includes(`\`${RELEASE.previousStable}\``),
        `${name} must keep the historical 0.9.1 identity`,
      );
      assert.ok(
        text.includes(`\`${RELEASE.version}\``),
        `${name} must keep the current 0.9.2 identity`,
      );
      assert.match(
        text,
        /releases\/tag\/v0\.9\.2(?![\w.-])/u,
        `${name} must link the published v0.9.2 stable release`,
      );
      for (const rc of RELEASE.publishedPrereleases) {
        assert.ok(text.includes(rc), `${name} must record the published ${rc} prerelease`);
      }
      assertNoUnauthorizedReleaseClaims(name, text);
    } catch (error) {
      failures.push(`${name}: ${error.message}`);
    }
  }
  assert.deepEqual(failures, [], failures.join('\n'));
});

test('release-claim oracle accepts the published RCs and rejects unpublished versions by full identity', () => {
  const published = [
    'Published RCs: [v0.9.1-rc.1](https://example.invalid/releases/tag/v0.9.1-rc.1) / [v0.9.1-rc.2](https://example.invalid/releases/tag/v0.9.1-rc.2) / [v0.9.1-rc.3](https://example.invalid/releases/tag/v0.9.1-rc.3) / [v0.9.2-rc.1](https://example.invalid/releases/tag/v0.9.2-rc.1).',
    'Install dsh-ssh-tui@0.9.1-rc.3 from next; latest stays 0.9.0.',
    'Published stable: [v0.9.1](https://example.invalid/releases/tag/v0.9.1); latest = next = 0.9.1.',
    'Install dsh-ssh-tui@0.9.2-rc.1 from next; latest = 0.9.2.',
    'Published stable: [v0.9.2](https://example.invalid/releases/tag/v0.9.2); latest = 0.9.2, next = 0.9.2-rc.1.',
    'Published 0.9.3 prereleases: [v0.9.3-rc.1](https://example.invalid/releases/tag/v0.9.3-rc.1) / [v0.9.3-rc.2](https://example.invalid/releases/tag/v0.9.3-rc.2); install dsh-ssh-tui@0.9.3-rc.2 from next.',
    'Published stable: [v0.9.3](https://example.invalid/releases/tag/v0.9.3); latest = 0.9.3, next = 0.9.3-rc.2.',
  ].join('\n');
  assert.doesNotThrow(
    () => assertNoUnauthorizedReleaseClaims('published-rcs-fixture', published),
    'the verified published RCs and stable must pass the release-claim matcher',
  );

  for (const [label, fixture] of [
    ['rc4-tag', 'see releases/tag/v0.9.1-rc.4'],
    ['rc4-install', 'install dsh-ssh-tui@0.9.1-rc.4'],
    ['rc2-tag', 'see releases/tag/v0.9.2-rc.2'],
    ['rc2-short-tag', 'see v0.9.2-rc.2'],
    ['rc2-install', 'install dsh-ssh-tui@0.9.2-rc.2'],
    ['next-line-tag', 'see releases/tag/v0.9.4'],
    ['next-line-short-tag', 'see v0.9.4'],
    ['next-line-install', 'install dsh-ssh-tui@0.9.4'],
  ]) {
    assert.throws(
      () => assertNoUnauthorizedReleaseClaims(`${label}-fixture`, fixture),
      /must not claim an unauthorized release/,
      `${label} must be rejected as an unauthorized release claim`,
    );
  }

  assert.doesNotThrow(() => assertReadbackStatus(
    'readback-ok',
    '2026-12-15 readback: latest 0.9.1, next 0.9.1',
    { date: '2026-12-15', latest: '0.9.1', next: '0.9.1' },
  ));
  assert.doesNotThrow(() => assertReadbackStatus(
    'readback-shared',
    '2026-12-15 readback: latest / next both 0.9.1',
    { date: '2026-12-15', latest: '0.9.1', next: '0.9.1' },
  ));
  assert.doesNotThrow(() => assertReadbackStatus(
    'readback-stable-092',
    '2026-12-21 readback: latest = 0.9.2, next = 0.9.2-rc.1',
    { date: '2026-12-21', latest: '0.9.2', next: '0.9.2-rc.1' },
  ));
  assert.doesNotThrow(() => assertReadbackStatus(
    'readback-rc1-092',
    '2026-12-20 readback: latest stays 0.9.1, next points at 0.9.2-rc.1',
    { date: '2026-12-20', latest: '0.9.1', next: '0.9.2-rc.1' },
  ));

  // Independent RED 1: latest and next are swapped.
  assert.throws(
    () => assertReadbackStatus(
      'readback-swapped',
      '2026-12-15 readback: latest 0.9.1-rc.2, next 0.9.1',
      { date: '2026-12-15', latest: '0.9.1', next: '0.9.1' },
    ),
    /must bind latest to 0\.9\.1/,
    'a swapped latest/next pair must be rejected',
  );
  // Independent RED 2: a longer prerelease must not satisfy rc.3.
  assert.throws(
    () => assertReadbackStatus(
      'readback-rc10',
      '2026-12-13 readback: latest 0.9.0, next 0.9.1-rc.10',
      { date: '2026-12-13', latest: '0.9.0', next: '0.9.1-rc.3' },
    ),
    /must bind next to 0\.9\.1-rc\.3/,
    'a longer -rc.10 must not satisfy -rc.3',
  );
  // Independent RED 3: the right value only appears in a note.
  assert.throws(
    () => assertReadbackStatus(
      'readback-note',
      '2026-12-13 readback: latest 0.9.0, next 0.9.1-rc.2 (note: 0.9.1-rc.3)',
      { date: '2026-12-13', latest: '0.9.0', next: '0.9.1-rc.3' },
    ),
    /must bind next to 0\.9\.1-rc\.3/,
    'a correct value in a note must not rescue a wrong next',
  );
  // Independent RED 4: the stable 0.9.2 and the prerelease 0.9.2-rc.1 are not interchangeable.
  assert.throws(
    () => assertReadbackStatus(
      'readback-092-swapped',
      '2026-12-21 readback: latest 0.9.2-rc.1, next 0.9.2',
      { date: '2026-12-21', latest: '0.9.2', next: '0.9.2-rc.1' },
    ),
    /must bind latest to 0\.9\.2/,
    'a swapped latest/next pair for 0.9.2 must be rejected',
  );
  assert.throws(
    () => assertReadbackStatus(
      'readback-092-rc10',
      '2026-12-21 readback: latest 0.9.2, next 0.9.2-rc.10',
      { date: '2026-12-21', latest: '0.9.2', next: '0.9.2-rc.1' },
    ),
    /must bind next to 0\.9\.2-rc\.1/,
    'a longer 0.9.2-rc.10 must not satisfy 0.9.2-rc.1',
  );
});

test('READMEs keep the exact seven-Host union, matrix counts and qualified limits', () => {
  for (const name of ['README.md', 'README.en.md']) {
    const text = read(name);
    assert.ok(text.includes(UNION), `${name} must keep the exact seven-Host retained union`);
    for (const host of HOSTS) {
      assert.ok(text.includes(host), `${name} must list the exact Host pin ${host}`);
    }
    assert.match(text, /五条 Host|five (?:exact )?Hosts?/i, `${name} must state the five-Linux matrix`);
    assert.match(
      text,
      /五条 ConPTY|five-line ConPTY|five ConPTY/i,
      `${name} must state the five-line ConPTY subset`,
    );
    assert.match(
      text,
      /characterization|表征/i,
      `${name} must keep the synthetic characterization leg`,
    );
    assert.match(
      text,
      /Windows Server[^\n]{0,80}(?:2025|Server)/i,
      `${name} must keep the Windows Server exclusion`,
    );
    assert.match(text, /Windows 11/, `${name} must keep the Windows 11 boundary`);
    assert.match(text, /IME/, `${name} must keep the IME boundary`);
  }
});

test('READMEs and docs/windows.md pin the exact admitted Host in the quickstart', () => {
  assertPinnedQuickstart('README.md', read('README.md'));
  assertPinnedQuickstart('README.en.md', read('README.en.md'));
  assertPinnedQuickstart('docs/windows.md', read('docs/windows.md'));
});

test('the published-state oracle rejects old current-stable and unreleased-line fixtures', () => {
  const oldZh = [
    '当前已发布的稳定版是 `0.8.6`，覆盖七个冻结 Host 版本。',
    '本分支是尚未公开发布的 `0.9.0` 稳定候选（package identity `0.9.0`，stable candidate in preparation）。',
  ].join('\n');
  const oldEn = [
    'The current published stable release is `0.8.6`, covering seven frozen Host versions.',
    'This branch is the unreleased `0.9.0` stable candidate (package identity `0.9.0`, stable candidate in preparation).',
  ].join('\n');

  assert.throws(
    () => assertPublishedStateZh(oldZh),
    /must name 0\.9\.2 \(2026-12-21\) as the current published stable/,
  );
  assert.throws(
    () => assertPublishedStateEn(oldEn),
    /must name 0\.9\.2 \(2026-12-21\) as the current published stable/,
  );

  const staleZh = [
    '当前已发布的稳定版是 `0.9.0`（2026-11-26），覆盖九条精确 Host。',
    '`0.9.1` 尚未发布，`0.9.1-rc.3` 是未发布候选。',
  ].join('\n');
  const staleEn = [
    'The current published stable release is `0.9.0` (2026-11-26), covering nine exact Hosts.',
    '`0.9.1` is not yet published and `0.9.1-rc.3` is an unpublished candidate.',
  ].join('\n');
  assert.throws(
    () => assertPublishedStateZh(staleZh),
    /must name 0\.9\.2 \(2026-12-21\) as the current published stable/,
  );
  assert.throws(
    () => assertPublishedStateEn(staleEn),
    /must name 0\.9\.2 \(2026-12-21\) as the current published stable/,
  );

  const stale091Zh = '当前已发布的稳定版是 `0.9.1`（2026-12-15），覆盖六条精确 Host。';
  const stale091En = 'The current published stable release is `0.9.1` (2026-12-15), covering six exact Hosts.';
  assert.throws(
    () => assertPublishedStateZh(stale091Zh),
    /must name 0\.9\.2 \(2026-12-21\) as the current published stable/,
  );
  assert.throws(
    () => assertPublishedStateEn(stale091En),
    /must name 0\.9\.2 \(2026-12-21\) as the current published stable/,
  );
});

test('the quickstart oracle rejects an unpinned Host and forced peer bypass', () => {
  const unpinned = [
    '```bash',
    'node --version                    # >= 24.9.0',
    'npm i -g @deepseek-ai/dsh',
    'dsh --version',
    'dsh plugin --profile tui add dsh-ssh-tui@0.9.2',
    'dsh --profile tui',
    '```',
    'Any newer Host is NOT_ADMITTED.',
  ].join('\n');
  const forced = [
    '```bash',
    'node --version                    # >= 24.9.0',
    'npm i -g @deepseek-ai/dsh@0.3.0-rc.5',
    'dsh --version',
    'dsh plugin --profile tui add dsh-ssh-tui@0.9.3 --force',
    'dsh --profile tui',
    '```',
    'Any newer Host is NOT_ADMITTED.',
  ].join('\n');

  assert.throws(
    () => assertPinnedQuickstart('unpinned-fixture', unpinned),
    /exact admitted Host 0\.3\.0-rc\.5/,
  );
  assert.throws(
    () => assertPinnedQuickstart('forced-fixture', forced),
    /must not suggest bypassing peer resolution/,
  );
});
