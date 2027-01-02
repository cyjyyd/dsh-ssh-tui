// DEV091-INSTALL.I1: release identity is a state machine, and the state moved.
//
// 0.9.0 was published on 2026-11-26 (GitHub release + npm). 0.9.1-rc.1,
// 0.9.1-rc.2 and 0.9.1-rc.3 were published on 2026-12-07 / 2026-12-12 /
// 2026-12-13 as GitHub Pre-releases; 0.9.1 was promoted to Stable on
// 2026-12-15 (GitHub Release + npm; latest = next = 0.9.1). 0.9.2-rc.1 was
// published as a GitHub Pre-release + npm next on 2026-12-20, and 0.9.2 was
// promoted to Stable on 2026-12-21 (historical readback: latest = 0.9.2;
// next = 0.9.2-rc.1). On 2026-12-23 the registry readback measures latest =
// next = 0.9.2; 0.9.3-rc.1 is still unpublished (npm E404). The facts this test
// protects are kept in their own time layers:
//   - the released 0.9.2 stable facts stay historical (package identity 0.9.2 when
//     it was cut, license MITNC-1.0, eight Hosts); this unreleased 0.9.3-rc.1 RC
//     carries tracked package identity 0.9.3-rc.1 and the exact nine-Host union
//     (0.9.1-rc.3 dropped the 0.2.0 and 0.2.1 lines and added 0.3.0-rc.1; 0.9.2
//     added rc.2 / rc.3; the 0.9.3 dev candidate added rc.4; 0.9.3-rc.1 is a
//     version/docs/identity-only closure without publishing or tagging);
//   - the earlier unreleased 0.9.3 development candidate identity was never
//     published; if approved, 0.9.3-rc.1 is proposed for npm `next` only while
//     `latest` stays 0.9.2;
//   - the immutable published 0.9.1 stable release, its exact GitHub/npm
//     readback evidence, and the published 0.9.0 release evidence;
//   - 0.8.6 and 0.9.0-rc.1 as historical, never current; 0.9.0 as previous stable;
//   - 0.9.1-rc.1, 0.9.1-rc.2, 0.9.1-rc.3 and 0.9.2-rc.1 as published historical
//     prereleases; 0.9.2 as current stable (the earlier 0.9.2 dev candidate
//     identity was never published); 0.9.1 is historical;
//   - the Chinese + English Windows Server exclusion and its original RED/D5
//     links;
//   - the 0.9.0 release notes, the preserved rc.1/rc.2/rc.3 notes, the
//     CHANGELOG and the candidate evidence inventory.
//
// The oracle is deterministic: it reads repository files and compares them to
// fixed release evidence. It never fetches npm or GitHub.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';

const read = (name) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');

// 0.9.4-rc.2 retires the 0.2.2 rc.1..rc.5 line (its `dshReleases` entries stay
// explicit `incompatible`) and retains the seven declared Hosts: 0.3.0-rc.1..rc.5
// and the exact 0.4.0-rc.1/rc.2 targets.
const RETIRED_022 = [
  '0.2.2-rc.1',
  '0.2.2-rc.2',
  '0.2.2-rc.3',
  '0.2.2-rc.4',
  '0.2.2-rc.5',
];
const HOSTS = [
  '0.3.0-rc.1',
  '0.3.0-rc.2',
  '0.3.0-rc.3',
  '0.3.0-rc.4',
  '0.3.0-rc.5',
  '0.4.0-rc.1',
  '0.4.0-rc.2',
];
const DROPPED_HOSTS = ['0.2.0-rc.1', '0.2.0-rc.2', '0.2.1-rc.2', '0.2.1-rc.5'];
const UNION = HOSTS.join(' || ');
// Historical release notes (0.9.2 / 0.9.3) still carry the older eleven-Host
// source set, including the retired 0.2.2 rc.1..rc.5 line.
const HISTORICAL_11_HOSTS = [...RETIRED_022, ...HOSTS];
const HISTORICAL_10_UNION = HISTORICAL_11_HOSTS.filter(host => host !== '0.4.0-rc.1' && host !== '0.4.0-rc.2').join(' || ');
const HISTORICAL_8_UNION = HISTORICAL_11_HOSTS.filter(host => host !== '0.3.0-rc.4' && host !== '0.3.0-rc.5' && host !== '0.4.0-rc.1' && host !== '0.4.0-rc.2').join(' || ');
// The nine-Host union carried by the rc.1 preparation documents (now historical).
const HISTORICAL_9_UNION = HISTORICAL_11_HOSTS.filter(host => host !== '0.3.0-rc.5' && host !== '0.4.0-rc.1' && host !== '0.4.0-rc.2').join(' || ');
// The nine Hosts the earlier candidates declared. Their release notes are history:
// they listed all nine at the time, so the historical-note checks read this set,
// not the nine-version window this candidate declares.
const HISTORICAL_HOSTS = [...DROPPED_HOSTS, ...RETIRED_022];
const RELEASE = '0.9.2';
const RC_IDENTITY = '1.0.0-dev.1';
const PUBLISHED_RC2 = '0.9.3-rc.2';
const PREVIOUS_RC_IDENTITY = '0.9.3-rc.1';
const STABLE_DATE = '2026-12-21';
const RC = '0.9.2-rc.1';
const RC_DATE = '2026-12-20';
const CURRENT_STABLE = '0.9.2';
const PREVIOUS_STABLE = '0.9.1';
const OLDER_STABLE = '0.9.0';
const RC1 = '0.9.0-rc.1';
const HISTORICAL_RC3 = '0.9.1-rc.3';
// 0.9.0's published notes called 0.9.1 the then-future line; keep that
// historical fact separate from the current candidate identity.
const HISTORICAL_FUTURE = '0.9.1';
const RED_RUN =
  'https://github.com/cyjyyd/dsh-ssh-tui/actions/runs/44881356855/job/136777141174';
const D5_AUDIT =
  'https://github.com/cyjyyd/dsh-ssh-tui/pull/89#issuecomment-7090676703';
const MAIN_CI_ATTEMPT1 =
  'https://github.com/cyjyyd/dsh-ssh-tui/actions/runs/45735121259/attempts/1';
const MAIN_CI_ATTEMPT2 =
  'https://github.com/cyjyyd/dsh-ssh-tui/actions/runs/45735121259/attempts/2';

// 0.9.1-rc.1 publication evidence, read back on 2026-12-10:
// GitHub Pre-release + npm `next`; `latest` stayed 0.9.0. The npm artifact's
// gitHead is the disclosed RC1 mismatch, not the source commit.
const PUBLISHED_RC = '0.9.1-rc.1';
const RC1_EVIDENCE = {
  version: '0.9.1-rc.1',
  date: '2026-12-07',
  releaseId: '471935812',
  tagObject: '4a4def4f9dba5a562c7fe08625cefa529daecab9',
  commit: 'c14e01a79d2379a3b7d7163d81877243769012cc',
  githubPublishedAt: '2026-12-07T07:21:41Z',
  npmShasum: '88bfe939a183a5dffb8889b9860526c50d3b2184',
  npmIntegrity:
    'sha512-25FUxZFDjEh/YmannMLrPbjnB8NiGKuNowWJTe80eB1AJt1W/jrCGfeKqdiIec7hQW+XRvt8CisCT+K2ZAsZow==',
  npmFiles: '306',
  npmGitHead: '7d8bb62681ad0e798bef36cef9df23d98423aa2b',
  next: '0.9.1-rc.1',
  latest: '0.9.0',
};

// 0.9.1 stable publication evidence, read back on 2026-12-19.
const STABLE_EVIDENCE = {
  version: '0.9.1',
  date: '2026-12-15',
  tag: 'v0.9.1',
  tagObject: 'd566d749c4e6b4a5ec68fdc4f56cfb7b7ecb7f3c',
  commit: '7133e6164f68f6d01f424321fb870c470b0a20bb',
  githubReleaseId: '483055605',
  githubPublishedAt: '2026-12-15T10:40:50Z',
  npmPublishedAt: '2026-12-15T10:45:36.308Z',
  npmShasum: 'fd502142165795b736dfdf214afe267930505a84',
  npmIntegrity:
    'sha512-Y6y9K9d5kzcl/4uDBsCCF7XImjQ9A3ZttCmfhVF02q45RDeTGkL8Vll+pPkLLcs0DjXLKaSwS53HUg4S/A35PQ==',
};

// 0.9.1-rc.3 publication evidence (GitHub Pre-release + npm `next`, 2026-12-13).
const RC3_EVIDENCE = {
  version: '0.9.1-rc.3',
  date: '2026-12-13',
  tagObject: 'c069ed5754789dc9890162f62a713194448ef31e',
  commit: '57b682267a64a7b6705df263bf4d87577329d3c8',
  npmShasum: 'dcbed25611a993b49122da05febd6f49efac3289',
  npmIntegrity:
    'sha512-l2qbNmbm1qBT4PbIpVVgI8FUWDb4cOrYTCfC0BL0JVVgm97mGqS9uX2HmRe5AJxiGVzKLrpQ2lk+Zdw/ofqx6A==',
};

// Exact publication evidence from #81 REL090-STABLE.RELEASE_R1
// (comment 7179544779). These values are data, not live lookups.
const EVIDENCE = {
  version: '0.9.0',
  date: '2026-11-26',
  githubReleaseId: '458821277',
  tagObject: 'f9fbbb8fa0470b086c76e1058f2149f2fa8e4faf',
  commit: '8f85ab4a0563c9366c8469d4ffaf7697563cfc36',
  githubPublishedAt: '2026-11-26T01:01:54Z',
  npmPublishedAt: '2026-11-26T01:05:32.535Z',
  t0: '2026-11-26T01:11:07Z',
  assetName: 'dsh-ssh-tui-0.9.0.tgz',
  assetBytes: '1,638,517',
  assetSha256: 'a0f53a972bdab7e1d714a9dd9edf3d516cff53c183a27155c45730c9f98c3ae1',
  npmShasum: '4ca0edd5ccecfbbbdf8fbcbe4f7cce1836b705a6',
  npmIntegrity:
    'sha512-cw6GfTMhK8Yy/Gw7E1/CsA0qbqJSfFqVKE0lFoMWySCbS1chGQbOolEYzGIePWj2To9YcPIc30Zj+x4qaMfeqQ==',
};
const ZH_DISCLOSURE =
  'Windows Server 系列（含 Server 2025）不在 0.9.0 支持范围。历史 Windows Server 2025 question-wait 双换行 CI RED 仍保留，根因未明；不保证 Server 兼容性。';
const EN_DISCLOSURE =
  'Windows Server family (including Server 2025) is outside the supported scope of 0.9.0. The historical Windows Server 2025 question-wait double-newline CI RED remains, with root cause unknown; Server compatibility is not guaranteed.';
const ZH_RC1_DISCLOSURE =
  'Windows Server 系列（含 Server 2025）不在 0.9.0-rc.1 支持范围。历史 Windows Server 2025 question-wait 双换行 CI RED 仍保留，根因未明；不保证 Server 兼容性。';
const EN_RC1_DISCLOSURE =
  'Windows Server family (including Server 2025) is outside the supported scope of 0.9.0-rc.1. The historical Windows Server 2025 question-wait double-newline CI RED remains, with root cause unknown; Server compatibility is not guaranteed.';
const ZH_091_DISCLOSURE =
  'Windows Server 系列（含 Server 2025）不在 0.9.1 支持范围。历史 Windows Server 2025 question-wait 双换行 CI RED 仍保留，根因未明；不保证 Server 兼容性。';
const EN_091_DISCLOSURE =
  'Windows Server family (including Server 2025) is outside the supported scope of 0.9.1. The historical Windows Server 2025 question-wait double-newline CI RED remains, with root cause unknown; Server compatibility is not guaranteed.';
const ZH_092_DISCLOSURE =
  'Windows Server 系列（含 Server 2025）不在 0.9.2 支持范围。历史 Windows Server 2025 question-wait 双换行 CI RED 仍保留，根因未明；不保证 Server 兼容性。';
