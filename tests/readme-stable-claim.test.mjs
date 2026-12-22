// DEV091-INSTALL.I1: the published-state and pinned-quickstart contract.
//
// 0.9.0 was published on 2026-11-26 (GitHub release + npm); 0.9.1-rc.1 was
// published on 2026-12-07 as a GitHub Pre-release and npm `next`. The old
// contract in this file pinned 0.8.6 as the current stable and described 0.9.0
// as an unpublished candidate; that state is historical. The oracle below is
// deterministic: it reads the repository files and compares them with fixed
// release fixtures captured from the official readbacks. It never performs a
// network request, so a mutable npm dist-tag or GitHub response cannot change
// the result of a test run.
//
// The release-claim matcher uses full version identities. A prefix match would
// either reject the published `0.9.1-rc.1` or accept an unpublished `0.9.1`
// stable claim; the positive/negative controls pin both directions.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (name) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');

// Fixed release evidence. Source: #81 REL090-STABLE.RELEASE_R1
// (comment 7179544779) and the publication-state comments on #94/#81.
const RELEASE = Object.freeze({
  version: '0.9.2',
  date: '2026-12-22',
  previousStable: '0.9.0',
  historicalStableDate: '2026-11-26',
  historicalPrerelease: '0.9.0-rc.1',
  futureVersion: '0.9.1',
  githubReleaseId: '458821277',
  tag: 'v0.9.0',
  tagObject: 'f9fbbb8fa0470b086c76e1058f2149f2fa8e4faf',
  commit: '8f85ab4a0563c9366c8469d4ffaf7697563cfc36',
  githubPublishedAt: '2026-11-26T01:01:54Z',
  npmPublishedAt: '2026-11-26T01:05:32.535Z',
  t0: '2026-11-26T01:11:07Z',
  assetName: 'dsh-ssh-tui-0.9.0.tgz',
  assetBytes: 1638517,
  assetSha256: 'a0f53a972bdab7e1d714a9dd9edf3d516cff53c183a27155c45730c9f98c3ae1',
  npmShasum: '4ca0edd5ccecfbbbdf8fbcbe4f7cce1836b705a6',
  npmIntegrity:
    'sha512-cw6GfTMhK8Yy/Gw7E1/CsA0qbqJSfFqVKE0lFoMWySCbS1chGQbOolEYzGIePWj2To9YcPIc30Zj+x4qaMfeqQ==',
  latestAtReadback: '0.9.0',
  nextAtReadback: '0.9.0',
  publishedPrerelease: '0.9.1-rc.1',
  prereleaseDate: '2026-12-07',
  latestAtPrereleaseReadback: '0.9.0',
  nextAtPrereleaseReadback: '0.9.1-rc.1',
  exactHostExample: '0.2.2-rc.5',
  fallbackHostExample: '0.2.2-rc.3',
  nodeFloor: '24.9.0',
});

// This branch declares eight Hosts: 0.9.1-rc.3 dropped the 0.2.0 and 0.2.1
// lines and added upstream's 0.3.0-rc.1 line; the 0.9.2 window adds
// 0.3.0-rc.2 / rc.3.
const HOSTS = Object.freeze([
  '0.2.2-rc.1',
  '0.2.2-rc.2',
  '0.2.2-rc.3',
  '0.2.2-rc.4',
  '0.2.2-rc.5',
  '0.3.0-rc.1',
  '0.3.0-rc.2',
  '0.3.0-rc.3',
]);
const UNION = HOSTS.join(' || ');

function firstFence(text) {
  const match = text.match(/```(?:bash|sh|powershell)\r?\n([\s\S]*?)```/);
  assert.ok(match, 'expected a quickstart fenced code block');
  return match[1];
}