const EN_092_DISCLOSURE =
  'Windows Server family (including Server 2025) is outside the supported scope of 0.9.2. The historical Windows Server 2025 question-wait double-newline CI RED remains, with root cause unknown; Server compatibility is not guaranteed.';
const LICENSE_SHA256 =
  'b3f6965611adca5d0259a542200cd12ecae6f49902a32ceea4d4e6ba01d2acdc';
const HISTORICAL_MITNC_10_SHA256 =
  '3604cc73ccb1f5f316f94df35fef7adb4b4f8b73faa94071f18368139a474101';

test('package identity is the unreleased 1.0.0-dev.1 development candidate with seven Hosts and MITNC-1.1 license', () => {
  const pkg = JSON.parse(read('package.json'));
  const lock = JSON.parse(read('package-lock.json'));
  const license = read('LICENSE');

  assert.equal(pkg.version, RC_IDENTITY, `package.json must identify the unreleased ${RC_IDENTITY} release candidate`);
  assert.equal(lock.version, RC_IDENTITY, 'package-lock.json root version must match the package');
  assert.equal(
    lock.packages['']?.version,
    RC_IDENTITY,
    'package-lock.json packages[""].version must match the package',
  );
  assert.notEqual(pkg.version, RELEASE,
    `the published ${RELEASE} stable must not remain the unreleased development package identity`);
  assert.notEqual(pkg.version, PREVIOUS_RC_IDENTITY,
    'the published 0.9.3-rc.1 prerelease must not remain the package identity');
  assert.notEqual(pkg.version, PUBLISHED_RC2,
    'the published 0.9.3-rc.2 prerelease must not remain the package identity');
  assert.notEqual(pkg.version, RC,
    `the published ${RC} prerelease must not remain the package identity`);
  assert.notEqual(pkg.version, PREVIOUS_STABLE,
    `the historical ${PREVIOUS_STABLE} stable must not remain the package identity`);
  assert.notEqual(pkg.version, HISTORICAL_RC3,
    `the published ${HISTORICAL_RC3} prerelease must not remain the package identity`);
  assert.notEqual(pkg.version, '0.9.4-rc.1',
    'the published 0.9.4-rc.1 prerelease must not remain the development package identity');
  assert.notEqual(pkg.version, '0.9.4-rc.2',
    'the published 0.9.4-rc.2 prerelease must not remain the development package identity');
  assert.equal(pkg.license, 'SEE LICENSE IN LICENSE', 'package.json must reference the LICENSE file');
  assert.equal(
    lock.packages['']?.license,
    'SEE LICENSE IN LICENSE',
    'package-lock.json root license must reference the LICENSE file',
  );
  assert.equal(
    createHash('sha256').update(license, 'utf8').digest('hex'),
    LICENSE_SHA256,
    'LICENSE must remain the byte-for-byte MITNC-1.1 text with the project copyright line',
  );
  assert.ok(
    !license.includes(HISTORICAL_MITNC_10_SHA256),
    'the checkout LICENSE must not carry the historical MITNC-1.0 digest as content',
  );
  assert.match(license, /^MIT \+ No Capture License \(MITNC-1\.1\)/m, 'LICENSE must be MITNC-1.1');
  assert.match(license, /^SPDX-License-Identifier: LicenseRef-MITNC-1\.1$/m, 'LICENSE must carry the MITNC SPDX id');
  assert.match(license, /^Copyright \(c\) 2026 cyjyyd$/m, 'LICENSE must keep the project copyright line');
  assert.doesNotMatch(license, /Copyright \(c\) 2026 The Shop/, 'LICENSE must replace the upstream copyright holder');
  assert.notEqual(license.trim(), 'MIT', 'the plain MIT-only LICENSE must be replaced');

  const compat = pkg.dsh?.compatibility;
  assert.ok(compat, 'package.json must keep dsh.compatibility');
  assert.equal(
    compat.dsh,
    UNION,
    'dsh.compatibility.dsh must stay the exact seven-Host retained union',
  );
  assert.equal(
    pkg.peerDependencies['@deepseek-ai/dsh-agent'],
    UNION,
    'the root peer window must agree with dsh.compatibility.dsh',
  );

  for (const host of HOSTS) {
    assert.equal(
      compat.dshReleases[host],
      'compatible',
      `dshReleases must keep ${host} compatible`,
    );
    assert.ok(
      UNION.split(' || ').includes(host),
      `${host} must be in the declared seven-Host union`,
    );
  }
  // The dropped lines keep an explicit refusal rather than disappearing: a store
  // that still offers this candidate to a 0.2.0/0.2.1 host would load a plugin
  // whose seams that line no longer gets.
  for (const dropped of DROPPED_HOSTS) {
    assert.equal(
      compat.dshReleases[dropped],
      'incompatible',
      `dshReleases must refuse the dropped ${dropped} line explicitly`,
    );
    assert.equal(
      UNION.split(' || ').includes(dropped),
      false,
      `${dropped} must not be in the declared seven-Host union`,
    );
  }
  // 0.9.4-rc.2 retires the 0.2.2 rc.1..rc.5 line: explicit incompatible, out
  // of the declared range and out of every dsh peer window. 0.2.2 users pin
  // the already-published 0.9.3 (no maintenance/security-update promise).
  for (const retired of RETIRED_022) {
    assert.equal(
      compat.dshReleases[retired],
      'incompatible',
      `dshReleases must refuse the retired ${retired} line explicitly`,
    );
    assert.equal(
      UNION.split(' || ').includes(retired),
      false,
      `${retired} must not be in the declared seven-Host union`,
    );
    for (const [peer, range] of Object.entries(pkg.peerDependencies ?? {})) {
      if (peer.startsWith('@deepseek-ai/dsh-')) {
        assert.equal(range.split(' || ').includes(retired), false, `${peer} must not admit retired ${retired}`);
      }
    }
  }
  assert.equal(
    Object.values(compat.dshReleases).filter((state) => state === 'compatible').length,
    7,
    `exactly seven Host releases are compatible for the ${RC_IDENTITY} candidate`,
  );
  // The 0.2.2 line's Cordis 4.1.0 leaves the peer window; 0.3.0-rc.1 / rc.2
  // still need 4.2.0, rc.3..rc.5 need 4.2.1 and 0.4.0-rc.1 needs 4.3.0.
  assert.equal(
    pkg.peerDependencies['@deepseek-ai/cordis'],
    '4.2.0 || 4.2.1 || 4.3.0',
    'the Cordis peer keeps every retained 0.3.0/0.4.0 floor and drops only the retired 4.1.0',
  );
  assert.equal(
    pkg.dsh?.compatibility?.dshReleases['0.4.0-rc.1'],
    'compatible',
    'the exact 0.4.0-rc.1 target remains compatible',
  );
  assert.equal(
    pkg.dsh?.compatibility?.dshReleases['0.4.0-rc.2'],
    'compatible',
    'the exact 0.4.0-rc.2 target is compatible',
  );
});