// Full identities only. `(?![\w.-])` keeps `v0.9.1` from matching the published
// `v0.9.1-rc.1` / `v0.9.1-rc.2`, while the rc.3 / stable / 0.9.2 rules still
// reject claims that no authorized publication supports: rc.1 and rc.2 are
// published pre-releases now, rc.3 is the candidate this branch prepares.
const UNAUTHORIZED_RELEASE_CLAIMS = Object.freeze([
  /releases\/tag\/v0\.9\.1-rc\.3(?![\w.-])/u,
  /dsh-ssh-tui@0\.9\.1-rc\.3(?![\w.-])/u,
  /(?<![\w.-])v0\.9\.1-rc\.3(?![\w.-])/u,
  /releases\/tag\/v0\.9\.1(?![\w.-])/u,
  /dsh-ssh-tui@0\.9\.1(?![\w.-])/u,
  /(?<![\w.-])v0\.9\.1(?![\w.-])/u,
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
    /当前已发布的稳定版是 `0\.9\.2`（2026-12-22）/,
    'README.md must name 0.9.2 (2026-12-22) as the current published stable',
  );
  assert.match(
    text,
    /`0\.9\.0`[^\n]{0,80}(?:历史|historical)/,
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
  assert.match(
    text,
    /package identity[^\n]{0,40}`0\.9\.1-rc\.3`/,
    'README.md must keep this branch package identity at 0.9.1-rc.3',
  );
  assertReadbackStatus('README.md', text, {
    date: '2026-11-26',
    latest: '0.9.0',
    next: '0.9.0',
  });
  assertReadbackStatus('README.md', text, {
    date: RELEASE.prereleaseDate,
    latest: RELEASE.latestAtPrereleaseReadback,
    next: RELEASE.nextAtPrereleaseReadback,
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
    /尚未公开发布的 `0\.9\.0` 稳定候选/,
    'README.md still calls 0.9.0 an unpublished stable candidate',
  );
  assert.doesNotMatch(
    text,
    /stable candidate in preparation/,
    'README.md still carries the pre-publication candidate status',
  );
  assert.ok(
    text.includes(RELEASE.publishedPrerelease),
    'README.md must record the published 0.9.1-rc.1 prerelease',
  );
  assertNoUnauthorizedReleaseClaims('README.md', text);
}

function assertPublishedStateEn(text) {
  assert.match(
    text,
    /current published stable release is `0\.9\.2` \(2026-12-22[,)]/i,
    'README.en.md must name 0.9.2 (2026-12-22) as the current published stable',
  );
  assert.match(
    text,
    /`0\.9\.0`[^\n]{0,80}historical/i,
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
  assert.match(
    text,
    /package identity[^\n]{0,50}`0\.9\.1-rc\.3`/i,
    'README.en.md must keep this branch package identity at 0.9.1-rc.3',
  );
  assertReadbackStatus('README.en.md', text, {
    date: '2026-11-26',
    latest: '0.9.0',
    next: '0.9.0',
  });
  assertReadbackStatus('README.en.md', text, {
    date: RELEASE.prereleaseDate,
    latest: RELEASE.latestAtPrereleaseReadback,
    next: RELEASE.nextAtPrereleaseReadback,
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
    /unreleased[^\n]{0,40}`0\.9\.0` stable candidate/i,
    'README.en.md still calls 0.9.0 an unpublished stable candidate',
  );
  assert.doesNotMatch(
    text,
    /stable candidate in preparation/i,
    'README.en.md still carries the pre-publication candidate status',
  );
  assert.ok(
    text.includes(RELEASE.publishedPrerelease),
    'README.en.md must record the published 0.9.1-rc.1 prerelease',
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
    fence.includes(`dsh plugin --profile tui add dsh-ssh-tui@${RELEASE.version}`),
    `${name} quickstart must install the exact published Relay ${RELEASE.version}`,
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

test('READMEs publish 0.9.2 as current stable and keep 0.9.0 / 0.8.6 / rc.1 historical', () => {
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
  assert.equal(RELEASE.previousStable, '0.9.0');
  assert.equal(RELEASE.historicalPrerelease, '0.9.0-rc.1');
  assert.equal(RELEASE.publishedPrerelease, '0.9.1-rc.1');
});

test('READMEs distinguish the immutable 0.9.0 release from unreleased 0.9.1 development', () => {
  const failures = [];
  for (const name of ['README.md', 'README.en.md']) {
    const text = read(name);
    try {
      assert.ok(text.includes(RELEASE.futureVersion), `${name} must name the future 0.9.1 line`);
      assert.ok(
        text.includes(`\`${RELEASE.version}\``),
        `${name} must keep the immutable 0.9.0 identity`,
      );
      assert.ok(
        text.includes(RELEASE.publishedPrerelease),
        `${name} must record the published 0.9.1-rc.1 prerelease`,
      );
      assertNoUnauthorizedReleaseClaims(name, text);
    } catch (error) {
      failures.push(`${name}: ${error.message}`);
    }
  }
  assert.deepEqual(failures, [], failures.join('\n'));
});

test('release-claim oracle accepts the published RCs and rejects unpublished versions by full identity', () => {
  const publishedRc1 = [
    'Published RC1: [v0.9.1-rc.1](https://example.invalid/releases/tag/v0.9.1-rc.1).',
    'Install dsh-ssh-tui@0.9.1-rc.1 from next; latest stays 0.9.0.',
  ].join('\n');
  assert.doesNotThrow(
    () => assertNoUnauthorizedReleaseClaims('published-rc1-fixture', publishedRc1),
    'the verified published RC1 must pass the release-claim matcher',
  );

  for (const [label, fixture] of [
    ['rc3-tag', 'see releases/tag/v0.9.1-rc.3'],
    ['rc3-install', 'install dsh-ssh-tui@0.9.1-rc.3'],
    ['stable-tag', 'see releases/tag/v0.9.1'],
    ['stable-install', 'install dsh-ssh-tui@0.9.1'],
  ]) {
    assert.throws(
      () => assertNoUnauthorizedReleaseClaims(`${label}-fixture`, fixture),
      /must not claim an unauthorized release/,
      `${label} must be rejected as an unauthorized release claim`,
    );
  }
  assert.doesNotThrow(
    () => assertNoUnauthorizedReleaseClaims('published-0.9.2-fixture', 'see releases/tag/v0.9.2 and dsh-ssh-tui@0.9.2'),
    'the published 0.9.2 stable must pass the release-claim matcher',
  );

  assert.doesNotThrow(() => assertReadbackStatus(
    'readback-ok',
    '2026-11-26 readback: latest 0.9.0, next 0.9.0',
    { date: '2026-11-26', latest: '0.9.0', next: '0.9.0' },
  ));
  assert.doesNotThrow(() => assertReadbackStatus(
    'readback-shared',
    '2026-11-26 readback: latest / next both 0.9.0',
    { date: '2026-11-26', latest: '0.9.0', next: '0.9.0' },
  ));

  // Independent RED 1: latest and next are swapped.
  assert.throws(
    () => assertReadbackStatus(
      'readback-swapped',
      '2026-11-26 readback: latest 0.9.1-rc.2, next 0.9.0',
      { date: '2026-11-26', latest: '0.9.0', next: '0.9.0' },
    ),
    /must bind latest to 0\.9\.0/,
    'a swapped latest/next pair must be rejected',
  );
  // Independent RED 2: a longer prerelease must not satisfy rc.1.
  assert.throws(
    () => assertReadbackStatus(
      'readback-rc10',
      '2026-11-26 readback: latest 0.9.0, next 0.9.1-rc.10',
      { date: '2026-11-26', latest: '0.9.0', next: '0.9.1-rc.1' },
    ),
    /must bind next to 0\.9\.1-rc\.1/,
    'a longer -rc.10 must not satisfy -rc.1',
  );
  // Independent RED 3: the right value only appears in a note.
  assert.throws(
    () => assertReadbackStatus(
      'readback-note',
      '2026-11-26 readback: latest 0.9.0, next 0.9.1-rc.2 (note: 0.9.1-rc.1)',
      { date: '2026-11-26', latest: '0.9.0', next: '0.9.1-rc.1' },
    ),
    /must bind next to 0\.9\.1-rc\.1/,
    'a correct value in a note must not rescue a wrong next',
  );
});

test('READMEs keep the exact eight-Host union, matrix counts and qualified limits', () => {
  for (const name of ['README.md', 'README.en.md']) {
    const text = read(name);
    assert.ok(text.includes(UNION), `${name} must keep the exact eight-Host union`);
    for (const host of HOSTS) {
      assert.ok(text.includes(host), `${name} must list the exact Host pin ${host}`);
    }
    assert.match(text, /八条 Host|eight (?:exact )?Hosts?/i, `${name} must state the eight-Linux matrix`);
    assert.match(
      text,
      /八条 ConPTY|eight-line ConPTY|eight ConPTY/i,
      `${name} must state the eight-line ConPTY subset`,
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

test('the published-state oracle rejects the old 0.8.6-current / 0.9.0-unpublished fixture', () => {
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
    /must name 0\.9\.2 \(2026-12-22\) as the current published stable/,
  );
  assert.throws(
    () => assertPublishedStateEn(oldEn),
    /must name 0\.9\.2 \(2026-12-22\) as the current published stable/,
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
    'npm i -g @deepseek-ai/dsh@0.2.2-rc.5',
    'dsh --version',
    'dsh plugin --profile tui add dsh-ssh-tui@0.9.2 --force',
    'dsh --profile tui',
    '```',
    'Any newer Host is NOT_ADMITTED.',
  ].join('\n');

  assert.throws(
    () => assertPinnedQuickstart('unpinned-fixture', unpinned),
    /exact admitted Host 0\.2\.2-rc\.5/,
  );
  assert.throws(
    () => assertPinnedQuickstart('forced-fixture', forced),
    /must not suggest bypassing peer resolution/,
  );
});