test('READMEs distinguish 0.9.2 stable / published 0.9.2-rc.1 from historical 0.9.1 / rc.1 / rc.2 / rc.3 and 0.9.0 / 0.8.6 / 0.9.0-rc.1', () => {
  const zh = read('README.md');
  const en = read('README.en.md');

  for (const [name, text] of [['README.md', zh], ['README.en.md', en]]) {
    assert.ok(
      !text.includes('COMPAT_ADMISSION_PENDING'),
      `${name} still describes rc.4/rc.5 admission as pending`,
    );
    assert.match(
      text,
      /package identity[^\n]{0,60}`0\.9\.2-rc\.1`/i,
      `${name} must name the ${RC} published prerelease package identity`,
    );
    assert.match(
      text,
      /`0\.9\.2` (?:Stable 的 package identity 为|stable package identity is) `0\.9\.2`/i,
      `${name} must name the ${RELEASE} stable package identity`,
    );
    assert.ok(text.includes(RELEASE), `${name} must name the current ${RELEASE} stable release`);
    assert.ok(text.includes(RC1), `${name} must record the historical ${RC1} prerelease`);
    assert.match(text, /MITNC-1\.1/, `${name} must carry the MITNC-1.1 license`);
    assert.match(text, /MIT \+ No Capture/, `${name} must describe MITNC-1.1 as MIT + No Capture`);
    assert.doesNotMatch(text, /MIT \+ No Claude/, `${name} must not describe the current license as MIT + No Claude`);
    assert.match(text, /EVIDENCE_LIMITED/, `${name} must keep the evidence limitation label`);
    assert.match(
      text,
      /NOT_MEASURED|NOT MEASURED/,
      `${name} must keep the not-measured boundary explicit`,
    );
    assert.match(text, /NOT_ADMITTED/, `${name} must distinguish newer unadmitted Hosts`);
    assert.match(
      text,
      /`0\.9\.4-rc\.2`[^\n]{0,200}(?:未发布|尚未发布|unreleased|not yet published|not published)/i,
      `${name} must mark ${RC_IDENTITY} as unreleased`,
    );
    assert.match(
      text,
      /(?:prerelease|预发布)[^\n]{0,120}(?:非|not)[^\n]{0,60}(?:Stable|稳定版)|(?:非\s*Stable|not\s+Stable)[^\n]{0,120}(?:prerelease|预发布)/i,
      `${name} must mark ${RC_IDENTITY} as a prerelease, not Stable`,
    );
    assert.match(
      text,
      /`0\.2\.2-rc\.[1-5]`[^\n]{0,200}`0\.9\.3`/i,
      `${name} must direct retired 0.2.2 users to pin the published 0.9.3`,
    );
    assert.match(
      text,
      /`0\.9\.3-rc\.2`[^\n]{0,200}(?:已发布|published)/i,
      `${name} must record the published ${PUBLISHED_RC2} historical prerelease`,
    );
    assert.ok(
      text.includes(PUBLISHED_RC2),
      `${name} must name the published ${PUBLISHED_RC2} prerelease`,
    );
    assert.ok(
      text.includes('0.9.3-rc.1'),
      `${name} must keep the published 0.9.3-rc.1 historical prerelease identity`,
    );
    assert.doesNotMatch(
      text,
      /dsh-ssh-tui@0\.9\.4(?![\w.-])|releases\/tag\/v0\.9\.4(?![\w.-])/u,
      `${name} must not claim an unauthorized 0.9.4 candidate release`,
    );
  }

  // Current published stable is 0.9.2, dated 2026-12-21.
  assert.match(
    zh,
    /当前已发布的稳定版是 `0\.9\.2`（2026-12-21）/,
    'README.md must name 0.9.2 (2026-12-21) as published stable',
  );
  assert.match(
    en,
    /current published stable release is `0\.9\.2` \(2026-12-21[,)]/i,
    'README.en.md must name 0.9.2 (2026-12-21) as published stable',
  );

  // 0.9.1, 0.9.0, 0.8.6 and 0.9.0-rc.1 are historical, not current.
  assert.match(
    zh,
    /`0\.9\.1`（2026-12-15[^\n]{0,80}(?:历史|historical)/,
    'README.md must mark 0.9.1 as previous stable history',
  );
  assert.match(
    en,
    /`0\.9\.1`[^\n]{0,80}(?:historical|previous stable)/i,
    'README.en.md must mark 0.9.1 as previous stable history',
  );
  assert.match(
    zh,
    /`0\.9\.0`（2026-11-26[^\n]{0,80}(?:均为历史|历史版本)/,
    'README.md must mark 0.9.0 as previous stable history',
  );
  assert.match(
    en,
    /`0\.9\.0`[^\n]{0,80}(?:historical|previous stable)/i,
    'README.en.md must mark 0.9.0 as previous stable history',
  );
  assert.match(zh, /0\.8\.6[^\n]{0,80}均为历史/, 'README.md must mark 0.8.6 historical');
  assert.match(en, /0\.8\.6[^\n]{0,80}historical/i, 'README.en.md must mark 0.8.6 historical');
  assert.match(zh, /0\.9\.0-rc\.1[^\n]{0,100}均为历史/, 'README.md must mark rc.1 historical');
  assert.match(en, /0\.9\.0-rc\.1[^\n]{0,100}historical/i, 'README.en.md must mark rc.1 historical');

  // 0.9.1-rc.1, rc.2, rc.3 and 0.9.2-rc.1 are published historical prereleases;
  // 0.9.2 is the current stable release and 0.9.1 is history.
  assert.match(zh, /`0\.9\.2-rc\.1`[^\n]{0,100}已发布/, 'README.md must mark 0.9.2-rc.1 published');
  assert.match(
    en,
    /`0\.9\.2-rc\.1`[^\n]{0,120}(?:were published|published)/i,
    'README.en.md must mark 0.9.2-rc.1 published',
  );
  for (const [name, text] of [['README.md', zh], ['README.en.md', en]]) {
    assert.ok(
      text.includes(RELEASE),
      `${name} must record the published ${RELEASE} stable`,
    );
    assert.ok(
      text.includes(RC),
      `${name} must record the published ${RC} prerelease`,
    );
    for (const rc of ['0.9.1-rc.1', '0.9.1-rc.2', '0.9.1-rc.3', '0.9.2-rc.1']) {
      assert.match(
        text,
        new RegExp(`releases/tag/v${rc.replace(/\./g, '\\.')}`, 'u'),
        `${name} must link the published ${rc} prerelease`,
      );
    }
    assert.match(
      text,
      /releases\/tag\/v0\.9\.1(?![\w.-])/u,
      `${name} must link the published v0.9.1 stable release`,
    );
    assert.match(
      text,
      /releases\/tag\/v0\.9\.2(?![\w.-])/u,
      `${name} must link the published v0.9.2 stable release`,
    );
    assert.match(
      text,
      /releases\/tag\/v0\.9\.2-rc\.1(?![\w.-])/u,
      `${name} must link the published v0.9.2-rc.1 prerelease`,
    );
    assert.doesNotMatch(
      text,
      /v0\.9\.2-rc\.2(?![\w.-])|v0\.9\.3(?![\w.-])/u,
      `${name} must not invent an unauthorized later release`,
    );
    assert.match(
      text,
      /releases\/tag\/v0\.9\.3-rc\.2(?![\w.-])/u,
      `${name} must link the published v0.9.3-rc.2 prerelease`,
    );
    assert.match(
      text,
      /releases\/tag\/v0\.9\.3-rc\.1(?![\w.-])/u,
      `${name} must link the published v0.9.3-rc.1 prerelease`,
    );
    assert.match(
      text,
      /`?latest`?[^\n]{0,40}`0\.9\.2`(?![\w.-])/u,
      `${name} must record latest = 0.9.2`,
    );
    assert.match(
      text,
      /`?next`?[^\n]{0,40}`0\.9\.2-rc\.1`/u,
      `${name} must record next = 0.9.2-rc.1`,
    );
    assert.match(
      text,
      /`?next`?[^\n]{0,60}`0\.9\.3-rc\.2`/u,
      `${name} must record next = 0.9.3-rc.2`,
    );
    assert.match(
      text,
      /`?latest`?[^\n]{0,40}`0\.9\.1`(?![\w.-])/u,
      `${name} must keep the historical latest = 0.9.1 readback`,
    );
    assert.match(
      text,
      /`?next`?[^\n]{0,40}`0\.9\.1`(?![\w.-])/u,
      `${name} must keep the historical next = 0.9.1 readback`,
    );
    assert.match(
      text,
      /`?next`?[^\n]{0,80}`?0\.9\.1-rc\.3`?/u,
      `${name} must record the historical next = 0.9.1-rc.3 readback`,
    );
  }

  // Keep the dated historical readback separate from the current measured
  // readback and from the proposed (not executed) prerelease channel.
  assert.match(
    zh,
    /2026-12-21[^\n]{0,160}`latest`[^\n]{0,40}`0\.9\.2`[^\n]{0,80}`next`[^\n]{0,40}`0\.9\.2-rc\.1`/u,
    'README.md must keep the dated 2026-12-21 latest = 0.9.2 / next = 0.9.2-rc.1 readback',
  );
  assert.match(
    en,
    /2026-12-21[^\n]{0,160}`latest`[^\n]{0,40}`0\.9\.2`[^\n]{0,80}`next`[^\n]{0,40}`0\.9\.2-rc\.1`/i,
    'README.en.md must keep the dated 2026-12-21 latest = 0.9.2 / next = 0.9.2-rc.1 readback',
  );
  assert.match(
    zh,
    /2026-12-23[^\n]{0,80}`latest`[^\n]{0,30}`next`[^\n]{0,60}`0\.9\.2`/u,
    'README.md must record the 2026-12-23 readback latest = next = 0.9.2',
  );
  assert.match(
    en,
    /2026-12-23[^\n]{0,80}`latest`[^\n]{0,30}`next`[^\n]{0,60}`0\.9\.2`/i,
    'README.en.md must record the 2026-12-23 readback latest = next = 0.9.2',
  );
  assert.match(
    zh,
    /2026-12-26[^\n]{0,120}`latest`[^\n]{0,40}`0\.9\.2`[^\n]{0,80}`next`[^\n]{0,40}`0\.9\.3-rc\.2`/u,
    'README.md must record the 2026-12-26 readback latest = 0.9.2 / next = 0.9.3-rc.2',
  );
  assert.match(
    en,
    /2026-12-26[^\n]{0,120}`latest`[^\n]{0,40}`0\.9\.2`[^\n]{0,80}`next`[^\n]{0,40}`0\.9\.3-rc\.2`/i,
    'README.en.md must record the 2026-12-26 readback latest = 0.9.2 / next = 0.9.3-rc.2',
  );
  assert.match(
    zh,
    /(?:若[^\n]{0,40}批准|拟)[^\n]{0,120}`next`[^\n]{0,100}`latest`[^\n]{0,40}`0\.9\.2`/u,
    'README.md must name the proposed next-only channel while latest stays 0.9.2',
  );
  assert.match(
    en,
    /proposed[^\n]{0,140}`next`[^\n]{0,100}`latest`[^\n]{0,40}`0\.9\.2`/i,
    'README.en.md must name the proposed next-only channel while latest stays 0.9.2',
  );

  // Old candidate / stale release wording is gone.
  assert.doesNotMatch(
    zh,
    /`0\.9\.1`[^\n]{0,20}(?:尚未发布|未发布)/,
    'README.md still marks 0.9.1 unreleased',
  );
  assert.doesNotMatch(
    en,
    /`0\.9\.1`[^\n]{0,30}(?:unreleased|not yet published|future)/i,
    'README.en.md still marks 0.9.1 unreleased',
  );
  assert.doesNotMatch(
    zh,
    /0\.9\.1-rc\.3[^\n]{0,30}(?:未发布|unpublished)/u,
    'README.md still calls 0.9.1-rc.3 an unpublished candidate',
  );
  assert.doesNotMatch(
    en,
    /0\.9\.1-rc\.3[^\n]{0,40}(?:unpublished|not yet published)/i,
    'README.en.md still calls 0.9.1-rc.3 an unpublished candidate',
  );
  assert.doesNotMatch(
    zh,
    /`0\.9\.2-rc\.1`[^\n]{0,100}(?:尚未发布|未发布)/u,
    'README.md still marks 0.9.2-rc.1 unreleased',
  );
  assert.doesNotMatch(
    en,
    /`0\.9\.2-rc\.1`[^\n]{0,120}(?:unreleased|not yet published|future)/i,
    'README.en.md still marks 0.9.2-rc.1 unreleased',
  );
  assert.doesNotMatch(
    zh,
    /`?next`?[^\n]{0,40}0\.9\.1-rc\.2/u,
    'README.md still records stale next = 0.9.1-rc.2',
  );
  assert.doesNotMatch(
    en,
    /`?next`?[^\n]{0,40}0\.9\.1-rc\.2/u,
    'README.en.md still records stale next = 0.9.1-rc.2',
  );
  assert.doesNotMatch(zh, /尚未公开发布的 `0\.9\.0` 稳定候选/, 'README.md still calls 0.9.0 unpublished');
  assert.doesNotMatch(en, /unreleased[^\n]{0,40}`0\.9\.0` stable candidate/i, 'README.en.md still calls 0.9.0 unpublished');
  assert.doesNotMatch(zh, /stable candidate in preparation/, 'README.md still carries candidate status');
  assert.doesNotMatch(en, /stable candidate in preparation/i, 'README.en.md still carries candidate status');
});

test('READMEs carry the conspicuous Chinese + English Windows Server exclusion', () => {
  for (const name of ['README.md', 'README.en.md']) {
    const text = read(name);
    assert.ok(text.includes(ZH_092_DISCLOSURE), `${name} is missing the exact Chinese 0.9.2 OS disclosure`);
    assert.ok(text.includes(EN_092_DISCLOSURE), `${name} is missing the exact English 0.9.2 OS disclosure`);
    assert.ok(!text.includes(ZH_091_DISCLOSURE), `${name} must not keep the stale 0.9.1 OS exclusion as current`);
    assert.ok(!text.includes(EN_091_DISCLOSURE), `${name} must not keep the stale 0.9.1 OS exclusion as current`);
    assert.ok(text.includes(RED_RUN), `${name} must link the original Windows Server 2025 RED`);
    assert.ok(text.includes(D5_AUDIT), `${name} must link the bounded D5 audit`);
  }
});

test('0.9.0-rc.1 release notes are preserved as the published historical prerelease', () => {
  const path = 'docs/release-notes-0.9.0-rc.1.md';
  assert.ok(existsSync(new URL(`../${path}`, import.meta.url)), `${path} must exist`);
  const notes = read(path);

  assert.match(notes, /HISTORICAL PUBLISHED PRERELEASE/, `${path} must be marked historical`);
  assert.match(notes, /GitHub prerelease/, `${path} must record the published GitHub prerelease`);
  assert.match(notes, /npm dist-tag `next`/, `${path} must record the published npm next tag`);
  assert.ok(
    notes.includes(ZH_RC1_DISCLOSURE),
    `${path} must keep the historical Chinese 0.9.0-rc.1 disclosure verbatim`,
  );
  assert.ok(
    notes.includes(EN_RC1_DISCLOSURE),
    `${path} must keep the historical English 0.9.0-rc.1 disclosure verbatim`,
  );
  assert.ok(
    notes.includes('docs/release-notes-0.9.0.md'),
    `${path} must link the now-published 0.9.0 release notes`,
  );
  assert.match(
    notes,
    /`?0\.9\.0`? 已于 2026-11-26 发布为 Stable/,
    `${path} must point to the published 0.9.0 stable without rewriting its own history`,
  );
  assert.ok(notes.includes(RED_RUN), `${path} must preserve the historical RED link verbatim`);
  assert.ok(notes.includes(D5_AUDIT), `${path} must preserve the historical D5 link verbatim`);
});

test('0.9.1-rc.1 release notes record the published prerelease and keep the preparation record', () => {
  const path = 'docs/release-notes-0.9.1-rc.1.md';
  assert.ok(existsSync(new URL(`../${path}`, import.meta.url)), `${path} must exist`);
  const notes = read(path);

  assert.match(notes, /HISTORICAL PUBLISHED PRERELEASE/, `${path} must carry the published marker`);
  assert.match(notes, /GitHub Pre-release/, `${path} must record the GitHub prerelease`);
  assert.match(notes, /dist-tag `next`/, `${path} must record the npm next tag`);
  for (const token of [
    RC1_EVIDENCE.releaseId,
    RC1_EVIDENCE.tagObject,
    RC1_EVIDENCE.commit,
    RC1_EVIDENCE.githubPublishedAt,
    RC1_EVIDENCE.npmShasum,
    RC1_EVIDENCE.npmIntegrity,
    RC1_EVIDENCE.npmGitHead,
  ]) {
    assert.ok(notes.includes(token), `${path} must record the exact ${token} evidence`);
  }
  assert.ok(
    notes.includes(`\`latest\` = \`${RC1_EVIDENCE.latest}\``),
    `${path} must record latest = ${RC1_EVIDENCE.latest}`,
  );
  assert.ok(
    notes.includes(`\`next\` = \`${RC1_EVIDENCE.next}\``),
    `${path} must record next = ${RC1_EVIDENCE.next}`,
  );
  assert.ok(notes.includes(`${RC1_EVIDENCE.npmFiles} files`), `${path} must record the npm file count`);
  assert.ok(notes.includes('不在 `0.9.1-rc.1` 支持范围'), `${path} must keep the Chinese OS exclusion`);
  assert.match(
    notes,
    /outside the supported scope of\s*\n?>?\s*`0\.9\.1-rc\.1`/,
    `${path} must keep the English OS exclusion`,
  );
  assert.match(notes, /发布准备阶段记录/, `${path} must keep the preparation record as history`);
  assert.ok(
    notes.includes('release/0.9.1-rc.1-prep2'),
    `${path} must keep the preparation branch fact`,
  );
});

test('release notes record the immutable published 0.9.0 release and exact evidence', () => {
  const path = 'docs/release-notes-0.9.0.md';
  assert.ok(existsSync(new URL(`../${path}`, import.meta.url)), `${path} must exist`);
  const notes = read(path);

  assert.match(notes, /# 0\.9\.0 — 已发布 Stable（2026-11-26）/, `${path} must say published stable`);
  assert.match(notes, /PUBLISHED STABLE/, `${path} must carry the English published marker`);
  assert.ok(notes.includes(EVIDENCE.date), `${path} must record the publication date`);
  assert.ok(notes.includes(`GitHub Release id \`${EVIDENCE.githubReleaseId}\``), `${path} must record the GitHub release id`);
  assert.ok(notes.includes(EVIDENCE.tagObject), `${path} must record the annotated tag object`);
  assert.ok(notes.includes(EVIDENCE.commit), `${path} must record the exact source commit`);
  assert.ok(notes.includes(EVIDENCE.githubPublishedAt), `${path} must record the GitHub publish time`);
  assert.ok(notes.includes(EVIDENCE.npmPublishedAt), `${path} must record the npm publish time`);
  assert.ok(notes.includes(EVIDENCE.t0), `${path} must record T0`);
  assert.ok(notes.includes(EVIDENCE.assetName), `${path} must record the exact asset name`);
  assert.ok(notes.includes(`${EVIDENCE.assetBytes} B`), `${path} must record the exact asset size`);
  assert.ok(notes.includes(EVIDENCE.assetSha256), `${path} must record the asset SHA-256`);
  assert.ok(notes.includes(EVIDENCE.npmShasum), `${path} must record the npm shasum`);
  assert.ok(notes.includes(EVIDENCE.npmIntegrity), `${path} must record the npm integrity`);
  assert.match(notes, /`latest`[^\n]{0,30}`next`[^\n]{0,40}`0\.9\.0`/, `${path} must record both dist-tags`);
  assert.match(notes, /HOLD/, `${path} must retain the independent readback HOLD`);
  assert.match(notes, /独立[^\n]{0,40}(?:读回|字节)[^\n]{0,40}(?:HOLD|未完成|仍未)/, `${path} must explain the independent byte readback limitation`);

  // The main CI first RED / retry is evidence, not a silent all-green claim.
  assert.ok(notes.includes(MAIN_CI_ATTEMPT1), `${path} must link the first main CI attempt`);
  assert.ok(notes.includes(MAIN_CI_ATTEMPT2), `${path} must link the retry`);
  assert.match(notes, /INCONCLUSIVE/, `${path} must classify the flake as INCONCLUSIVE`);
  assert.match(notes, /NOT_REPRODUCED/, `${path} must record the non-reproduction`);

  for (const host of HISTORICAL_HOSTS) {
    assert.ok(notes.includes(host), `${path} must list the exact ${host} Host pin`);
  }
  for (const token of [
    'W6B',
    '/terminal',
    'TITLE.G1',
    '/rename',
    '/context',
    'Overview',
    'Composition',
    'cache-only',
    'EVIDENCE_LIMITED',
    'NOT_MEASURED',
  ]) {
    assert.ok(notes.includes(token), `${path} must document ${token}`);
  }
  for (const token of [
    'Windows 10',
    'Windows 11',
    'Windows Terminal',
    '九条 Host',
    '六条 ConPTY',
    'characterization',
  ]) {
    assert.ok(notes.includes(token), `${path} must document ${token}`);
  }
  assert.ok(notes.includes(ZH_DISCLOSURE), 'release notes must carry the Chinese OS disclosure');
  assert.ok(notes.includes(EN_DISCLOSURE), 'release notes must carry the English OS disclosure');
  assert.ok(notes.includes(RED_RUN), 'release notes must link the original RED');
  assert.ok(notes.includes(D5_AUDIT), 'release notes must link the D5 audit');

  // Explicit exclusions, by name. No new user feature is claimed.
  for (const token of [
    '#49',
    '#50',
    '#73',
    '/search',
    'Picker',
    'F2',
    'archive',
    'restore',
    'delete',
    'reset',
    'AgentTeam',
  ]) {
    assert.ok(notes.includes(token), `${path} must list the ${token} exclusion`);
  }

  // 0.9.1 was the future line at 0.9.0 publication; never a release in these notes.
  assert.ok(
    notes.includes(HISTORICAL_FUTURE),
    `${path} must distinguish the then-future 0.9.1 line`,
  );
  assert.doesNotMatch(
    notes,
    /v0\.9\.1|releases\/tag\/v0\.9\.1|dsh-ssh-tui@0\.9\.1/,
    `${path} must not hardcode an unapproved 0.9.1 release`,
  );
  assert.doesNotMatch(
    notes,
    /0\.9\.0[^\n]{0,40}(?:未发布|not published|unpublished)/i,
    `${path} must not describe the immutable 0.9.0 release as unpublished`,
  );
});

test('CHANGELOG records the 0.9.2 stable, published 0.9.2-rc.1 / 0.9.1 stable / rc.3 / rc.2 / rc.1 and 0.9.0', () => {
  const changelog = read('CHANGELOG.md');
  assert.match(
    changelog,
    /## 0\.9\.2 — 稳定版（2026-12-21）/,
    'CHANGELOG.md must record 0.9.2 as the published stable',
  );
  assert.match(
    changelog,
    /## 0\.9\.2-rc\.1 — 已发布预发布 \/ 历史（2026-12-20）/,
    'CHANGELOG.md must mark 0.9.2-rc.1 as the published historical prerelease',
  );
  assert.match(
    changelog,
    /MITNC-1\.0/,
    'CHANGELOG.md must record the MITNC-1.0 license inheritance',
  );
  assert.match(
    changelog,
    /许可对齐 MITNC-1\.1/,
    'CHANGELOG.md must record the current MITNC-1.1 license alignment',
  );
  assert.ok(
    changelog.includes(LICENSE_SHA256),
    'CHANGELOG.md must record the current MITNC-1.1 LICENSE SHA-256',
  );
  assert.match(
    changelog,
    /SEE LICENSE IN LICENSE/,
    'CHANGELOG.md must record the SEE LICENSE IN LICENSE package field',
  );
  assert.match(
    changelog,
    /八条精确 Host/,
    'CHANGELOG.md must keep the exact eight-Host window for 0.9.2',
  );
  assert.match(
    changelog,
    /`latest` = `0\.9\.2`/,
    'CHANGELOG.md must record the 0.9.2 latest readback',
  );
  assert.match(
    changelog,
    /`next`[^\n]{0,20}`0\.9\.2-rc\.1`/,
    'CHANGELOG.md must record next remains 0.9.2-rc.1',
  );
  assert.match(
    changelog,
    /## 0\.9\.3 开发线 — C0 兼容补丁（未发布，2026-12-22）/,
    'CHANGELOG.md must record the unreleased 0.9.3 C0 compatibility patch',
  );
  assert.match(
    changelog,
    /## 0\.9\.3-rc\.1 — 未发布预发布候选（2026-12-23/,
    'CHANGELOG.md must record the unreleased 0.9.3-rc.1 prerelease candidate',
  );
  assert.match(
    changelog,
    /0\.3\.0-rc\.4/,
    'CHANGELOG.md must record the added ninth Host 0.3.0-rc.4',
  );
  assert.match(
    changelog,
    /## 0\.9\.1 — 稳定版（2026-12-15）/,
    'CHANGELOG.md must record 0.9.1 as the published stable',
  );
  for (const token of [
    STABLE_EVIDENCE.tag,
    STABLE_EVIDENCE.tagObject,
    STABLE_EVIDENCE.commit,
    STABLE_EVIDENCE.npmShasum,
    STABLE_EVIDENCE.npmIntegrity,
  ]) {
    assert.ok(
      changelog.includes(token),
      `CHANGELOG.md must record the ${token} 0.9.1 publication evidence`,
    );
  }
  assert.match(
    changelog,
    /`latest` = `0\.9\.1`/,
    'CHANGELOG.md must record the 0.9.1 latest readback',
  );
  assert.match(
    changelog,
    /`next` = `0\.9\.1`/,
    'CHANGELOG.md must record the 0.9.1 next readback',
  );
  assert.match(
    changelog,
    /## 0\.9\.1-rc\.3 — 已发布预发布 \/ 历史（2026-12-13）/,
    'CHANGELOG.md must mark 0.9.1-rc.3 as the published historical prerelease',
  );
  for (const token of [
    RC3_EVIDENCE.tagObject,
    RC3_EVIDENCE.commit,
    RC3_EVIDENCE.npmShasum,
    RC3_EVIDENCE.npmIntegrity,
  ]) {
    assert.ok(
      changelog.includes(token),
      `CHANGELOG.md must record the ${token} rc.3 publication evidence`,
    );
  }
  assert.match(
    changelog,
    /## 0\.9\.1-rc\.2 — 发布候选（冻结于 2026-12-10）/,
    'CHANGELOG.md must record the 0.9.1-rc.2 candidate with its freeze date',
  );
  assert.match(
    changelog,
    /冻结时尚未发布/,
    'CHANGELOG.md must qualify the unpublished status with the freeze, not an unqualified claim',
  );
  assert.match(
    changelog,
    /## 0\.9\.1-rc\.1 — 已发布预发布 \/ 历史（2026-12-07）/,
    'CHANGELOG.md must mark 0.9.1-rc.1 as the published historical prerelease',
  );
  for (const token of [
    RC1_EVIDENCE.releaseId,
    RC1_EVIDENCE.tagObject,
    RC1_EVIDENCE.commit,
    RC1_EVIDENCE.npmShasum,
  ]) {
    assert.ok(changelog.includes(token), `CHANGELOG.md must record the ${token} rc.1 publication evidence`);
  }
  assert.match(
    changelog,
    /## 0\.9\.0 — 稳定版（2026-11-26）/,
    'CHANGELOG.md must record 0.9.0 as the published stable',
  );
  assert.match(
    changelog,
    /docs\/release-notes-0\.9\.0\.md/,
    'CHANGELOG.md must link the 0.9.0 release notes',
  );
  assert.match(
    changelog,
    /## 0\.9\.0-rc\.1 — 已发布预发布 \/ 历史（2026-11-24）/,
    'CHANGELOG.md must mark 0.9.0-rc.1 as the published historical prerelease',
  );
  assert.match(
    changelog,
    /docs\/release-notes-0\.9\.0-rc\.1\.md/,
    'CHANGELOG.md must keep the historical rc.1 release-notes link',
  );
  for (const token of [
    '/terminal',
    '/rename',
    '/context',
    'Windows Server',
    'EVIDENCE_LIMITED',
    '生命周期',
    '严格',
    'EPERM',
    '脱敏',
  ]) {
    assert.ok(changelog.includes(token), `CHANGELOG.md must mention ${token}`);
  }

  // The pre-publication candidate section must not survive as the current one.
  assert.doesNotMatch(
    changelog,
    /## 0\.9\.0 — 稳定候选准备（未发布）/,
    'CHANGELOG.md still labels published 0.9.0 as an unpublished candidate',
  );
  assert.doesNotMatch(
    changelog,
    /## 0\.9\.0 — 稳定版$/m,
    'CHANGELOG.md must not invent a second, undated 0.9.0 stable section',
  );
  assert.doesNotMatch(
    changelog,
    /## 0\.9\.1 — 开发中（未发布）/,
    'CHANGELOG.md still labels published 0.9.1 as unreleased development',
  );

  const rc093Start = changelog.indexOf('## 0.9.3-rc.1');
  const dev093Start = changelog.indexOf('## 0.9.3 开发线');
  const stable092Start = changelog.indexOf('## 0.9.2 — 稳定版');
  const candidateStart = changelog.indexOf('## 0.9.2-rc.1');
  const stableStart = changelog.indexOf('## 0.9.1 — 稳定版');
  const rc3Start = changelog.indexOf('## 0.9.1-rc.3');
  const rc2Start = changelog.indexOf('## 0.9.1-rc.2');
  const rc1Start = changelog.indexOf('## 0.9.1-rc.1');
  const previousStableStart = changelog.indexOf('## 0.9.0 — 稳定版');
  assert.ok(
    rc093Start >= 0 &&
      dev093Start > rc093Start &&
      stable092Start > dev093Start &&
      candidateStart > stable092Start &&
      stableStart > candidateStart &&
      rc3Start > stableStart &&
      rc2Start > rc3Start &&
      rc1Start > rc2Start &&
      previousStableStart > rc1Start,
    'the 0.9.3-rc.1, 0.9.3 dev, 0.9.2 stable, 0.9.2-rc.1, 0.9.1 stable, rc.3, rc.2, rc.1 and 0.9.0 sections must stay in that order',
  );
  const rc093Section = changelog.slice(rc093Start, dev093Start);
  assert.match(rc093Section, /2026-12-23/, 'the 0.9.3-rc.1 section must record its preparation date');
  assert.match(rc093Section, /未发布/, 'the 0.9.3-rc.1 section must mark it unreleased');
  assert.match(
    rc093Section,
    /`latest` = `next` = `0\.9\.2`/,
    'the 0.9.3-rc.1 section must record the current 2026-12-23 readback latest = next = 0.9.2',
  );
  assert.match(
    rc093Section,
    /`next` = `0\.9\.2-rc\.1`/,
    'the 0.9.3-rc.1 section must keep the historical 2026-12-21 next = 0.9.2-rc.1 readback',
  );
  assert.match(rc093Section, /`0\.9\.3-rc\.1` 尚未发布/, 'the 0.9.3-rc.1 section must mark the RC unpublished');
  assert.match(rc093Section, /`latest` 保留 `0\.9\.2`/, 'the 0.9.3-rc.1 section must keep latest on 0.9.2');
  assert.doesNotMatch(
    rc093Section,
    /0\.9\.3-rc\.1[^\n]{0,40}已发布/,
    'the 0.9.3-rc.1 section must not claim the RC was published',
  );
  const stable092Section = changelog.slice(stable092Start, candidateStart);
  assert.match(stable092Section, /2026-12-21/, 'the 0.9.2 stable section must record its date');
  assert.match(stable092Section, /八条/, 'the 0.9.2 stable section must record the eight-Host window');
  assert.match(
    stable092Section,
    /`latest` = `0\.9\.2`/,
    'the 0.9.2 stable section must record latest = 0.9.2',
  );
  assert.match(
    stable092Section,
    /`next` 保留 `0\.9\.2-rc\.1`/,
    'the 0.9.2 stable section must record next = 0.9.2-rc.1',
  );
  assert.doesNotMatch(
    stable092Section,
    /0\.3\.0-rc\.4/,
    'the 0.9.2 stable section must not declare an undeclared Host',
  );
  const rc092Section = changelog.slice(candidateStart, stableStart);
  assert.match(rc092Section, /已发布/, 'the 0.9.2-rc.1 section must record its publication');
  assert.match(rc092Section, /2026-12-20/, 'the 0.9.2-rc.1 section must record its publication date');
  const stableSection = changelog.slice(stableStart, rc3Start);
  assert.match(stableSection, /2026-12-15/, 'the 0.9.1 stable section must record its date');
  assert.match(
    stableSection,
    /`latest` = `0\.9\.1`/,
    'the 0.9.1 stable section must record latest = 0.9.1',
  );
  assert.match(
    stableSection,
    /六 Host|六条/,
    'the 0.9.1 stable section must record the six-Host window',
  );
  const rc3Section = changelog.slice(rc3Start, rc2Start);
  assert.match(rc3Section, /已发布/, 'the 0.9.1-rc.3 section must record its publication');
  assert.match(rc3Section, /2026-12-13/, 'the 0.9.1-rc.3 section must record the publication date');
  const rc2Section = changelog.slice(rc2Start, rc1Start);
  assert.match(rc2Section, /未发布/, 'the 0.9.1-rc.2 section must say it is unreleased');
  assert.doesNotMatch(
    rc2Section,
    /已发布|published stable|release id/i,
    'the 0.9.1-rc.2 section must not claim a publication',
  );
  const rc1Section = changelog.slice(rc1Start, previousStableStart);
  assert.match(rc1Section, /已发布/, 'the 0.9.1-rc.1 section must record its publication');
  assert.match(rc1Section, /2026-12-07/, 'the 0.9.1-rc.1 section must record the publication date');
});

test('release docs record published 0.9.2 stable / 0.9.2-rc.1 prerelease history and 0.9.1 stable', () => {
  const release = read('docs/release.md');
  assert.match(
    release,
    /0\.9\.3-rc\.1`? 发布候选准备（2026-12-23/,
    'docs/release.md must record the 0.9.3-rc.1 preparation entry',
  );
  assert.match(
    release,
    /2026-12-23[^\n]{0,120}`latest` = `next` = `0\.9\.2`/u,
    'docs/release.md must record the 2026-12-23 current readback latest = next = 0.9.2',
  );
  assert.match(
    release,
    /2026-12-21[^\n]{0,160}`latest`[^\n]{0,40}`0\.9\.2`[^\n]{0,80}`next`[^\n]{0,40}`0\.9\.2-rc\.1`/u,
    'docs/release.md must keep the dated 2026-12-21 latest = 0.9.2 / next = 0.9.2-rc.1 readback',
  );
  assert.match(
    release,
    /`0\.9\.3-rc\.1` 尚未发布/,
    'docs/release.md must mark 0.9.3-rc.1 unpublished',
  );
  assert.match(
    release,
    /npm publish[^\n]{0,120}--tag next/,
    'docs/release.md must name the proposed next publish channel',
  );
  assert.match(
    release,
    /`latest` 保留 `0\.9\.2`/,
    'docs/release.md must keep latest on 0.9.2 for the prerelease',
  );
  assert.match(
    release,
    /npm dist-tag add dsh-ssh-tui@0\.9\.2 next/,
    'docs/release.md must record the 0.9.2 next rollback anchor',
  );
  const rcPrep = release.slice(
    release.indexOf('0.9.3-rc.1 发布候选准备'),
    release.indexOf('0.9.3 开发线 F4–F5 候选冻结收口'),
  );
  assert.doesNotMatch(
    rcPrep,
    /npm publish[^\n]{0,80}--tag latest/,
    'the 0.9.3-rc.1 entry in docs/release.md must not propose publishing the RC to latest',
  );
  assert.match(
    release,
    /1m28s/,
    'docs/release.md must record the frozen dev 0.9.3 long-task acceptance duration',
  );
  assert.match(
    release,
    /160\/160/,
    'docs/release.md must record the Linux isolated mock 160/160 evidence',
  );
  assert.match(
    release,
    /RC[^\n]{0,80}(?:尚未|未)[^\n]{0,30}真人测试|RC bytes[^\n]{0,80}NOT_MEASURED/i,
    'docs/release.md must not claim the RC bytes were human-tested',
  );
  assert.match(
    release,
    /0\.9\.2 稳定版发布（2026-12-21）/,
    'docs/release.md must record the 0.9.2 stable publication',
  );
  assert.match(
    release,
    /MITNC-1\.0/,
    'docs/release.md must record the MITNC-1.0 inheritance',
  );
  assert.match(
    release,
    /当前许可（2026-12-30/u,
    'docs/release.md must record the current MITNC-1.1 license note',
  );
  assert.ok(
    release.includes(LICENSE_SHA256),
    'docs/release.md must record the current MITNC-1.1 LICENSE SHA-256',
  );
  assert.match(
    release,
    /SEE LICENSE IN LICENSE/,
    'docs/release.md must record the SEE LICENSE IN LICENSE package field',
  );
  assert.match(
    release,
    /release-notes-0\.9\.2\.md/,
    'docs/release.md must link the 0.9.2 stable release notes',
  );
  assert.match(release, /`latest` = `0\.9\.2`/, 'docs/release.md must record latest = 0.9.2');
  assert.match(
    release,
    /`next` 保留 `0\.9\.2-rc\.1`/,
    'docs/release.md must record next remains 0.9.2-rc.1',
  );
  assert.match(
    release,
    /0\.9\.2-rc\.1`? 于 2026-12-20 发布为[\s\S]{0,80}GitHub Pre-release/,
    'docs/release.md must record 0.9.2-rc.1 as published prerelease history',
  );
  assert.match(
    release,
    /0\.9\.1 稳定版发布（2026-12-15）/,
    'docs/release.md must record the 0.9.1 stable publication',
  );
  assert.match(release, /`latest` = `0\.9\.1`/, 'docs/release.md must record latest = 0.9.1');
  assert.match(release, /`next` = `0\.9\.1`/, 'docs/release.md must record next = 0.9.1');
  assert.match(
    release,
    /0\.9\.2 开发线（`dev\/relay-0\.9\.2`，当时未发布 RC `0\.9\.2-rc\.1`；后于 2026-12-20 发布为预发布历史）/,
    'docs/release.md must keep the 0.9.2 development line tied to the historical 0.9.2-rc.1 RC',
  );
  assert.match(release, /npm publish --tag next/, 'docs/release.md must name the proposed next channel');
  assert.match(
    release,
    /`latest` 当时保持 `0\.9\.1`/,
    'docs/release.md must record that latest stayed on 0.9.1 for the prerelease',
  );
  assert.match(
    release,
    /npm dist-tag add dsh-ssh-tui@0\.9\.1 next/,
    'docs/release.md must record the next rollback anchor',
  );
  assert.doesNotMatch(
    release,
    /不越过\s*\n?>?\s*待定的前一版本发布顺序/,
    'docs/release.md must not claim the previous release order is still pending',
  );
  assert.doesNotMatch(
    release,
    /本候选尚未跑完整 CI，也未发布/,
    'docs/release.md must not claim 0.9.1-rc.3 was never published',
  );

  const card = read('docs/windows-0.9.2-test-card.md');
  assert.match(
    card,
    /当前已发布 Stable 是 `0\.9\.2`（2026-12-21/,
    'the Windows test card must record 0.9.2 as the current stable',
  );
  assert.match(
    card,
    /`?latest`? = `?0\.9\.2`?/,
    'the Windows test card must record latest = 0.9.2',
  );
  assert.match(
    card,
    /`?next`? = `?0\.9\.2-rc\.1`?/,
    'the Windows test card must record next = 0.9.2-rc.1',
  );
  assert.match(card, /0\.9\.2-rc\.1/, 'the Windows test card must name the published 0.9.2-rc.1 prerelease');
  assert.doesNotMatch(
    card,
    /0\.9\.2-rc\.1` 当前未冻结|当前未发布 RC `0\.9\.2-rc\.1`/,
    'the Windows test card must not call 0.9.2-rc.1 the current unreleased RC',
  );
  assert.match(
    card,
    /dsh-ssh-tui-0\.9\.2-rc\.1\.tgz/,
    'the Windows test card must name the RC tarball for future manual testing',
  );
  assert.match(
    card,
    /dsh-ssh-tui-0\.9\.2\.tgz/,
    'the Windows test card must keep the old 0.9.2 tarball as history',
  );
  assert.match(
    card,
    /未.*改名.*重打.*RC/,
    'the Windows test card must say the old tarball was not renamed/repacked as the RC',
  );
  assert.match(card, /NOT_MEASURED/, 'the Windows test card must keep Windows NOT_MEASURED');
  assert.doesNotMatch(
    card,
    /0\.9\.1 正式版尚未出现/,
    'the Windows test card must not claim 0.9.1 is unpublished',
  );
  assert.doesNotMatch(
    card,
    /没有 `v0\.9\.1` 正式 tag/,
    'the Windows test card must not claim v0.9.1 tag is missing',
  );
});

test('0.9.3-rc.1 release notes and Windows docs separate dev acceptance from RC bytes and keep OPEN issues', () => {
  const path = 'docs/release-notes-0.9.3-rc.1.md';
  assert.ok(existsSync(new URL(`../${path}`, import.meta.url)), `${path} must exist`);
  const notes = read(path);

  assert.match(notes, /^# 0\.9\.3-rc\.1 /, `${path} must title the 0.9.3-rc.1 candidate`);
  assert.match(
    notes,
    /RC CANDIDATE — NOT_RELEASE \/ NOT_PUBLISHED/,
    `${path} must stay an unpublished preparation document`,
  );
  assert.match(notes, /2026-12-23 只读读回[^\n]{0,120}`latest`[^\n]{0,40}`0\.9\.2`/u,
    `${path} must record the current readback latest = 0.9.2`);
  assert.match(notes, /2026-12-23 只读读回[^\n]{0,160}`next`[^\n]{0,40}`0\.9\.2`/u,
    `${path} must record the current readback next = 0.9.2`);
  assert.match(
    notes,
    /2026-12-21[^\n]{0,160}`latest`[^\n]{0,40}`0\.9\.2`[^\n]{0,80}`next`[^\n]{0,40}`0\.9\.2-rc\.1`/u,
    `${path} must keep the dated 2026-12-21 latest = 0.9.2 / next = 0.9.2-rc.1 readback`,
  );
  assert.match(notes, /`0\.9\.3-rc\.1` 尚未发布/, `${path} must mark the RC unpublished`);
  assert.match(notes, /registry E404/, `${path} must record the unpublished E404 readback`);
  assert.match(notes, /`package identity`[^\n]{0,80}`0\.9\.3-rc\.1`|package identity[^\n]{0,80}`0\.9\.3-rc\.1`/i,
    `${path} must carry the tracked 0.9.3-rc.1 package identity`);
  assert.match(notes, /`0\.9\.3`（未发布开发候选）|未发布开发候选 `0\.9\.3`/,
    `${path} must record that the earlier 0.9.3 dev candidate identity was never published`);
  assert.match(notes, /MITNC-1\.0/, `${path} must record the MITNC-1.0 license`);
  assert.ok(notes.includes(HISTORICAL_9_UNION), `${path} must carry the historical nine-Host union`);
  assert.match(notes, /Windows Server 不在 `0\.9\.3-rc\.1` 支持范围/, `${path} must carry the Windows Server exclusion`);
  assert.match(notes, /2026-12-23 Owner/, `${path} must record the Owner acceptance date`);
  assert.match(notes, /核心 1–6 PASS/, `${path} must scope the Owner acceptance`);
  assert.match(notes, /1m28s/, `${path} must record the same long task duration`);
  assert.match(notes, /断开 22s/, `${path} must record the 22s disconnect`);
  assert.match(notes, /小范围/, `${path} must qualify the Owner acceptance scope`);
  assert.match(notes, /160\/160/, `${path} must record the Linux isolated mock evidence`);
  assert.match(
    notes,
    /RC bytes[^\n]{0,80}(?:尚未|未)[^\n]{0,30}真人测试|RC 包字节[^\n]{0,80}(?:尚未|未)[^\n]{0,30}真人测试/i,
    `${path} must state that the RC bytes were not human-tested`,
  );
  assert.match(notes, /原生 ConPTY[^\n]{0,80}NOT_MEASURED/, `${path} must keep native ConPTY NOT_MEASURED`);
  assert.match(notes, /IME[^\n]{0,80}NOT_MEASURED/, `${path} must keep IME NOT_MEASURED`);
  assert.match(notes, /额外通知项[^\n]{0,120}NOT_MEASURED/, `${path} must keep extra human notify items NOT_MEASURED`);
  assert.match(notes, /首存间歇[^\n]{0,120}OPEN/, `${path} must keep the historical first-save intermittent OPEN`);
  assert.match(notes, /最终 CI 未复现/, `${path} must record the final CI non-reproduction`);
  assert.match(notes, /不宣称根因已修/, `${path} must not claim the root cause is fixed`);
  assert.match(notes, /EVIDENCE_LIMITED/, `${path} must keep the evidence limitation label`);
  assert.match(notes, /NOT_ADMITTED/, `${path} must keep the unadmitted Host boundary`);
  assert.match(notes, /npm publish[^\n]{0,160}--tag next/, `${path} must name the proposed next channel`);
  assert.match(notes, /`latest` 保留 `0\.9\.2`/, `${path} must keep latest on 0.9.2`);
  assert.match(notes, /v0\.9\.3-rc\.1/, `${path} must name the proposed Git tag`);
  assert.match(notes, /Pre-release/, `${path} must name the proposed GitHub Pre-release`);
  assert.match(notes, /npm dist-tag add dsh-ssh-tui@0\.9\.2 next/, `${path} must record the rollback anchor`);
  assert.doesNotMatch(notes, /npm publish --tag latest/, `${path} must not propose publishing the RC to latest`);
  assert.doesNotMatch(
    notes,
    /`0\.9\.3-rc\.1`[^\n]{0,80}已发布/,
    `${path} must not claim 0.9.3-rc.1 was published`,
  );

  const windows = read('docs/windows.md');
  assert.match(windows, /0\.9\.3-rc\.1/, 'docs/windows.md must name the current 0.9.3-rc.1 candidate');
  assert.match(
    windows,
    /2026-12-23[^\n]{0,80}`latest` = `next` = `0\.9\.2`/u,
    'docs/windows.md must record the 2026-12-23 readback latest = next = 0.9.2',
  );
  assert.match(
    windows,
    /2026-12-21[^\n]{0,160}`latest`[^\n]{0,40}`0\.9\.2`[^\n]{0,80}`next`[^\n]{0,40}`0\.9\.2-rc\.1`/u,
    'docs/windows.md must keep the dated 2026-12-21 latest = 0.9.2 / next = 0.9.2-rc.1 readback',
  );
  assert.match(windows, /2026-12-23 Owner/, 'docs/windows.md must record the Owner acceptance date');
  assert.match(windows, /1m28s/, 'docs/windows.md must record the long-task duration');
  assert.match(windows, /断开 22s/, 'docs/windows.md must record the 22s disconnect');
  assert.match(windows, /160\/160/, 'docs/windows.md must record the Linux isolated mock evidence');
  assert.match(
    windows,
    /RC(?: bytes| 包字节)[^\n]{0,80}(?:尚未|未)[^\n]{0,30}真人测试|RC bytes[^\n]{0,80}NOT_MEASURED/i,
    'docs/windows.md must not claim the RC bytes were human-tested',
  );
  assert.match(windows, /首存间歇[^\n]{0,120}OPEN/, 'docs/windows.md must keep first-save intermittent OPEN');
  assert.match(windows, /不宣称根因已修/, 'docs/windows.md must not claim the root cause is fixed');
  assert.match(windows, /`latest` 保留 `0\.9\.2`/, 'docs/windows.md must keep latest on 0.9.2');
  assert.match(windows, /`next`[^\n]{0,60}0\.9\.3-rc\.1/, 'docs/windows.md must name the proposed next channel');
  assert.doesNotMatch(windows, /`0\.9\.3`[^\n]{0,80}已发布/, 'docs/windows.md must not claim the unpublished 0.9.3 stable candidate was published');
  assert.match(windows, /0\.9\.3-rc\.2[^\n]{0,200}(?:已发布|published)/i, 'docs/windows.md must record 0.9.3-rc.2 as published historical prerelease');
  assert.match(windows, /`next`[^\n]{0,80}`0\.9\.3-rc\.2`/, 'docs/windows.md must record next = 0.9.3-rc.2');
});

test('REVIEW-NOTE-01 aligns 0.9.3-rc.1 scoped Owner PASS, RC-bytes boundaries, stop/evidence and tarball checklist', () => {
  const notes = read('docs/release-notes-0.9.3-rc.1.md');
  const windows = read('docs/windows.md');

  // The late "Windows 验收边界" section must carry the 2026-12-23 scoped
  // Owner PASS for the frozen dev 0.9.3 artifact while keeping RC bytes,
  // native ConPTY, IME and human extra notify items explicitly NOT_MEASURED.
  const boundaryStart = notes.indexOf('## Windows 验收边界与 OPEN 问题');
  assert.ok(
    boundaryStart >= 0,
    'docs/release-notes-0.9.3-rc.1.md must keep the Windows boundary section',
  );
  const boundary = notes.slice(boundaryStart);
  assert.match(
    boundary,
    /冻结 dev\s*`0\.9\.3`\s*artifact[\s\S]{0,140}(?:核心 1[–-]6)[\s\S]{0,100}(?:scoped\s+)?Owner\s+PASS/u,
    'the Windows boundary must record the 2026-12-23 scoped Owner PASS on the frozen dev 0.9.3 artifact',
  );
  assert.match(
    boundary,
    /2026-12-23 10:31 CST/u,
    'the Windows boundary must record the 10:31 CST scoped Owner PASS timestamp',
  );
  assert.match(
    boundary,
    /Windows Terminal[\s\S]{0,80}SSH/u,
    'the Windows boundary must keep the Windows Terminal over SSH path',
  );
  assert.match(boundary, /22s/, 'the Windows boundary must record the 22s disconnect');
  assert.match(boundary, /1m28s/, 'the Windows boundary must record the same long-task duration');
  assert.match(boundary, /小范围/, 'the Windows boundary must qualify the acceptance scope');
  assert.match(
    boundary,
    /RC(?:\s*自身字节|\s*bytes|\s*包字节)[\s\S]{0,120}(?:尚未|未)[\s\S]{0,30}真人测试/u,
    'the Windows boundary must state that the RC bytes were not human-tested',
  );
  assert.match(
    boundary,
    /原生 ConPTY[\s\S]{0,120}NOT_MEASURED/u,
    'the Windows boundary must keep native ConPTY NOT_MEASURED',
  );
  assert.match(
    boundary,
    /IME[\s\S]{0,120}NOT_MEASURED/u,
    'the Windows boundary must keep IME NOT_MEASURED',
  );
  assert.match(
    boundary,
    /额外通知项[\s\S]{0,160}NOT_MEASURED/u,
    'the Windows boundary must keep human extra notify items NOT_MEASURED',
  );
  assert.match(
    boundary,
    /历史[\s\S]{0,160}2026-12-22[\s\S]{0,160}NOT_MEASURED|2026-12-22[\s\S]{0,160}历史[\s\S]{0,160}NOT_MEASURED/u,
    'the Windows boundary must retain the dated historical NOT_MEASURED wording',
  );
  assert.doesNotMatch(
    boundary,
    /该路径\s*\n?\s*的真机长任务验收仍为\s*\*{0,2}NOT_MEASURED\*{0,2}/u,
    'the Windows boundary must not still call the whole Windows Terminal over SSH long task NOT_MEASURED',
  );
  assert.doesNotMatch(
    notes,
    /Windows Terminal 经 SSH 到远端 Linux Host[\s\S]{0,260}真机长任务验收仍为\s*\*{0,2}NOT_MEASURED/u,
    'release notes must not describe the whole Windows Terminal over SSH long task as NOT_MEASURED',
  );

  // The final stop is the RC1 release owner review, and current evidence
  // points at the RC1 preparation final report; any F4-F5 report reference
  // that remains must be explicitly historical/dated.
  assert.match(
    notes,
    /最终停在 \*\*`STOP_READY_FOR_RC1_RELEASE_OWNER_REVIEW`\*\*/u,
    'release notes must end at STOP_READY_FOR_RC1_RELEASE_OWNER_REVIEW',
  );
  assert.doesNotMatch(
    notes,
    /最终停在[^\n]{0,80}READY_FOR_093_OWNER_FREEZE_REVIEW/u,
    'release notes must not keep the old freeze-review stop as the current stop',
  );
  assert.doesNotMatch(
    notes,
    /记录在\s*\n?\s*`?\.dispatch\/RELAY-093-F4-F5-REPORT\.md`?\s*与 PR #138；本文件不预写/u,
    'release notes must not present the historical F4-F5 report as current evidence',
  );
  assert.match(
    notes,
    /记录在[\s\S]{0,180}\.dispatch\/RELAY-093-RC1-PREP-01-REPORT\.md/u,
    'release notes must point current evidence to the RC1 preparation final report',
  );
  const f4Lines = notes.split('\n').filter((line) => line.includes('RELAY-093-F4-F5-REPORT.md'));
  assert.ok(f4Lines.length > 0, 'release notes must retain the historical F4-F5 report reference');
  for (const line of f4Lines) {
    assert.match(
      line,
      /历史|2026-12-22/u,
      'every F4-F5 report reference in release notes must be marked historical or dated',
    );
  }

  // docs/windows.md RC bytes checklist must install the actual local
  // 0.9.3-rc.1 tarball, verify 0.9.3-rc.1, and never ask for the unpublished
  // dev identity 0.9.3 or an unpublished npm tag/version.
  const checklistStart = windows.indexOf('### 真人 Windows Terminal SSH 长任务验收清单');
  assert.ok(
    checklistStart >= 0,
    'docs/windows.md must keep the Windows Terminal SSH long-task checklist',
  );
  const checklist = windows.slice(checklistStart);
  assert.match(
    checklist,
    /dsh-ssh-tui-0\.9\.3-rc\.1\.tgz/u,
    'the RC bytes checklist must name the actual local dsh-ssh-tui-0.9.3-rc.1.tgz tarball',
  );
  assert.match(
    checklist,
    /实际本地 tarball|本地 tarball/u,
    'the RC bytes checklist must require the actual local tarball',
  );
  assert.match(
    checklist,
    /dsh plugin --profile tui add[^\n]{0,160}dsh-ssh-tui-0\.9\.3-rc\.1\.tgz/u,
    'the RC bytes checklist must give the local tarball install command',
  );
  assert.match(
    checklist,
    /应输出\s*`?0\.9\.3-rc\.1`?/u,
    'the RC bytes checklist must verify the installed version is 0.9.3-rc.1',
  );
  assert.doesNotMatch(
    checklist,
    /版本为\s*`?0\.9\.3`?(?!-rc\.1)/u,
    'the RC bytes checklist must no longer ask for the unpublished dev identity 0.9.3',
  );
  assert.doesNotMatch(
    checklist,
    /dsh plugin[^\n]{0,80}add\s+dsh-ssh-tui@0\.9\.3(?:-rc\.1)?(?![\w.-])/u,
    'the RC bytes checklist must not install through an unpublished npm tag or version',
  );

  // Owner record must say the Owner did not report calling /disconnect; the
  // observed behavior was closing the SSH window with continue policy keeping
  // the task running on the Host. Misleading "after /disconnect then continue"
  // wording must be gone from both public documents.
  for (const [name, text] of [
    ['docs/release-notes-0.9.3-rc.1.md', notes],
    ['docs/windows.md', windows],
  ]) {
    assert.match(
      text,
      /Owner\s*\*{0,2}未报告调用\s*`?\/disconnect`?/u,
      `${name} must record that the Owner did not report calling /disconnect`,
    );
    assert.match(
      text,
      /关闭 SSH 窗口[\s\S]{0,120}continue policy[\s\S]{0,120}(?:Host|后台)/u,
      `${name} must record that closing the SSH window with continue policy kept the task running on the Host`,
    );
    assert.doesNotMatch(
      text,
      /`\/disconnect`\s*后继续/u,
      `${name} must not keep the misleading Owner "/disconnect then continue" wording`,
    );
  }
});

test('0.9.2-rc.1 prerelease notes stay pending and record scope, compatibility, gates and rollback', () => {
  const path = 'docs/release-notes-0.9.2-rc.1.md';
  assert.ok(existsSync(new URL(`../${path}`, import.meta.url)), `${path} must exist`);
  const notes = read(path);

  assert.match(notes, /RELEASE CANDIDATE — NOT_RELEASE \/ NOT_FROZEN/, `${path} must stay a preparation document`);
  assert.match(notes, /现行 Stable = `0\.9\.1`/, `${path} must name the current published stable`);
  assert.match(notes, /当前未发布 RC = `0\.9\.2-rc\.1`/, `${path} must name the current unreleased RC`);
  for (const token of ['0.9.0', '0.9.1-rc.1', '0.9.1-rc.2', '0.9.1-rc.3']) {
    assert.ok(notes.includes(token), `${path} must record historical release ${token}`);
  }
  assert.ok(notes.includes(HISTORICAL_8_UNION), `${path} must carry the exact eight-Host union`);
  assert.match(notes, /Windows Server 不在 `0\.9\.2-rc\.1` 支持范围/, `${path} must carry the Windows Server exclusion`);
  assert.match(notes, /npm publish --tag next/, `${path} must name the proposed next channel`);
  assert.match(notes, /`latest` 保持 `0\.9\.1`/, `${path} must keep latest on 0.9.1`);
  assert.match(
    notes,
    /npm dist-tag add dsh-ssh-tui@0\.9\.1 next/,
    `${path} must record the next rollback anchor`,
  );
  for (const token of [
    'EVIDENCE_LIMITED',
    'NOT_MEASURED',
    'NOT_ADMITTED',
    'HOLD',
    '17/17',
    'Linux 8',
    'Windows 8',
    'rc5-characterization',
    '2290bbaaecd68759a15d2035546df29b22b1913746692787f84a5769fe305884',
  ]) {
    assert.ok(notes.includes(token), `${path} must document ${token}`);
  }
  assert.match(notes, /不是正式冻结或发布/, `${path} must qualify the local evidence archive`);
  assert.doesNotMatch(
    notes,
    /0\.9\.2-rc\.1\s*(?:已发布|published)/i,
    `${path} must not claim 0.9.2-rc.1 was published`,
  );
  assert.doesNotMatch(
    notes,
    /npm publish --tag latest/,
    `${path} must not propose publishing the RC to latest`,
  );
});

test('candidate evidence report keeps the required historical sections audit-visible', () => {
  const path = 'docs/rc1-candidate-evidence.md';
  assert.ok(existsSync(new URL(`../${path}`, import.meta.url)), `${path} must exist`);
  const evidence = read(path);
  for (const heading of [
    '## Source',
    '## Local validation',
    '## CI',
    '## Packs',
    '## Upgrade and rollback',
    '## Limitations',
  ]) {
    assert.ok(evidence.includes(heading), `${path} must keep the ${heading} section`);
  }
  assert.match(evidence, /EVIDENCE_LIMITED/, 'evidence must keep upstream provenance limitations');
  assert.match(evidence, /NOT_MEASURED/, 'evidence must keep not-measured items explicit');
});

test('rc.2 notes document R1/R2/R3 closure, open risks, scope and channels without claiming publication', () => {
  const path = 'docs/release-notes-0.9.1-rc.2.md';
  assert.ok(existsSync(new URL(`../${path}`, import.meta.url)), `${path} must exist`);
  const notes = read(path);

  assert.match(notes, /RELEASE CANDIDATE — NOT_RELEASE/, `${path} must stay a preparation document`);
  assert.match(notes, /冻结于 2026-12-10/, `${path} must record the freeze date`);
  assert.match(
    notes,
    /冻结时\s*\n?>?\s*\**尚未发布/,
    `${path} must qualify the unpublished status with the freeze, not an unqualified claim`,
  );
  for (const token of [
    '0.9.1-rc.2',
    '0.9.1-rc.1',
    'Esc',
    'stopOwnedChild',
    '生命周期',
    '严格',
    'EPERM',
    '脱敏',
    'ROOT_CAUSE_OPEN',
    'Admission',
    'Windows Server',
    'EVIDENCE_LIMITED',
    'NOT_MEASURED',
  ]) {
    assert.ok(notes.includes(token), `${path} must document ${token}`);
  }
  for (const host of HISTORICAL_HOSTS) {
    assert.ok(notes.includes(host), `${path} must keep the exact ${host} Host pin`);
  }
  assert.match(
    notes,
    /仅[^\n]{0,40}(?:测试|探针)/,
    `${path} must state that the R1/R2/R3 closure is test/probe-only`,
  );
  assert.match(
    notes,
    /(?:不新增用户功能|不修改 `src\/\*\*`)/,
    `${path} must state that no user feature or product runtime change is claimed`,
  );
  assert.match(notes, /`next`/, `${path} must document the next channel`);
  assert.match(notes, /`latest`[^\n]{0,40}`0\.9\.0`/, `${path} must keep latest = 0.9.0`);
  assert.doesNotMatch(
    notes,
    /0\.9\.1-rc\.2[^\n]{0,40}(?:已发布|published)/i,
    `${path} must not write the rc.2 candidate as published`,
  );
});

// DEV091-RC2-RELEASE-RECORD-CLOSEOUT-R1 (2026-12-12).
//
// The technical facts moved twice after the 2026-12-10 freeze, and the record has to
// say which state belongs to which date. The frozen text and the 2026-12-11 update are
// history: they keep their open markers and their original RED links, verbatim. Only
// the appended 2026-12-12 section may claim a current status, and it has to name the
// commits and the exact CI that support it.
const CLOSEOUT_HEADING = '## 最终收口（2026-12-12）';
const CLOSEOUT = {
  head: '85f2dc91fec4754963876e4ba306df3d695efe33',
  run: '48820472348',
  spoolConvoy: 'bfc20ca',
  spoolCriticalSection: '8e5ef6b',
  marker: 'd0dc75d',
  others: ['f52b914', 'df78d7a', '4ea5fae', 'bad7f78', '85f2dc9'],
  status: 'RC_SPOOL_ADMISSION = ROOT_CAUSE_IDENTIFIED / FIX_INTEGRATED / CI_VERIFIED',
};

/** The text from one `## ` heading up to the next one. */
function sectionOf(text, heading) {
  const start = text.indexOf(heading);
  if (start === -1) return undefined;
  const next = text.indexOf('\n## ', start + heading.length);
  return next === -1 ? text.slice(start) : text.slice(start, next);
}

test('rc.2 notes append a 2026-12-12 closeout without rewriting the frozen history', () => {
  const path = 'docs/release-notes-0.9.1-rc.2.md';
  const notes = read(path);
  const closeout = sectionOf(notes, CLOSEOUT_HEADING);
  assert.notEqual(closeout, undefined, `${path} must append the 2026-12-12 closeout section`);

  // ---- history keeps its own state, with its own time point ----
  const history = notes.slice(0, notes.indexOf(CLOSEOUT_HEADING));
  assert.match(history, /冻结于 2026-12-10/, `${path} must keep the 2026-12-10 freeze date`);
  assert.match(history, /## 后冻结更新（2026-12-11）/, `${path} must keep the 2026-12-11 update`);
  // The open markers are history now, not the current status. They must survive, and
  // they must not be back-dated into a closure that happened later.
  assert.match(history, /ROOT_CAUSE_OPEN/, `${path} must keep the historical ROOT_CAUSE_OPEN`);
  assert.match(history, /INCONCLUSIVE/, `${path} must keep the historical admission classification`);
  assert.doesNotMatch(history, /CI_VERIFIED/, `${path} must not put the later verification in history`);
  // The closeout has to say that those markers belong to that earlier time point.
  assert.match(closeout, /当时时间点/, `${path} must date the historical markers`);
  assert.match(closeout, /不得读作当前结论/, `${path} must forbid reading history as current`);

  // ---- A1: two distinct spool roots, each with its own commit ----
  assert.ok(closeout.includes(CLOSEOUT.status), `${path} must record the current spool status`);
  assert.ok(closeout.includes(CLOSEOUT.spoolConvoy), `${path} must record the convoy fix commit`);
  assert.ok(closeout.includes(CLOSEOUT.spoolCriticalSection),
    `${path} must record the critical-section fix commit`);
  assert.match(closeout, /transition-lock convoy/, `${path} must name the first mechanism`);
  assert.match(closeout, /临界区/, `${path} must name the second mechanism`);
  assert.match(closeout, /不得合并为一个问题/, `${path} must forbid merging the two mechanisms`);
  assert.match(closeout, /staging/, `${path} must record where the payload is written now`);
  assert.match(closeout, /不\**[^\n]{0,20}宣称[^\n]{0,30}所有极端 I\/O 环境/,
    `${path} must keep the slow-filesystem limitation instead of claiming every environment`);

  // ---- A2: reader-side consistency, writer unchanged, scope not widened ----
  assert.ok(closeout.includes(CLOSEOUT.marker), `${path} must record the marker fix commit`);
  assert.match(closeout, /读取器一致性缺陷/, `${path} must classify the marker RED as reader-side`);
  assert.match(closeout, /不是 marker writer 已经实现了原子替换/,
    `${path} must not claim the writer became an atomic replace`);
  assert.match(closeout, /8\/8/, `${path} must keep the 8/8 splice reproduction`);
  assert.match(closeout, /EPERM/, `${path} must keep the rename EPERM evidence`);
  assert.match(closeout, /仍不属于[^\n]{0,40}范围/,
    `${path} must keep Windows Server out of scope in the closeout`);
  assert.ok(
    notes.includes('Windows Server 不在 `0.9.1-rc.2` 支持范围'),
    `${path} must keep the exact Chinese OS banner`,
  );
  assert.match(
    notes,
    /Windows Server 系列（含 Server 2025）不在本候选支持范围/,
    `${path} must keep the exact Chinese OS disclosure`,
  );
  assert.match(
    notes,
    /outside the supported scope of\s*\n?>?\s*`0\.9\.1-rc\.2`/,
    `${path} must keep the exact English OS disclosure`,
  );

  // ---- A3: every other post-freeze fix is registered ----
  for (const sha of CLOSEOUT.others) {
    assert.ok(closeout.includes(sha), `${path} must register the post-freeze fix ${sha}`);
  }

  // ---- A4: B2 stays closed, and the historical caveat stays honest ----
  assert.match(closeout, /CLOSED \/ HIGH_CONFIDENCE/, `${path} must keep B2 closed/high-confidence`);
  assert.match(closeout, /没有直接捕获/, `${path} must keep the uncaptured stdout caveat`);
  assert.match(closeout, /不是一回事/, `${path} must not equate the controlled repro with the incident`);
  assert.match(closeout, /mitigation verified/, `${path} must record the EPERM mitigation`);
  assert.match(closeout, /holder = UNKNOWN/, `${path} must keep the unknown holder`);

  // ---- A5: the exact final CI, and no publication claim ----
  assert.ok(closeout.includes(CLOSEOUT.run), `${path} must record the final CI run id`);
  assert.ok(closeout.includes(CLOSEOUT.head), `${path} must record the exact final CI head`);
  assert.match(closeout, /16\/16/, `${path} must record the 16/16 result`);
  assert.match(closeout, /Draft/, `${path} must record that PR #126 is still Draft`);
  assert.match(closeout, /仍未发布/, `${path} must keep the candidate unpublished`);
  assert.match(closeout, /`latest`[^\n]{0,30}`0\.9\.0`/, `${path} must keep latest = 0.9.0`);
  assert.match(closeout, /`next`[^\n]{0,40}`0\.9\.1-rc\.1`/, `${path} must keep next = 0.9.1-rc.1`);
  assert.doesNotMatch(closeout, /本候选[^\n]{0,20}已发布/,
    `${path} must not claim the candidate was published`);
});

test('0.9.3-rc.2 historical notes stay as preparation records; docs record rc.2 as published and 0.9.3 as the unpublished candidate', () => {
  const notes = read('docs/release-notes-0.9.3-rc.2.md');
  assert.match(notes, /^# 0\.9\.3-rc\.2 — 未发布 RC 定向复核修复候选/u, 'rc.2 notes title');
  assert.match(notes, /NOT_RELEASE \/ NOT_PUBLISHED \/ NOT_MERGED \/ NOT_PRODUCTION/, 'rc.2 notes status boundary');
  assert.match(notes, /246c211c678fdaf39ff67af538ac111070f12079/, 'rc.2 notes exact baseline');
  assert.match(notes, /`0\.9\.3-rc\.2` 尚未发布|\*\*未发布\*\*/, 'rc.2 notes mark unpublished');
  assert.match(notes, /`latest` = `0\.9\.2`/, 'rc.2 notes distinguish published latest');
  assert.match(notes, /`next` = `0\.9\.3-rc\.1`/, 'rc.2 notes distinguish published next');
  assert.match(notes, /0\.9\.3-rc\.1[^\n]{0,40}已发布历史预发布/, 'rc.2 notes mark rc.1 published historical');
  assert.match(notes, /dev\.rc5\.1/, 'rc.2 notes distinguish historical dev.rc5.1 evidence');
  assert.match(notes, /job\/registered/, 'rc.2 notes record durable job association fix');
  assert.match(notes, /pathToFileURL|可信 CLI/, 'rc.2 notes record host version trust boundary');
  assert.match(notes, /NOT_VERIFIED \/ NOT_MEASURED/, 'rc.2 notes keep untested boundary');
  assert.match(notes, /回退锚点/, 'rc.2 notes record rollback anchor');
  assert.doesNotMatch(notes, /npm publish[^\n]{0,80}--tag latest/, 'rc.2 notes never propose publishing to latest');

  const zh = read('README.md');
  const en = read('README.en.md');
  const windows = read('docs/windows.md');
  for (const [name, text] of [['README.md', zh], ['README.en.md', en], ['docs/windows.md', windows]]) {
    assert.ok(text.includes('0.9.3-rc.2'), `${name} must name the published rc.2 historical prerelease`);
    assert.match(text, /0\.9\.3-rc\.2[^\n]{0,200}(?:已发布|published)/i,
      `${name} must mark rc.2 as published historical prerelease`);
    assert.match(text, /0\.9\.3(?!-)[^\n]{0,200}(?:尚未发布|未发布|not published|unpublished)/i,
      `${name} must mark the 0.9.3 stable candidate unpublished`);
    assert.ok(text.includes('0.9.3-rc.1'), `${name} must keep rc.1 as published historical candidate`);
    assert.ok(text.includes('0.9.3-dev.rc5.1'), `${name} must distinguish historical dev.rc5.1 evidence`);
  }
  assert.match(read('docs/release.md'), /0\.9\.3-rc\.2 定向复核修复候选冻结/, 'docs/release.md rc.2 entry');
  assert.match(read('docs/release.md'), /0\.9\.3 正式候选冻结（2026-12-26/, 'docs/release.md 0.9.3 candidate entry');
  assert.match(read('docs/session-recovery.md'), /0\.9\.3 正式候选（2026-12-26/, 'session-recovery 0.9.3 candidate note');
  assert.match(read('docs/session-recovery.md'), /0\.9\.3-rc\.2[^\n]{0,200}(?:已发布|published)/i, 'session-recovery rc.2 published note');
});

test('0.9.3 stable candidate release notes record unpublished identity, exact rc.2 base, rc.2 publication and true boundaries', () => {
  const path = 'docs/release-notes-0.9.3.md';
  assert.ok(existsSync(new URL(`../${path}`, import.meta.url)), `${path} must exist`);
  const notes = read(path);

  assert.match(notes, /^# 0\.9\.3 — 未发布正式候选/u, `${path} must title the 0.9.3 stable candidate`);
  assert.match(notes, /NOT_PUBLISHED \/ NOT_MERGED \/ NOT_PRODUCTION/, `${path} must carry the unpublished boundary`);
  assert.match(notes, /4eccccfa73356b821ee59cd7f9e2a3e5342e6eb9/, `${path} must record the exact rc.2 base commit`);
  assert.match(notes, /3fbfee7017a4152d06e885c49c40826c81ed3644/, `${path} must record the exact rc.2 base tree`);
  assert.match(notes, /`0\.9\.3` 尚未发布/u, `${path} must mark 0.9.3 unpublished`);
  assert.match(notes, /`latest` = `0\.9\.2`/u, `${path} must record latest = 0.9.2`);
  assert.match(notes, /`next` = `0\.9\.3-rc\.2`/u, `${path} must record next = 0.9.3-rc.2`);
  assert.match(notes, /496010593/u, `${path} must record the rc.2 GitHub release id`);
  assert.match(notes, /934067801/u, `${path} must record the rc.2 GitHub asset id`);
  assert.match(notes, /041a3d08b6be5199d16ae8953a289a83e53a2197/u, `${path} must record the rc.2 npm shasum`);
  assert.match(notes, /319 files/u, `${path} must record the rc.2 file count`);
  assert.match(notes, /1,875,884/u, `${path} must record the rc.2 byte count`);
  assert.match(notes, /0\.9\.3-rc\.1[^\n]{0,80}已发布/u, `${path} must mark rc.1 as published historical prerelease`);
  assert.match(notes, /MITNC-1\.0/u, `${path} must record the MITNC-1.0 license`);
  assert.ok(notes.includes(HISTORICAL_MITNC_10_SHA256), `${path} must record the historical MITNC-1.0 LICENSE SHA-256`);
  assert.ok(notes.includes(HISTORICAL_10_UNION), `${path} must carry the historical ten-Host union`);
  assert.match(notes, /`4\.1\.0 \|\| 4\.2\.0 \|\| 4\.2\.1`/u, `${path} must carry the Cordis peer window`);
  assert.match(notes, /0\.4\.0-alpha\.1/u, `${path} must record the alpha non-admission boundary`);
  assert.match(notes, /job\/registered/u, `${path} must record durable job registration evidence`);
  assert.match(notes, /replay/u, `${path} must record replay`);
  assert.match(notes, /generic/u, `${path} must record the conservative generic result`);
  assert.match(notes, /Windows[^\n]{0,80}ConPTY[^\n]{0,80}(?:自动|automated|CI)/i, `${path} must scope Windows ConPTY to automated coverage`);
  assert.match(notes, /自动 ConPTY|automated ConPTY/i, `${path} must name automated ConPTY coverage`);
  assert.match(notes, /首存[^\n]{0,120}OPEN/u, `${path} must keep the historical first-save OPEN`);
  assert.match(notes, /Escape[^\n]{0,120}OPEN/u, `${path} must keep the historical Escape OPEN`);
  assert.match(notes, /根因[^\n]{0,80}未(?:关闭|修)/u, `${path} must not claim root cause closed`);
  assert.match(notes, /dev RC\.1[^\n]{0,160}(?:不是|not)[^\n]{0,80}(?:exact )?RC\.2/iu, `${path} must scope human testing to the dev RC.1 entry, not exact RC.2`);
  assert.match(notes, /真实用户通知[^\n]{0,120}NOT_MEASURED|notification[^\n]{0,120}NOT_MEASURED/iu, `${path} must keep real user notification NOT_MEASURED`);
  assert.match(notes, /OAuth[^\n]{0,220}(?:本地 mock|local mock)[^\n]{0,160}(?:不是|not)[^\n]{0,80}(?:实际订阅|real subscription)/iu, `${path} must bound the OAuth rc.2 local mock result`);
  assert.match(notes, /NOT_VERIFIED \/ NOT_MEASURED/u, `${path} must carry the untested boundary`);
  assert.doesNotMatch(notes, /npm publish[^\n]{0,80}--tag latest/, `${path} must not propose publishing to latest`);
  assert.doesNotMatch(notes, /releases\/tag\/v0\.9\.3(?![\w.-])/u, `${path} must not claim an unauthorized v0.9.3 release`);
  assert.doesNotMatch(notes, /dsh-ssh-tui@0\.9\.3(?![\w.-])/u, `${path} must not claim an unauthorized 0.9.3 package release`);
});
