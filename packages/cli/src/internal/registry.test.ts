import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, sep } from 'node:path';
import { gzipSync } from 'node:zlib';
import { canonicalTextOf } from '@cf-loom/contract/internal';
import { describe, expect } from 'vitest';
import {
  jsonAnswer,
  type Registry,
  type RegistryOptions,
  tarballPathOf,
} from '../../test/fake-registry.ts';
import { defaultLoginTo, loginTo, type PlaceOptions, token } from '../../test/npm-environment.ts';
import { type Lab, test } from '../../test/npm-lab.ts';
import { aPublishedSnapshot, orders, ordersPackage } from '../../test/published-snapshot.ts';
import { aVersion, type ServedVersion } from '../../test/served-version.ts';
import { aStubNpm, developersNpm } from '../../test/stub-npm.ts';
import { aTarball, block, integrityOf, type Overwrite, octal, tarOf } from '../../test/tarball.ts';
import { baselineOf, type NpmPlace, type ReadBaseline } from './index.ts';

const mebibyte = 1024 * 1024;

function base256At(offset: number): Overwrite {
  return { at: offset, bytes: Buffer.from([0x81]) };
}

function textAt(offset: number, text: string): Overwrite {
  return { at: offset, bytes: Buffer.from(text) };
}

const hiddenEntry = tarOf([{ path: 'package/snapshot.json', content: 'real' }]).subarray(
  0,
  2 * block,
);

function recordLength(restLength: number): number {
  const withOneDigitMore = restLength + String(restLength).length;
  return String(withOneDigitMore).length === String(restLength).length
    ? withOneDigitMore
    : withOneDigitMore + 1;
}

function paxRecord(key: string, value: string, leadingZeros = ''): string {
  const rest = ` ${key}=${value}\n`;
  return `${leadingZeros}${recordLength(leadingZeros.length + rest.length)}${rest}`;
}

function paxRecordOfBytes(key: string, value: Buffer): Buffer {
  const rest = Buffer.concat([Buffer.from(` ${key}=`), value, Buffer.from('\n')]);
  return Buffer.concat([Buffer.from(String(recordLength(rest.length))), rest]);
}

const entryNotWritten = 'has a tar entry npm does not write';
const paxNotWritten = 'has a pax header npm does not write';
const pathNotWritten = 'has a path npm does not write';
const pathNotPlainAscii = 'has a path that is not printable ASCII, or that holds a ":" or a "\\"';
const paxBeyondAscii = 'has a pax header with a byte beyond ASCII';
const folderNamedSnapshot = 'has a folder named snapshot.json';
const credentialsInUrl =
  'npm redacts a registry URL that holds credentials: put them in a //host/:_authToken or //host/:_auth line instead of in the registry URL';

/** npm strips a path's first folder, so it can be as long as a test needs and still name snapshot.json. */
const longFirstFolder = 'p'.repeat(1_048_548);
const paxOfOneMebibyte = paxRecord('path', `${longFirstFolder}/snapshot.json`);
const paxOfOneMebibytePlusOne = paxRecord('path', `${longFirstFolder}p/snapshot.json`);

/** The first byte of the "é" is the last of the archive's first 16 KiB, behind this many bytes of filler. */
const bytesBeforeSplitPax = 13_824;
const splitPaxPath = paxRecordOfBytes('path', Buffer.from(`package/${'a'.repeat(494)}é.txt`));

/** A place npm runs in, and the environment variables it adds, for a login on one registry. */
type Arranged = {
  readonly options: PlaceOptions;
  readonly env: readonly (readonly [string, string])[];
};

/** A setting of npm's and its value. */
type Setting = readonly [string, string];

function npmrcOf(settings: readonly Setting[]): string {
  return settings.map(([name, value]) => `${name}=${value}\n`).join('');
}

type SettingSource = (login: string, settings: readonly Setting[]) => Arranged;

/** Each `.npmrc` npm reads, as the arrangement of a place that has the settings given in it. */
const npmrcSources: readonly (readonly [string, SettingSource])[] = [
  [
    'project .npmrc',
    (login, settings) => ({
      options: { projectConfig: npmrcOf(settings), userConfig: login },
      env: [],
    }),
  ],
  [
    'user config',
    (login, settings) => ({ options: { userConfig: login + npmrcOf(settings) }, env: [] }),
  ],
  [
    'global config',
    (login, settings) => ({
      options: { userConfig: login, globalConfig: npmrcOf(settings) },
      env: [],
    }),
  ],
];

const environmentSource: readonly [string, SettingSource] = [
  'environment',
  (login, settings) => ({
    options: { userConfig: login },
    env: settings.map(([name, value]) => [`npm_config_${name.replaceAll('-', '_')}`, value]),
  }),
];

const settingSources = [...npmrcSources, environmentSource];

/** Each source of `workspaces=true` npm reads, and the settings it holds there. */
const workspacesSettings: readonly (readonly [string, SettingSource, readonly Setting[]])[] = [
  ...settingSources.map(([name, source]) => [name, source, [['workspaces', 'true']]] as const),
  [
    'project .npmrc with include-workspace-root',
    npmrcSources[0]![1],
    [
      ['workspaces', 'true'],
      ['include-workspace-root', 'true'],
    ],
  ],
];

function aPlaceArranged(lab: Lab, { options, env }: Arranged): NpmPlace {
  const place = lab.aPlace(options);
  return { ...place, env: { ...place.env, ...Object.fromEntries(env) } };
}

/** The `allow-` settings of the npm on PATH whose default is `all` or `none`, from the settings it lists. */
function allowSettings(): readonly string[] {
  const listed = execFileSync('npm', ['config', 'ls', '--long', '--json'], { encoding: 'utf8' });
  const defaults = Object.entries(JSON.parse(listed));
  return defaults
    .filter(([name, value]) => name.startsWith('allow-') && (value === 'all' || value === 'none'))
    .map(([name]) => name);
}

/** npm's settings that say what may be installed, at values that let in no version just published. */
const allowNames = allowSettings();
const allowNothing = allowNames.map((name) => [name, 'none'] as const);
const allowRoot = allowNames.map((name) => [name, 'root'] as const);
const before = [['before', '2020-01-01']] as const;
const installLimits: readonly (readonly [string, readonly Setting[]])[] = [
  ['every allow- setting at none', allowNothing],
  ['every allow- setting at root', allowRoot],
  ['min-release-age=7', [['min-release-age', '7']]],
];
const limitsBySource = [
  ...installLimits.flatMap(([limit, settings]) =>
    settingSources.map(([name, source]) => [limit, name, source, settings] as const),
  ),
  ['before=2020-01-01', environmentSource[0], environmentSource[1], before] as const,
];

/** What npm writes when it refuses to start with `--min-release-age` in this place, as npm 11.13.0 does beside a `before`. */
function refusalToStart({ directory, env }: NpmPlace): string | undefined {
  const args = ['config', 'get', 'before', '--min-release-age=-36500'];
  const ran = spawnSync('npm', args, { cwd: directory, env, encoding: 'utf8' });
  return ran.status === 0 ? undefined : ran.stderr.trim().replace(/\s+/g, ' ');
}

/** A member of an npm workspaces root, whose `.npmrc` is `rootConfig`, and the `.npmrc` of its own, if any. */
function aWorkspaceMember(
  lab: Lab,
  { rootConfig, memberConfig }: { readonly rootConfig: string; readonly memberConfig?: string },
) {
  const root = lab.aPlace({ projectConfig: rootConfig });
  writeFileSync(
    join(root.directory, 'package.json'),
    '{"name":"root","version":"0.0.0","private":true,"workspaces":["workspaces/*"]}',
  );
  const directory = join(root.directory, 'workspaces', 'a');
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, 'package.json'), '{"name":"a","version":"0.0.0"}');
  if (memberConfig !== undefined) {
    writeFileSync(join(directory, '.npmrc'), memberConfig);
  }
  return { ...root, directory };
}

async function readOrders(lab: Lab, served: RegistryOptions) {
  const registry = await lab.aRegistry(served);
  const npm = lab.aPlace({ userConfig: loginTo(registry) });
  const read = await baselineOf(npm, {
    packageName: ordersPackage,
    declared: orders,
    against: undefined,
  });
  return { read, registry };
}

/** What `npm view @org/contract-orders-service@1.0.0` prints for a version cf-loom published, as JSON. */
const viewedMetadata = `{"version":"1.0.0","cfLoom":{"kind":"service"},"dist":{"tarball":"http://x/y.tgz","integrity":"sha512-${'A'.repeat(86)}=="}}`;

function ordersWith(...versions: readonly ServedVersion[]): RegistryOptions {
  return { packages: { [ordersPackage]: { versions } } };
}

function baselineIn(read: ReadBaseline) {
  if (read.kind !== 'read' || read.baseline.kind !== 'baseline') {
    throw new Error(`not a baseline: ${JSON.stringify(read)}`);
  }
  return read.baseline;
}

function listingIn(read: ReadBaseline) {
  if (read.kind !== 'read') {
    throw new Error(`not a listing: ${JSON.stringify(read)}`);
  }
  return read.listing;
}

function failureIn(read: ReadBaseline): string {
  if (read.kind !== 'failed') {
    throw new Error(`not a failure: ${JSON.stringify(read)}`);
  }
  return read.message;
}

function setEnvironment(name: string, value: string | undefined): void {
  if (value === undefined) {
    delete process.env[name];
  } else {
    process.env[name] = value;
  }
}

function aRecordingNpm(lab: Lab) {
  const log = join(lab.aFolder(), 'calls.log');
  const path = aStubNpm(lab, `printf '%s\\n' "$*" >> '${log}'\n${developersNpm}`);
  const calls = () =>
    readFileSync(log, 'utf8')
      .split('\n')
      .filter((line) => line !== '');
  return { path, calls };
}

function aPackLockingNpm(lab: Lab, folder: string): string {
  const body = `${developersNpm}\nstatus=$?\ncase "$1" in pack) chmod 555 '${folder}';; esac\nexit $status`;
  return aStubNpm(lab, body);
}

/** The tarball a real packer writes for a folder, with the files given by their paths. */
function aFolderPackedBy(
  lab: Lab,
  packer: 'npm' | 'pnpm',
  files: Readonly<Record<string, string>>,
) {
  const { directory, env } = lab.aPlace({});
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(directory, path)), { recursive: true });
    writeFileSync(join(directory, path), content);
  }
  const destination = lab.aFolder();
  execFileSync(packer, ['pack', '--pack-destination', destination], {
    cwd: directory,
    env,
    stdio: 'pipe',
  });
  const [tarball] = readdirSync(destination);
  return readFileSync(join(destination, tarball ?? ''));
}

function tarballsRequested(registry: Registry): readonly string[] {
  return registry.requests.map((request) => request.path).filter((p) => p.startsWith('/tarballs/'));
}

/** The versions whose metadata npm was asked for, in order, from the calls a recording npm logged. */
function versionsViewedIn(calls: readonly string[]): readonly string[] {
  const prefix = `view ${ordersPackage}@`;
  const viewed = calls.filter((call) => call.startsWith(prefix));
  return viewed.map((call) => (call.split(' ')[1] ?? '').slice(ordersPackage.length + 1));
}

/** A version of the pool the exhaustive read lists, and whether cf-loom published it. */
type Listed = { readonly version: string; readonly byCfLoom: boolean };

/** The versions the exhaustive read draws its lists from, lowest first. */
const pool = ['1.0.0-0', '1.0.0', '1.1.0-0', '1.1.0'] as const;

/** Every non-empty list of the pool, each version published by cf-loom or not. */
function everyListing(): readonly (readonly Listed[])[] {
  const listings: Listed[][] = [];
  for (let code = 1; code < 3 ** pool.length; code += 1) {
    const listing: Listed[] = [];
    for (const [index, version] of pool.entries()) {
      const state = Math.floor(code / 3 ** index) % 3;
      if (state > 0) {
        listing.push({ version, byCfLoom: state === 1 });
      }
    }
    listings.push(listing);
  }
  return listings;
}

function isStableVersion(version: string): boolean {
  return !version.includes('-');
}

function listingText(listing: readonly Listed[]): string {
  return listing
    .map(({ version, byCfLoom }) => `${version}${byCfLoom ? '' : ' (hand)'}`)
    .join(', ');
}

describe.concurrent('baselineOf', () => {
  test('a package’s Baseline is the snapshot.json of its highest published version', async ({
    lab,
  }) => {
    const served = ordersWith(aVersion('1.0.0'), aVersion('1.1.0'));

    const { read, registry } = await readOrders(lab, served);

    expect(baselineIn(read).snapshot).toEqual(aPublishedSnapshot(orders, '1.1.0'));
    expect(tarballsRequested(registry)).toEqual([tarballPathOf(ordersPackage, '1.1.0')]);
  });

  test('versions order as semantic versions, not as text or publish order', async ({ lab }) => {
    const served = ordersWith(aVersion('1.9.0'), aVersion('1.10.0'), aVersion('1.2.0'));

    const { read } = await readOrders(lab, served);

    expect(baselineIn(read).snapshot.version).toBe('1.10.0');
  });

  test('prereleases order as semver.org orders them, and below the version that is not one', async ({
    lab,
  }) => {
    const ascending = [
      '1.0.0-alpha',
      '1.0.0-alpha.1',
      '1.0.0-alpha.beta',
      '1.0.0-beta',
      '1.0.0-beta.2',
      '1.0.0-beta.11',
      '1.0.0-rc.1',
      '1.0.0',
    ];
    const served = ordersWith(...[...ascending].reverse().map((version) => aVersion(version)));

    const { read } = await readOrders(lab, served);

    expect(listingIn(read).versions).toEqual(ascending);
  });

  test.for([
    ['1.0.0-123', '1.0.0-1a'],
    ['1.0.0-111', '1.0.0-a1'],
  ] as const)(
    'a numeric prerelease identifier comes before one with a letter in it: %s before %s',
    async ([lower, higher], { lab }) => {
      const served = ordersWith(aVersion(higher), aVersion(lower));

      const { read } = await readOrders(lab, served);

      expect(listingIn(read).versions).toEqual([lower, higher]);
    },
  );

  test('with a prerelease above the highest stable version, the Baseline is the stable one, and the prerelease is never read', async ({
    lab,
  }) => {
    const served = ordersWith(aVersion('1.0.0'), aVersion('1.1.0'), aVersion('2.0.0-rc.1'));
    const registry = await lab.aRegistry(served);
    const recording = aRecordingNpm(lab);
    const npm = lab.aPlace({ userConfig: loginTo(registry), path: recording.path });

    const read = await baselineOf(npm, {
      packageName: ordersPackage,
      declared: orders,
      against: undefined,
    });

    expect(baselineIn(read).snapshot.version).toBe('1.1.0');
    expect(tarballsRequested(registry)).toEqual([tarballPathOf(ordersPackage, '1.1.0')]);
    expect(versionsViewedIn(recording.calls())).toEqual(['1.1.0']);
  });

  test('a prerelease below the highest stable version is not the Baseline', async ({ lab }) => {
    const served = ordersWith(aVersion('1.0.0'), aVersion('1.0.0-rc.1'));

    const { read } = await readOrders(lab, served);

    expect(baselineIn(read).snapshot.version).toBe('1.0.0');
  });

  test('a read without --against says that the version was chosen as the Baseline', async ({
    lab,
  }) => {
    const served = ordersWith(aVersion('1.0.0'), aVersion('1.1.0'), aVersion('2.0.0-rc.1'));

    const { read } = await readOrders(lab, served);

    expect(baselineIn(read).chosen).toBe('baseline');
  });

  test('--against names the version read, and the read says it was named', async ({ lab }) => {
    const registry = await lab.aRegistry(ordersWith(aVersion('1.0.0'), aVersion('1.1.0')));
    const npm = lab.aPlace({ userConfig: loginTo(registry) });

    const read = await baselineOf(npm, {
      packageName: ordersPackage,
      declared: orders,
      against: '1.0.0',
    });

    expect(baselineIn(read).chosen).toBe('against');
    expect(baselineIn(read).snapshot.version).toBe('1.0.0');
  });

  test.for([
    ['a lower version', '1.0.0'],
    ['the highest stable version', '1.1.0'],
    ['the prerelease', '2.0.0-rc.1'],
  ] as const)(
    'the latest dist-tag is never read, even when it points at %s',
    async ([, tagged], { lab }) => {
      const versions = [aVersion('1.0.0'), aVersion('1.1.0'), aVersion('2.0.0-rc.1')];
      const served = { packages: { [ordersPackage]: { versions, distTags: { latest: tagged } } } };

      const { read } = await readOrders(lab, served);

      expect(baselineIn(read).snapshot.version).toBe('1.1.0');
    },
  );

  test('a deprecated version still counts as published', async ({ lab }) => {
    const served = ordersWith(aVersion('1.0.0'), aVersion('1.1.0', { deprecated: 'use 2.x' }));

    const { read } = await readOrders(lab, served);

    expect(baselineIn(read).snapshot.version).toBe('1.1.0');
  });

  test('a package with only prereleases has the highest one as its Baseline', async ({ lab }) => {
    const served = ordersWith(aVersion('1.0.0-rc.2'), aVersion('1.0.0-rc.1'));

    const { read, registry } = await readOrders(lab, served);

    expect(baselineIn(read).snapshot.version).toBe('1.0.0-rc.2');
    expect(tarballsRequested(registry)).toEqual([tarballPathOf(ordersPackage, '1.0.0-rc.2')]);
  });

  test('the Baseline lists every published version, prereleases included, lowest first', async ({
    lab,
  }) => {
    const versions = ['1.1.0', '1.0.0', '1.2.0-rc.1', '1.10.0', '1.2.0'];

    const { read } = await readOrders(lab, ordersWith(...versions.map((v) => aVersion(v))));

    expect(listingIn(read).versions).toEqual(['1.0.0', '1.1.0', '1.2.0-rc.1', '1.2.0', '1.10.0']);
  });

  test('the Baseline’s peer ranges are those of its own version', async ({ lab }) => {
    const peers = { zod: '^4.0.0', '@cf-loom/contract': '^1.2.0' };
    const served = ordersWith(
      aVersion('1.0.0', { peers: { zod: '^3.0.0' } }),
      aVersion('1.1.0', { peers }),
    );

    const { read } = await readOrders(lab, served);

    expect(baselineIn(read).peers).toEqual(peers);
  });

  test('a Baseline with no peerDependencies has no peer ranges', async ({ lab }) => {
    const served = ordersWith(aVersion('1.0.0', { peers: { zod: '^3.0.0' } }), aVersion('1.1.0'));

    const { read } = await readOrders(lab, served);

    expect(baselineIn(read).peers).toEqual({});
  });

  test('the scope’s registry and login are those npm’s configuration names', async ({ lab }) => {
    const served = ordersWith(aVersion('1.0.0'));

    const { registry } = await readOrders(lab, served);

    const paths = registry.requests.map((request) => request.path);
    const logins = new Set(registry.requests.map((request) => request.authorization));
    expect(paths).toContain(tarballPathOf(ordersPackage, '1.0.0'));
    expect(logins).toEqual(new Set([`Bearer ${token}`]));
  });

  test('a project’s own .npmrc decides the scope’s registry', async ({ lab }) => {
    const serving = await lab.aRegistry(ordersWith(aVersion('1.0.0')));
    const elsewhere = await lab.aRegistry();
    const npm = lab.aPlace({ userConfig: loginTo(elsewhere), projectConfig: loginTo(serving) });

    const read = await baselineOf(npm, {
      packageName: ordersPackage,
      declared: orders,
      against: undefined,
    });

    expect(baselineIn(read).snapshot.version).toBe('1.0.0');
    expect(elsewhere.requests).toEqual([]);
  });

  test('npm is given no --registry and no secret in its arguments', async ({ lab }) => {
    const registry = await lab.aRegistry(ordersWith(aVersion('1.0.0')));
    const recording = aRecordingNpm(lab);
    const npm = lab.aPlace({ userConfig: loginTo(registry), path: recording.path });

    await baselineOf(npm, { packageName: ordersPackage, declared: orders, against: undefined });
    await baselineOf(npm, {
      packageName: '@org/contract-unknown-service',
      declared: { kind: 'service', name: 'unknown-service' },
      against: undefined,
    });

    const calls = recording.calls();
    const secrets = [token, registry.host, '--registry'];
    expect(calls).toHaveLength(5);
    expect(calls.filter((call) => secrets.some((secret) => call.includes(secret)))).toEqual([]);
  });

  test.for([
    ['a scoped package', ordersPackage, orders, '', loginTo],
    ['an unscoped package', 'shared', { kind: 'definitions', name: 'shared' }, '', defaultLoginTo],
    ['a scoped package at a registry path', ordersPackage, orders, '/proj', loginTo],
  ] as const)(
    'a package the registry does not know has no Baseline once npm reports a user on the registry that answered its 404, for %s',
    async ([, packageName, declared, path, login], { lab }) => {
      const whoamiPath = `${path}/-/whoami`;
      const registry = await lab.aRegistry({
        answers: { [whoamiPath]: jsonAnswer(200, { username: 'tester' }) },
      });
      const address = { url: `${registry.url}${path}`, host: `${registry.host}${path}` };
      const npm = lab.aPlace({ userConfig: login(address) });

      const read = await baselineOf(npm, { packageName, declared, against: undefined });

      expect(read).toEqual({
        kind: 'read',
        listing: { packageName, versions: [] },
        baseline: { kind: 'unknown-package', registry: `${address.url}/`, username: 'tester' },
      });
      const whoami = registry.requests.find((request) => request.path === whoamiPath);
      expect(whoami?.authorization).toBe(`Bearer ${token}`);
    },
  );

  test.for(workspacesSettings)(
    'with workspaces=true in the %s, a package the registry does not know has no Baseline once npm reports a user there',
    async ([, source, settings], { lab }) => {
      const registry = await lab.aRegistry();
      const npm = aPlaceArranged(lab, source(loginTo(registry), settings));

      const read = await baselineOf(npm, {
        packageName: ordersPackage,
        declared: orders,
        against: undefined,
      });

      expect(read).toMatchObject({
        baseline: { kind: 'unknown-package', registry: `${registry.url}/`, username: 'tester' },
      });
    },
  );

  test('in a workspace member with no .npmrc of its own, the 404 is settled on the root’s registry with the root’s login', async ({
    lab,
  }) => {
    const registry = await lab.aRegistry();
    const npm = aWorkspaceMember(lab, { rootConfig: loginTo(registry) });

    const read = await baselineOf(npm, {
      packageName: ordersPackage,
      declared: orders,
      against: undefined,
    });

    expect(read).toMatchObject({
      baseline: { kind: 'unknown-package', registry: `${registry.url}/`, username: 'tester' },
    });
  });

  test('in a workspace member with its own .npmrc, the 404 is settled on the root’s registry, and the member’s gets no request', async ({
    lab,
  }) => {
    const rootRegistry = await lab.aRegistry();
    const memberRegistry = await lab.aRegistry();
    const npm = aWorkspaceMember(lab, {
      rootConfig: loginTo(rootRegistry),
      memberConfig: loginTo(memberRegistry),
    });

    const read = await baselineOf(npm, {
      packageName: ordersPackage,
      declared: orders,
      against: undefined,
    });

    expect(read).toMatchObject({
      baseline: { kind: 'unknown-package', registry: `${rootRegistry.url}/`, username: 'tester' },
    });
    expect(memberRegistry.requests).toEqual([]);
  });

  test('whoami asks the registry npm reads the scope from, not the default registry', async ({
    lab,
  }) => {
    const scoped = await lab.aRegistry();
    const standard = await lab.aRegistry();
    const defaults = `registry=${standard.url}/\n//${standard.host}/:_authToken=${token}\n`;
    const npm = lab.aPlace({ userConfig: loginTo(scoped) + defaults });

    const read = await baselineOf(npm, {
      packageName: ordersPackage,
      declared: orders,
      against: undefined,
    });

    expect(read).toMatchObject({ baseline: { kind: 'unknown-package' } });
    expect(scoped.requests.map((request) => request.path)).toContain('/-/whoami');
    expect(standard.requests).toEqual([]);
  });

  test('whoami asks the default registry when the scope has none of its own', async ({ lab }) => {
    const registry = await lab.aRegistry();
    const userConfig = `registry=${registry.url}/\n//${registry.host}/:_authToken=${token}\n`;
    const npm = lab.aPlace({ userConfig });

    const read = await baselineOf(npm, {
      packageName: ordersPackage,
      declared: orders,
      against: undefined,
    });

    expect(read).toMatchObject({
      baseline: { kind: 'unknown-package', registry: `${registry.url}/` },
    });
  });

  test('whoami asks the scope’s registry although the default registry holds credentials', async ({
    lab,
  }) => {
    const registry = await lab.aRegistry();
    const npm = lab.aPlace({
      userConfig: `${loginTo(registry)}registry=https://bob:pw@elsewhere.invalid/\n`,
    });

    const read = await baselineOf(npm, {
      packageName: ordersPackage,
      declared: orders,
      against: undefined,
    });

    expect(read).toMatchObject({
      baseline: { kind: 'unknown-package', registry: `${registry.url}/` },
    });
  });

  test('a default registry that holds credentials, with none for the scope, fails without them', async ({
    lab,
  }) => {
    const registry = await lab.aRegistry();
    const authority = `bob:pw@${registry.host}`;
    const npm = lab.aPlace({ userConfig: `registry=http://${authority}/\n` });

    const read = await baselineOf(npm, {
      packageName: ordersPackage,
      declared: orders,
      against: undefined,
    });

    expect(failureIn(read)).toBe(`npm view ${ordersPackage} failed: ${credentialsInUrl}`);
  });

  test.for([
    ['a scope registry', '@org:registry'],
    ['the default registry', 'registry'],
  ] as const)(
    'a package npm cannot find fails with where to put the credentials when %s holds them in its URL',
    async ([, key], { lab }) => {
      const registry = await lab.aRegistry();
      const userConfig = `${key}=http://alice:pw@${registry.host}/\n//${registry.host}/:_authToken=${token}\n`;
      const npm = lab.aPlace({ userConfig });

      const read = await baselineOf(npm, {
        packageName: ordersPackage,
        declared: orders,
        against: undefined,
      });

      expect(failureIn(read)).toBe(`npm view ${ordersPackage} failed: ${credentialsInUrl}`);
    },
  );

  test('a registry URL’s user is left out of what is printed', async ({ lab }) => {
    const registry = await lab.aRegistry();
    const npm = lab.aPlace({
      userConfig: `@org:registry=http://alice@${registry.host}/\n//${registry.host}/:_authToken=${token}\n`,
    });

    const read = await baselineOf(npm, {
      packageName: ordersPackage,
      declared: orders,
      against: undefined,
    });

    expect(read).toMatchObject({
      baseline: { kind: 'unknown-package', registry: `${registry.url}/` },
    });
  });

  test('a registry URL’s user is left out of a refusal too', async ({ lab }) => {
    const registry = await lab.aRegistry({ whoami: jsonAnswer(401, { error: 'bad token' }) });
    const npm = lab.aPlace({
      userConfig: `@org:registry=http://alice@${registry.host}/\n//${registry.host}/:_authToken=${token}\n`,
    });

    const read = await baselineOf(npm, {
      packageName: ordersPackage,
      declared: orders,
      against: undefined,
    });

    expect(failureIn(read)).toContain(
      `${ordersPackage} is not in ${registry.url}/, and npm has no login`,
    );
    expect(failureIn(read)).not.toContain('alice');
  });

  test.for([
    ['refuses the login', jsonAnswer(401, { error: 'bad token' })],
    ['answers no username', jsonAnswer(200, {})],
  ] as const)(
    'a package the registry does not know fails when whoami %s',
    async ([, whoami], { lab }) => {
      const registry = await lab.aRegistry({ whoami });
      const npm = lab.aPlace({ userConfig: loginTo(registry) });

      const read = await baselineOf(npm, {
        packageName: ordersPackage,
        declared: orders,
        against: undefined,
      });

      expect(failureIn(read)).toContain(`${ordersPackage} is not in ${registry.url}/`);
      expect(failureIn(read)).toContain('a package your login cannot read looks unpublished');
    },
  );

  test.for([
    ['service', 'orders-service', '@org/contract-orders-service'],
    ['application', 'orders-web', '@org/contract-orders-web'],
    ['definitions', 'shared', '@org/shared'],
  ] as const)(
    'the Baseline of the %s %s is read from %s',
    async ([kind, name, packageName], { lab }) => {
      const declared = { kind, name };
      const version = aVersion('1.0.0', { declared });
      const registry = await lab.aRegistry({
        packages: { [packageName]: { versions: [version] } },
      });
      const npm = lab.aPlace({ userConfig: loginTo(registry) });

      const read = await baselineOf(npm, { packageName, declared, against: undefined });

      expect(baselineIn(read)).toMatchObject({ snapshot: { kind, name } });
      expect(listingIn(read).packageName).toBe(packageName);
    },
  );

  test('a highest version whose cfLoom is of another kind fails, and its tarball is not requested', async ({
    lab,
  }) => {
    const other = { kind: 'application', name: 'orders-service' } as const;
    const served = ordersWith(aVersion('1.0.0'), aVersion('1.1.0', { declared: other }));

    const { read, registry } = await readOrders(lab, served);

    expect(failureIn(read)).toBe(
      `${ordersPackage}@1.1.0 is the package of kind application, not service`,
    );
    expect(tarballsRequested(registry)).toEqual([]);
  });

  test('a highest version without cfLoom is passed over for the next that has it, and its tarball is not requested', async ({
    lab,
  }) => {
    const served = ordersWith(aVersion('1.0.0'), aVersion('1.1.0', { cfLoom: null }));

    const { read, registry } = await readOrders(lab, served);

    expect(baselineIn(read).snapshot.version).toBe('1.0.0');
    expect(tarballsRequested(registry)).toEqual([tarballPathOf(ordersPackage, '1.0.0')]);
  });

  test('a lone version without cfLoom gives no Baseline, naming the highest version and every one listed', async ({
    lab,
  }) => {
    const served = ordersWith(aVersion('0.0.0', { cfLoom: null }));

    const { read, registry } = await readOrders(lab, served);

    expect(read).toEqual({
      kind: 'read',
      listing: { packageName: ordersPackage, versions: ['0.0.0'] },
      baseline: { kind: 'none-published' },
    });
    expect(tarballsRequested(registry)).toEqual([]);
  });

  test('--against naming a version without cfLoom fails, naming the package and version', async ({
    lab,
  }) => {
    const served = ordersWith(aVersion('1.0.0'), aVersion('1.1.0', { cfLoom: null }));
    const registry = await lab.aRegistry(served);
    const npm = lab.aPlace({ userConfig: loginTo(registry) });

    const read = await baselineOf(npm, {
      packageName: ordersPackage,
      declared: orders,
      against: '1.1.0',
    });

    expect(failureIn(read)).toBe(
      `${ordersPackage}@1.1.0 has no cfLoom: it was not published by cf-loom publish`,
    );
  });

  test.for([
    ['no kind', {}],
    ['a kind that is no text', { kind: 5 }],
  ] as const)(
    'a version whose cfLoom has %s fails rather than being passed over, and its tarball is not requested',
    async ([, cfLoom], { lab }) => {
      const served = ordersWith(aVersion('1.0.0'), aVersion('1.1.0', { cfLoom }));

      const { read, registry } = await readOrders(lab, served);

      expect(failureIn(read)).toBe(
        `${ordersPackage}@1.1.0 has a malformed cfLoom: its kind is no text`,
      );
      expect(tarballsRequested(registry)).toEqual([]);
    },
  );

  test.for([
    [
      'name',
      { kind: 'service', name: 'billing-service' },
      '1.0.0',
      'billing-service@1.0.0 (service)',
    ],
    [
      'kind',
      { kind: 'application', name: 'orders-service' },
      '1.0.0',
      'orders-service@1.0.0 (application)',
    ],
    ['version', orders, '9.9.9', 'orders-service@9.9.9 (service)'],
  ] as const)(
    'a snapshot.json of another %s than the package’s fails',
    async ([, other, version, said], { lab }) => {
      const snapshotJson = canonicalTextOf(aPublishedSnapshot(other, version));

      const { read } = await readOrders(lab, ordersWith(aVersion('1.0.0', { snapshotJson })));

      expect(failureIn(read)).toBe(
        `${ordersPackage}@1.0.0's snapshot.json is ${said}, not ${ordersPackage}@1.0.0`,
      );
    },
  );

  test('a package name that is no text fails rather than throws, asking nothing of the registry', async ({
    lab,
  }) => {
    const registry = await lab.aRegistry();
    const npm = lab.aPlace({ userConfig: loginTo(registry) });

    const read = await baselineOf(npm, {
      packageName: Symbol('org') as never,
      declared: orders,
      against: undefined,
    });

    expect(failureIn(read)).toBe('cannot name the package to read: a package name must be a text');
    expect(registry.requests).toEqual([]);
  });

  test('a package whose every version was unpublished fails, saying so', async ({ lab }) => {
    const unpublished = { versions: [], unpublishedAt: '2020-01-02T00:00:00.000Z' };

    const { read, registry } = await readOrders(lab, {
      packages: { [ordersPackage]: unpublished },
    });

    expect(failureIn(read)).toContain(
      `${ordersPackage} was unpublished: Unpublished on 2020-01-02`,
    );
    expect(registry.requests.map((request) => request.path)).not.toContain('/-/whoami');
  });

  test.for([
    ['lists no version', ordersWith()],
    [
      'has versions but no latest dist-tag',
      {
        packages: {
          [ordersPackage]: { versions: [aVersion('1.0.0')], distTags: { next: '1.0.0' } },
        },
      },
    ],
  ] as const)('a package that %s fails, saying so', async ([, served], { lab }) => {
    const { read } = await readOrders(lab, served);

    expect(failureIn(read)).toBe(
      `${ordersPackage} lists no version, or has no latest dist-tag, which npm view needs to list them`,
    );
  });

  test.for([
    [401, 'E401'],
    [403, 'E403'],
    [500, 'E500'],
    [429, 'E429'],
  ] as const)(
    'a registry that answers %s fails with npm’s code and summary',
    async ([status, code], { lab }) => {
      const packument = `/${ordersPackage.replace('/', '%2f')}`;
      const answers = { [packument]: { status, body: 'a plain text body' } };

      const { read } = await readOrders(lab, { answers });

      expect(failureIn(read)).toMatch(
        new RegExp(`^npm view ${ordersPackage} failed \\(${code}: .+\\)$`),
      );
    },
  );

  test('a refused connection fails rather than throws', async ({ lab }) => {
    const registry = await lab.aDeadAddress();
    const npm = lab.aPlace({ userConfig: loginTo(registry) });

    const read = await baselineOf(npm, {
      packageName: ordersPackage,
      declared: orders,
      against: undefined,
    });

    expect(failureIn(read)).toMatch(
      /^npm view @org\/contract-orders-service failed \(ECONNREFUSED: /,
    );
  });

  test('a registry that never answers fails within npm’s fetch-timeout', async ({ lab }) => {
    const packument = `/${ordersPackage.replace('/', '%2f')}`;
    const registry = await lab.aRegistry({ answers: { [packument]: 'hang' } });
    const npm = lab.aPlace({ userConfig: loginTo(registry), fetchTimeout: 300 });

    const read = await baselineOf(npm, {
      packageName: ordersPackage,
      declared: orders,
      against: undefined,
    });

    expect(failureIn(read)).toMatch(/^npm view @org\/contract-orders-service failed \(/);
  });

  test('npm missing from PATH fails rather than throws', async ({ lab }) => {
    const npm = lab.aPlace({ path: lab.aFolder() });

    const read = await baselineOf(npm, {
      packageName: ordersPackage,
      declared: orders,
      against: undefined,
    });

    expect(failureIn(read)).toBe(
      'npm cannot be run: spawn npm ENOENT: cf-loom reads the registry through npm, which must be on PATH',
    );
  });

  test.for([
    ['no dist', null],
    ['no tarball', { tarball: undefined }],
  ] as const)('a version with %s fails before anything is packed', async ([, dist], { lab }) => {
    const { read, registry } = await readOrders(lab, ordersWith(aVersion('1.0.0', { dist })));

    expect(failureIn(read)).toBe(`${ordersPackage}@1.0.0 has no tarball`);
    expect(tarballsRequested(registry)).toEqual([]);
  });

  test.for([
    ['only a sha1', (tarball: Buffer) => ({ integrity: integrityOf(tarball, 'sha1') })],
    ['a malformed sha512', () => ({ integrity: 'sha512-AAAA' })],
    ['none', () => ({ integrity: undefined, shasum: undefined })],
  ] as const)(
    'a version with an integrity of %s fails before anything is packed',
    async ([, dist], { lab }) => {
      const version = aVersion('1.0.0');

      const { read, registry } = await readOrders(
        lab,
        ordersWith({ ...version, dist: dist(version.tarball) }),
      );

      expect(failureIn(read)).toBe(
        `${ordersPackage}@1.0.0 has no sha512 integrity, so its tarball cannot be verified`,
      );
      expect(tarballsRequested(registry)).toEqual([]);
    },
  );

  test.for([
    ['a space', ' '],
    ['a tab', '\t'],
    ['a newline', '\n'],
  ] as const)(
    'a version whose integrity holds several hashes, among them a sha512, separated by %s, is read',
    async ([, separator], { lab }) => {
      const version = aVersion('1.0.0');
      const integrity = `${integrityOf(version.tarball, 'sha1')}${separator}${integrityOf(version.tarball, 'sha512')}`;

      const { read } = await readOrders(lab, ordersWith({ ...version, dist: { integrity } }));

      expect(baselineIn(read).snapshot.version).toBe('1.0.0');
    },
  );

  test.for([
    ['after', (own: string, other: string) => `${other} ${own}`],
    ['before', (own: string, other: string) => `${own} ${other}`],
  ] as const)(
    'a version whose integrity lists its sha512 %s the sha512 of other bytes is read',
    async ([, listed], { lab }) => {
      const version = aVersion('1.0.0');
      const own = integrityOf(version.tarball, 'sha512');
      const integrity = listed(own, integrityOf(Buffer.from('other bytes'), 'sha512'));

      const { read } = await readOrders(lab, ordersWith({ ...version, dist: { integrity } }));

      expect(baselineIn(read).snapshot.version).toBe('1.0.0');
    },
  );

  test('a tarball that does not match its integrity fails', async ({ lab }) => {
    const integrity = integrityOf(Buffer.from('other bytes'), 'sha512');

    const { read } = await readOrders(lab, ordersWith(aVersion('1.0.0', { dist: { integrity } })));

    expect(failureIn(read)).toMatch(
      /^npm pack @org\/contract-orders-service@1.0.0 failed \(EINTEGRITY: /,
    );
  });

  test('a tarball that npm pack reads from other metadata than npm view fails', async ({ lab }) => {
    const forged = { ...aPublishedSnapshot(orders, '1.0.0'), generator: 'forged' };
    const viewed = await lab.aRegistry(ordersWith(aVersion('1.0.0')));
    const packed = await lab.aRegistry(
      ordersWith(aVersion('1.0.0', { snapshotJson: canonicalTextOf(forged) })),
    );
    const packing = join(lab.aFolder(), 'packing.npmrc');
    writeFileSync(packing, loginTo(packed));
    const redirecting = `if [ "$1" = pack ]; then export npm_config_userconfig='${packing}'; fi`;
    const path = aStubNpm(lab, `${redirecting}\n${developersNpm}`);
    const npm = lab.aPlace({ userConfig: loginTo(viewed), path });

    const read = await baselineOf(npm, {
      packageName: ordersPackage,
      declared: orders,
      against: undefined,
    });

    expect(failureIn(read)).toBe(
      `${ordersPackage}@1.0.0's tarball does not match the sha512 integrity npm view lists`,
    );
    expect(tarballsRequested(packed)).toEqual([tarballPathOf(ordersPackage, '1.0.0')]);
  });

  test.for(limitsBySource)(
    'a version just published is read under %s in the %s',
    async ([, , source, settings], { lab }) => {
      expect(allowNames).toContain('allow-git');
      const registry = await lab.aRegistry(ordersWith(aVersion('1.0.0')));
      const npm = aPlaceArranged(lab, source(loginTo(registry), settings));

      const read = await baselineOf(npm, {
        packageName: ordersPackage,
        declared: orders,
        against: undefined,
      });

      expect(baselineIn(read).snapshot.version).toBe('1.0.0');
    },
  );

  test.for(npmrcSources)(
    'a version just published is read under a before in the %s, unless npm refuses to start with it beside --min-release-age',
    async ([, source], { lab }) => {
      const registry = await lab.aRegistry(ordersWith(aVersion('1.0.0')));
      const npm = aPlaceArranged(lab, source(loginTo(registry), before));

      const read = await baselineOf(npm, {
        packageName: ordersPackage,
        declared: orders,
        against: undefined,
      });

      const refusal = refusalToStart(npm);
      const line = `npm pack ${ordersPackage}@1.0.0 failed: ${refusal}`;
      expect(read.kind === 'failed' ? read.message : read.kind).toBe(
        refusal === undefined ? 'read' : line,
      );
    },
  );

  test('a version published by a registry whose clock is two days ahead is read', async ({
    lab,
  }) => {
    const publishedAheadBy = 2 * 24 * 60 * 60 * 1000;

    const { read } = await readOrders(lab, ordersWith(aVersion('1.0.0', { publishedAheadBy })));

    expect(baselineIn(read).snapshot.version).toBe('1.0.0');
  });

  test.for([404, 500])('a tarball the registry answers with %s fails', async (status, { lab }) => {
    const answers = { [tarballPathOf(ordersPackage, '1.0.0')]: { status } };

    const { read } = await readOrders(lab, { ...ordersWith(aVersion('1.0.0')), answers });

    expect(failureIn(read)).toMatch(/^npm pack @org\/contract-orders-service@1.0.0 failed \(/);
  });

  test.for([
    ['is no gzip', Buffer.from('definitely not a gzip file'), 'is no gzip'],
    ['is no tar archive', gzipSync(Buffer.alloc(2048, 'x')), 'is no tar archive'],
    [
      'has a wrong header checksum',
      aTarball([{ path: 'package/snapshot.json', content: '{}', corruptChecksum: true }]),
      'is no tar archive',
    ],
    [
      'has a base-256 size',
      aTarball([
        {
          path: 'package/snapshot.json',
          sizeField: Buffer.from([0x80, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]),
        },
      ]),
      'is no tar archive',
    ],
    [
      'is cut short',
      gzipSync(
        tarOf([{ path: 'package/snapshot.json', content: 'x'.repeat(1000) }]).subarray(0, 700),
      ),
      'is no tar archive',
    ],
    [
      'has data after a zero block',
      gzipSync(
        Buffer.concat([
          tarOf([{ path: 'package/snapshot.json', content: 'decoy' }]).subarray(0, -block),
          tarOf([{ path: 'package/snapshot.json', content: 'real' }]),
        ]),
      ),
      'has data after its end',
    ],
    [
      'has a pax size that differs from its header',
      aTarball([
        { path: 'package/snapshot.json', content: 'decoy' },
        { path: 'PaxHeader/x', type: 'x', content: paxRecord('size', '0') },
        { path: 'package/padding', content: hiddenEntry },
      ]),
      paxNotWritten,
    ],
    [
      'has a malformed pax header',
      aTarball([
        { path: 'PaxHeader/x', type: 'x', content: '99 path=package/snapshot.json\n' },
        { path: 'placeholder', content: '{}' },
      ]),
      'is no tar archive',
    ],
  ] as const)('a tarball that %s fails', async ([, tarball, said], { lab }) => {
    const { read } = await readOrders(lab, ordersWith(aVersion('1.0.0', { tarball })));

    expect(failureIn(read)).toBe(`${ordersPackage}@1.0.0's tarball cannot be read: ${said}`);
  });

  test('a version key that is no semantic version fails', async ({ lab }) => {
    const served = ordersWith(aVersion('1.0.0'), aVersion('v1.1.0'));

    const { read } = await readOrders(lab, served);

    expect(failureIn(read)).toBe(`${ordersPackage} lists v1.1.0, which is no semantic version`);
  });

  test.for([
    ['that are a list', ['zod']],
    ['with a range that is no text', { zod: 4 }],
  ] as const)('peerDependencies %s fail', async ([, peerDependencies], { lab }) => {
    const served = ordersWith(aVersion('1.0.0', { manifest: { peerDependencies } }));

    const { read } = await readOrders(lab, served);

    expect(failureIn(read)).toBe(
      `${ordersPackage}@1.0.0 has peerDependencies that are no map of ranges`,
    );
  });

  test('an npm that prints no JSON fails with its first line', async ({ lab }) => {
    const registry = await lab.aRegistry();
    const stub = aStubNpm(lab, 'echo "npm is not itself today"\necho "second line"');
    const npm = lab.aPlace({ userConfig: loginTo(registry), path: stub });

    const read = await baselineOf(npm, {
      packageName: ordersPackage,
      declared: orders,
      against: undefined,
    });

    expect(failureIn(read)).toBe(
      `npm view ${ordersPackage} printed no JSON: npm is not itself today`,
    );
  });

  test.for([
    ['as npm logs by default', ''],
    ['with every log of npm on', 'loglevel=silly\n'],
    ['with no log of npm on', 'loglevel=silent\n'],
    ['with a setting npm does not know', 'no-such-setting=1\n'],
  ] as const)(
    'an npm error with no code fails with its summary, %s',
    async ([, logging], { lab }) => {
      const registry = await lab.aRegistry(ordersWith(aVersion('1.0.0')));
      const projectConfig = `fetch-retry-maxtimeout=7\n${logging}`;
      const npm = lab.aPlace({ userConfig: loginTo(registry), projectConfig });

      const read = await baselineOf(npm, {
        packageName: ordersPackage,
        declared: orders,
        against: undefined,
      });

      expect(failureIn(read)).toBe(
        `npm view ${ordersPackage} failed: minTimeout is greater than maxTimeout`,
      );
    },
  );

  test.for([
    [
      'all it printed on stderr, on one line, without the credentials of a URL',
      'printf "stopped\\ncause https://user:password@host/\\n" >&2',
      'failed: stopped cause https://host/',
    ],
    ['its exit status when it printed nothing', 'true', 'failed: exit status 7'],
    [
      'its stderr when the error it printed has a blank summary and no code',
      `echo '{"error":{"summary":" "}}'; echo stopped >&2`,
      'failed: stopped',
    ],
    [
      'its code and summary, whose bracket a URL with a query does not take with it',
      `echo '{"error":{"code":"E403","summary":"Forbidden - GET http://h/x?signature=s"}}'`,
      'failed (E403: Forbidden - GET http://h/x)',
    ],
    [
      'the code of an error whose summary is blank',
      `echo '{"error":{"code":"ECONNREFUSED","summary":""}}'`,
      'failed (ECONNREFUSED: )',
    ],
  ] as const)('an npm that exits with an error fails with %s', async ([, body, said], { lab }) => {
    const npm = lab.aPlace({ path: aStubNpm(lab, `${body}\nexit 7`) });

    const read = await baselineOf(npm, {
      packageName: ordersPackage,
      declared: orders,
      against: undefined,
    });

    expect(failureIn(read)).toBe(`npm view ${ordersPackage} ${said}`);
  });

  test('a tarball larger than 64 MiB fails', async ({ lab }) => {
    const entries = [{ path: 'package/blob', content: Buffer.alloc(64 * mebibyte + 1024) }];
    const tarball = gzipSync(tarOf(entries), { level: 0 });

    const { read } = await readOrders(lab, ordersWith(aVersion('1.0.0', { tarball })));

    expect(failureIn(read)).toBe(
      `${ordersPackage}@1.0.0's tarball cannot be read: is larger than 64 MiB`,
    );
  });

  test('a tarball larger than 64 MiB unpacked fails', async ({ lab }) => {
    const halfCompressible = Buffer.from(randomBytes(32 * mebibyte + 512).toString('hex'));
    const entries = [{ path: 'package/blob', content: halfCompressible }];
    const tarball = gzipSync(tarOf(entries));

    const { read } = await readOrders(lab, ordersWith(aVersion('1.0.0', { tarball })));

    expect(failureIn(read)).toBe(
      `${ordersPackage}@1.0.0's tarball cannot be read: is larger than 64 MiB unpacked`,
    );
  });

  test.for([
    ['no snapshot.json', [{ path: 'package/package.json', content: '{}' }], 'has no snapshot.json'],
    [
      'two',
      [
        { path: 'package/snapshot.json', content: '{}' },
        { path: 'package/snapshot.json', content: '{}' },
      ],
      'has more than one snapshot.json',
    ],
    [
      'two, one in another letter case',
      [
        { path: 'package/snapshot.json', content: 'decoy' },
        { path: 'package/Snapshot.JSON', content: 'real' },
      ],
      'has more than one snapshot.json',
    ],
    [
      'two, both in other letter cases',
      [
        { path: 'package/SNAPSHOT.json', content: 'decoy' },
        { path: 'package/Snapshot.json', content: 'real' },
      ],
      'has more than one snapshot.json',
    ],
    [
      'only one, under a folder named at the end of a prefix of more than 130 characters',
      [
        {
          path: 'snapshot.json',
          prefix: `p/${'./'.repeat(64)}sub`,
          content: '{}',
        },
      ],
      'has no snapshot.json',
    ],
    [
      'only one, in another letter case',
      [{ path: 'package/Snapshot.json', content: '{}' }],
      'has no snapshot.json',
    ],
    [
      'two, one behind a dot segment',
      [
        { path: 'package/snapshot.json', content: 'decoy' },
        { path: 'package/./snapshot.json', content: 'real' },
      ],
      'has more than one snapshot.json',
    ],
    [
      'two, one behind an empty segment',
      [
        { path: 'package/snapshot.json', content: 'decoy' },
        { path: 'package//snapshot.json', content: 'real' },
      ],
      'has more than one snapshot.json',
    ],
  ] as const)('a tarball with %s fails', async ([, entries, said], { lab }) => {
    const tarball = aTarball(entries);

    const { read } = await readOrders(lab, ordersWith(aVersion('1.0.0', { tarball })));

    expect(failureIn(read)).toBe(`${ordersPackage}@1.0.0 ${said}`);
  });

  test.for([
    [
      'two pax headers in a row, the second the one that names the path',
      [
        { path: 'package/snapshot.json', content: 'decoy' },
        { path: 'PaxHeader/x', type: 'x', content: paxRecord('path', 'package/snapshot.json') },
        { path: 'PaxHeader/x', type: 'x', content: paxRecord('mtime', '1') },
        { path: 'package/placeholder', content: 'real' },
      ],
      paxNotWritten,
    ],
    [
      'two pax headers in a row, the first with a size',
      [
        { path: 'package/snapshot.json', content: 'decoy' },
        { path: 'PaxHeader/x', type: 'x', content: paxRecord('size', '0') },
        { path: 'PaxHeader/x', type: 'x', content: paxRecord('mtime', '1') },
        { path: 'package/padding', content: hiddenEntry },
      ],
      paxNotWritten,
    ],
    [
      'a pax header with no entry after it',
      [
        { path: 'package/snapshot.json', content: 'decoy' },
        { path: 'PaxHeader/x', type: 'x', content: paxRecord('path', 'package/snapshot.json') },
      ],
      paxNotWritten,
    ],
    [
      'a pax header of a mebibyte and one byte',
      [
        { path: 'package/snapshot.json', content: 'decoy' },
        { path: 'PaxHeader/x', type: 'x', content: paxOfOneMebibytePlusOne },
        { path: 'package/placeholder', content: 'real' },
      ],
      paxNotWritten,
    ],
    [
      'a pax header over a mebibyte with a key npm does not write',
      [
        { path: 'package/snapshot.json', content: 'decoy' },
        {
          path: 'PaxHeader/x',
          type: 'x',
          content: paxRecord('comment', 'y'.repeat(mebibyte + 10)) + paxRecord('path', 'package/a'),
        },
        { path: 'package/snapshot.json', content: 'real' },
      ],
      paxNotWritten,
    ],
    [
      'a pax header with a key npm does not write',
      [
        { path: 'PaxHeader/x', type: 'x', content: paxRecord('uid', '0') },
        { path: 'package/snapshot.json', content: 'real' },
      ],
      paxNotWritten,
    ],
    [
      'a pax header with a link path',
      [
        { path: 'PaxHeader/x', type: 'x', content: paxRecord('linkpath', 'package/a') },
        { path: 'package/snapshot.json', content: 'real' },
      ],
      paxNotWritten,
    ],
    [
      'a pax header with a path twice',
      [
        {
          path: 'PaxHeader/x',
          type: 'x',
          content: paxRecord('path', 'package/a') + paxRecord('path', 'package/snapshot.json'),
        },
        { path: 'package/placeholder', content: 'real' },
      ],
      paxNotWritten,
    ],
    [
      'a pax header with a modification time that is no number',
      [
        { path: 'PaxHeader/x', type: 'x', content: paxRecord('mtime', 'yesterday') },
        { path: 'package/snapshot.json', content: 'real' },
      ],
      paxNotWritten,
    ],
    [
      'a pax header with a size that is no number',
      [
        { path: 'PaxHeader/x', type: 'x', content: paxRecord('size', 'x') },
        { path: 'package/snapshot.json', content: 'real' },
      ],
      paxNotWritten,
    ],
    [
      'a pax header with a line break in its path',
      [
        { path: 'PaxHeader/x', type: 'x', content: paxRecord('path', 'pa\nckage/snapshot.json') },
        { path: 'package/decoy', content: 'decoy' },
      ],
      paxNotWritten,
    ],
    [
      'a global pax header',
      [
        { path: 'package/snapshot.json', content: 'decoy' },
        { path: 'PaxHeader/g', type: 'g', content: paxRecord('size', '0') },
        { path: 'package/padding', content: hiddenEntry },
      ],
      entryNotWritten,
    ],
    [
      'a link path on a file',
      [
        { path: 'package/snapshot.json', content: 'decoy' },
        { path: 'package/padding', linkname: 'x', content: hiddenEntry },
      ],
      entryNotWritten,
    ],
    [
      'a folder with a body',
      [
        { path: 'package/snapshot.json', content: 'decoy' },
        { path: 'package/dist', type: '5', content: hiddenEntry },
      ],
      entryNotWritten,
    ],
    [
      'a ustar version that is not 00',
      [
        { path: 'package/snapshot.json', content: 'decoy' },
        { path: 'package/snapshot.json', prefix: 'zzz', ustar: 'ustar\x00xx', content: 'real' },
      ],
      entryNotWritten,
    ],
    [
      'a GNU magic',
      [{ path: 'package/snapshot.json', ustar: 'ustar  \x00', content: '{}' }],
      entryNotWritten,
    ],
    [
      'a header with no ustar magic',
      [{ path: 'package/snapshot.json', ustar: '', content: '{}' }],
      entryNotWritten,
    ],
    [
      'an empty path',
      [
        { path: 'package/snapshot.json', content: 'decoy' },
        { path: '', content: hiddenEntry },
      ],
      pathNotWritten,
    ],
    [
      'a file whose path ends with a slash, and a body',
      [
        { path: 'package/snapshot.json', content: 'decoy' },
        { path: 'package/dist/', content: hiddenEntry },
      ],
      pathNotWritten,
    ],
    [
      'a file named snapshot.json with a slash after it',
      [{ path: 'package/snapshot.json/', content: '{}' }],
      pathNotWritten,
    ],
    [
      'a path with a backslash',
      [{ path: 'package\\snapshot.json', content: '{}' }],
      pathNotPlainAscii,
    ],
    [
      'a path with a drive letter, package/c:snapshot.json, which npm’s tar strips',
      [
        { path: 'package/package.json', content: '{}' },
        { path: 'package/snapshot.json', content: 'decoy' },
        { path: 'package/c:snapshot.json', content: 'real' },
      ],
      pathNotPlainAscii,
    ],
    [
      'a path with a drive letter and a slash, package/c:/snapshot.json, which npm’s tar strips',
      [
        { path: 'package/package.json', content: '{}' },
        { path: 'package/snapshot.json', content: 'decoy' },
        { path: 'package/c:/snapshot.json', content: 'real' },
      ],
      pathNotPlainAscii,
    ],
    [
      'a pax path with a drive letter',
      [
        { path: 'package/snapshot.json', content: 'decoy' },
        { path: 'PaxHeader/x', type: 'x', content: paxRecord('path', 'package/c:snapshot.json') },
        { path: 'package/placeholder', content: 'real' },
      ],
      pathNotPlainAscii,
    ],
    ['a colon in a file name', [{ path: 'package/dist/a:b.js', content: '{}' }], pathNotPlainAscii],
    [
      'a path with a multibyte character',
      [
        { path: 'package/snapshot.json', content: 'decoy' },
        { path: 'package/é.txt', content: 'real' },
      ],
      pathNotPlainAscii,
    ],
    [
      'a path named by a long s, which a filesystem that folds case reads as an s',
      [
        { path: 'package/snapshot.json', content: 'decoy' },
        { path: 'package/\u017fnapshot.json', content: 'real' },
      ],
      pathNotPlainAscii,
    ],
    [
      'a ustar prefix with a multibyte character',
      [
        { path: 'package/snapshot.json', content: 'decoy' },
        { path: 'snapshot.json', prefix: 'package/é', content: 'real' },
      ],
      pathNotPlainAscii,
    ],
    [
      'a path with a control character',
      [{ path: 'package/dist/a\u0001.js', content: '{}' }],
      pathNotPlainAscii,
    ],
    [
      'a path with a DEL character',
      [{ path: 'package/dist/a\u007f.js', content: '{}' }],
      pathNotPlainAscii,
    ],
    [
      'a pax path with a multibyte character',
      [
        { path: 'package/snapshot.json', content: 'decoy' },
        {
          path: 'PaxHeader/x',
          type: 'x',
          content: paxRecordOfBytes('path', Buffer.from('package/é.txt')),
        },
        { path: 'package/placeholder', content: 'real' },
      ],
      paxBeyondAscii,
    ],
    [
      'a pax path with a multibyte character that a 16 KiB chunk of the archive splits',
      [
        { path: 'package/snapshot.json', content: 'decoy' },
        { path: 'package/filler.txt', content: Buffer.alloc(bytesBeforeSplitPax, 0x61) },
        { path: 'PaxHeader/x', type: 'x', content: splitPaxPath },
        { path: 'package/placeholder', content: 'real' },
      ],
      paxBeyondAscii,
    ],
    [
      'a pax path with a 0xff byte',
      [
        { path: 'package/snapshot.json', content: 'decoy' },
        {
          path: 'PaxHeader/x',
          type: 'x',
          content: paxRecordOfBytes(
            'path',
            Buffer.concat([Buffer.from('package/harmless'), Buffer.from([0xff])]),
          ),
        },
        { path: 'package/snapshot.json', content: 'real' },
      ],
      paxBeyondAscii,
    ],
    [
      'a pax record whose length has a leading zero, which npm’s tar drops',
      [
        { path: 'package/snapshot.json', content: 'decoy' },
        {
          path: 'PaxHeader/x',
          type: 'x',
          content: paxRecord('path', 'package/harmless.txt', '0'),
        },
        { path: 'package/snapshot.json', content: 'real' },
      ],
      paxNotWritten,
    ],
    [
      'a path with a .. segment',
      [{ path: 'package/dist/../snapshot.json', content: '{}' }],
      pathNotWritten,
    ],
    [
      'a pax path with a .. segment',
      [
        { path: 'PaxHeader/x', type: 'x', content: paxRecord('path', '../snapshot.json') },
        { path: 'package/placeholder', content: '{}' },
      ],
      pathNotWritten,
    ],
    [
      'a mode that is a base-256 number',
      [
        { path: 'package/snapshot.json', content: 'decoy' },
        { path: 'package/padding', overwrite: base256At(100), content: hiddenEntry },
      ],
      entryNotWritten,
    ],
    [
      'a modification time that is a base-256 number',
      [
        { path: 'package/snapshot.json', content: 'decoy' },
        { path: 'package/padding', overwrite: base256At(136), content: hiddenEntry },
      ],
      entryNotWritten,
    ],
    [
      'a device number that is a base-256 number',
      [
        { path: 'package/snapshot.json', content: 'decoy' },
        { path: 'package/padding', overwrite: base256At(329), content: hiddenEntry },
      ],
      entryNotWritten,
    ],
    [
      'a change time that is a base-256 number',
      [
        { path: 'package/snapshot.json', content: 'decoy' },
        { path: 'package/padding', overwrite: base256At(488), content: hiddenEntry },
      ],
      entryNotWritten,
    ],
    [
      'a name with text after its NUL',
      [
        { path: 'package/snapshot.json', content: 'decoy' },
        { path: '', overwrite: textAt(0, 'package/padding\0\nx'), content: hiddenEntry },
      ],
      entryNotWritten,
    ],
    [
      'a prefix with text after its NUL',
      [
        { path: 'package/snapshot.json', content: 'decoy' },
        { path: 'padding', overwrite: textAt(345, 'package\0\nx'), content: hiddenEntry },
      ],
      entryNotWritten,
    ],
    [
      'a checksum of eight digits, which npm’s tar reads with the type after it',
      [
        { path: 'package/snapshot.json', content: 'decoy' },
        {
          path: 'package/padding',
          checksumAs: (checksum: number) => octal(checksum, 8),
          content: hiddenEntry,
        },
      ],
      'is no tar archive',
    ],
    [
      'a pax path of digits only, which npm’s tar reads as a number',
      [
        { path: 'package/snapshot.json', content: 'decoy' },
        { path: 'PaxHeader/x', type: 'x', content: paxRecord('path', '123') },
        { path: 'package/padding', content: hiddenEntry },
      ],
      paxNotWritten,
    ],
    [
      'a path of more than 1024 segments after the first, which npm’s tar leaves out',
      [
        {
          path: 'PaxHeader/x',
          type: 'x',
          content: paxRecord('path', `package/${'./'.repeat(1024)}snapshot.json`),
        },
        { path: 'package/placeholder', content: '{}' },
      ],
      pathNotWritten,
    ],
    [
      'a folder named snapshot.json',
      [{ path: 'package/snapshot.json', type: '5' }],
      folderNamedSnapshot,
    ],
    [
      'a folder named snapshot.json, in another letter case, after the file',
      [
        { path: 'package/snapshot.json', content: '{}' },
        { path: 'package/SNAPSHOT.json/', type: '5' },
      ],
      folderNamedSnapshot,
    ],
    [
      'a file under a folder named snapshot.json',
      [
        { path: 'package/snapshot.json', content: '{}' },
        { path: 'package/snapshot.json/index.js', content: 'export {};' },
      ],
      folderNamedSnapshot,
    ],
  ] as const)('a tarball with %s fails', async ([, entries, said], { lab }) => {
    const tarball = aTarball(entries);

    const { read } = await readOrders(lab, ordersWith(aVersion('1.0.0', { tarball })));

    expect(failureIn(read)).toBe(`${ordersPackage}@1.0.0's tarball cannot be read: ${said}`);
  });

  test.for([
    ['a hard link', '1'],
    ['a symbolic link', '2'],
    ['a character device', '3'],
    ['a block device', '4'],
    ['a named pipe', '6'],
    ['a contiguous file', '7'],
    ['an old extended header', 'X'],
    ['a GNU long-name', 'L'],
    ['a GNU long link name', 'K'],
    ['an old GNU long-name', 'N'],
    ['a GNU sparse file', 'S'],
  ] as const)('a tarball with %s entry fails', async ([, type], { lab }) => {
    const tarball = aTarball([
      { path: 'package/snapshot.json', content: 'decoy' },
      { path: 'package/other', type, content: 'package/snapshot.json\0' },
      { path: 'package/snapshot.json', content: 'real' },
    ]);

    const { read } = await readOrders(lab, ordersWith(aVersion('1.0.0', { tarball })));

    expect(failureIn(read)).toBe(
      `${ordersPackage}@1.0.0's tarball cannot be read: ${entryNotWritten}`,
    );
  });
  test.for([
    ['its first folder is called anything', 'folder'],
    ['it sits behind a ustar prefix', 'prefix'],
    ['a pax header gives its path, a modification time and a size that agrees', 'pax'],
    ['a pax header of exactly a mebibyte names it', 'big-pax'],
    ['a folder entry comes before it', 'folder-entry'],
    ['its type flag is a NUL', 'nul-type'],
    ['a long ustar prefix needs the bytes where an access time would be', 'long-prefix'],
    ['an access time sits after a short ustar prefix', 'access-time'],
    ['its path has 1024 segments after the first', 'deep'],
  ] as const)('snapshot.json is found when %s', async ([, placing], { lab }) => {
    const json = canonicalTextOf(aPublishedSnapshot(orders, '1.0.0'));
    const placed = {
      folder: [{ path: 'orders-contract-1.0.0/snapshot.json', content: json }],
      prefix: [{ path: 'snapshot.json', prefix: 'package', content: json }],
      pax: [
        {
          path: 'PaxHeader/x',
          type: 'x',
          content:
            paxRecord('path', 'package/snapshot.json') +
            paxRecord('mtime', '499162500') +
            paxRecord('size', String(Buffer.byteLength(json))),
        },
        { path: 'placeholder', content: json },
      ],
      deep: [
        {
          path: 'PaxHeader/x',
          type: 'x',
          content: paxRecord('path', `package/${'./'.repeat(1023)}snapshot.json`),
        },
        { path: 'placeholder', content: json },
      ],
      'big-pax': [
        { path: 'PaxHeader/x', type: 'x', content: paxOfOneMebibyte },
        { path: 'placeholder', content: json },
      ],
      'nul-type': [{ path: 'package/snapshot.json', type: '\0', content: json }],
      'long-prefix': [{ path: 'snapshot.json', prefix: 'p'.repeat(150), content: json }],
      'access-time': [
        {
          path: 'snapshot.json',
          prefix: 'package',
          overwrite: textAt(476, '00000000000\0'),
          content: json,
        },
      ],
      'folder-entry': [
        { path: 'package/dist/', type: '5' },
        { path: 'package/snapshot.json', content: json },
      ],
    };
    const tarball = aTarball(placed[placing]);

    const { read } = await readOrders(lab, ordersWith(aVersion('1.0.0', { tarball })));

    expect(baselineIn(read).snapshot).toEqual(aPublishedSnapshot(orders, '1.0.0'));
  });

  test.for([
    [
      'a checksum written with seven digits and a NUL',
      { checksumAs: (sum: number) => `${octal(sum, 7)}\0` },
    ],
    [
      'a checksum written with six digits, a space and a NUL',
      { checksumAs: (sum: number) => `${octal(sum, 6)} \0` },
    ],
    [
      'a size written with ten digits, a space and a NUL',
      { sizeAs: (size: number) => `${octal(size, 10)} \0` },
    ],
    [
      'a size written with eleven digits and a space',
      { sizeAs: (size: number) => `${octal(size, 11)} ` },
    ],
  ] as const)('a header with %s is read', async ([, form], { lab }) => {
    const json = canonicalTextOf(aPublishedSnapshot(orders, '1.0.0'));
    const tarball = aTarball([{ path: 'package/snapshot.json', content: json, ...form }]);

    const { read } = await readOrders(lab, ordersWith(aVersion('1.0.0', { tarball })));

    expect(baselineIn(read).snapshot).toEqual(aPublishedSnapshot(orders, '1.0.0'));
  });

  test.for([
    ['npm', 'npm', { [`dist/${'f'.repeat(130)}.js`]: 'export {};' }],
    ['pnpm', 'pnpm', {}],
  ] as const)(
    'a tarball packed by %s is read, whatever the lengths of its ASCII paths',
    async ([, packer, extra], { lab }) => {
      const snapshot = aPublishedSnapshot(orders, '1.0.0');
      const tarball = aFolderPackedBy(lab, packer, {
        'package.json': JSON.stringify({ name: ordersPackage, version: '1.0.0' }),
        'snapshot.json': canonicalTextOf(snapshot),
        'dist/index.js': 'export {};',
        [`dist/${'d'.repeat(60)}/${'g'.repeat(50)}.js`]: 'export {};',
        ...extra,
      });

      const { read } = await readOrders(lab, ordersWith(aVersion('1.0.0', { tarball })));

      expect(baselineIn(read).snapshot).toEqual(snapshot);
    },
  );

  test('a tarball packed by npm with a file named in other than ASCII fails', async ({ lab }) => {
    const tarball = aFolderPackedBy(lab, 'npm', {
      'package.json': JSON.stringify({ name: ordersPackage, version: '1.0.0' }),
      'snapshot.json': canonicalTextOf(aPublishedSnapshot(orders, '1.0.0')),
      'dist/ünïcödé-ファイル.js': 'export {};',
    });

    const { read } = await readOrders(lab, ordersWith(aVersion('1.0.0', { tarball })));

    expect(failureIn(read)).toBe(
      `${ordersPackage}@1.0.0's tarball cannot be read: ${paxBeyondAscii}`,
    );
  });

  test('a snapshot.json that is no UTF-8 fails', async ({ lab }) => {
    const snapshotJson = Buffer.from([0x7b, 0xff, 0xfe, 0x7d]);

    const { read } = await readOrders(lab, ordersWith(aVersion('1.0.0', { snapshotJson })));

    expect(failureIn(read)).toBe(`${ordersPackage}@1.0.0's snapshot.json is no UTF-8 text`);
  });

  test.for([
    ['is no JSON', '{', /^@org\/contract-orders-service@1.0.0's snapshot.json is no JSON \(.+\)$/],
    [
      'is in a newer format',
      '{"format":2}',
      /^@org\/contract-orders-service@1.0.0's snapshot.json is in format 2, newer than this cf-loom reads: upgrade @cf-loom\/cli$/,
    ],
    [
      'is malformed',
      '{"format":1}',
      /^@org\/contract-orders-service@1.0.0's snapshot.json is malformed: .+/,
    ],
  ] as const)(
    'a snapshot.json that %s fails with the decoder’s reason',
    async ([, snapshotJson, said], { lab }) => {
      const { read } = await readOrders(lab, ordersWith(aVersion('1.0.0', { snapshotJson })));

      expect(failureIn(read)).toMatch(said);
    },
  );

  test('a snapshot.json whose Standard Rejection names a code it does not hold fails, naming both', async ({
    lab,
  }) => {
    const standardRejections = {
      invalidInput: 'INVALID_INPUT',
      notFound: 'NOPE',
      notImplemented: 'NOT_IMPLEMENTED',
    };
    const published = { ...aPublishedSnapshot(orders, '1.0.0'), standardRejections };
    const snapshotJson = JSON.stringify(published);

    const { read } = await readOrders(lab, ordersWith(aVersion('1.0.0', { snapshotJson })));

    expect(failureIn(read)).toBe(
      `${ordersPackage}@1.0.0's snapshot.json is malformed: standardRejections.notFound names a code the Snapshot does not hold: NOPE`,
    );
  });

  test('a failure message is the first line of npm’s summary, without its control characters', async ({
    lab,
  }) => {
    const packument = `/${ordersPackage.replace('/', '%2f')}`;
    const error = '\u001b[31mred\u001b[0m\u0007 end\nsecond line';
    const answers = { [packument]: jsonAnswer(403, { error }) };

    const { read } = await readOrders(lab, { answers });

    expect(failureIn(read)).toContain('- [31mred [0m end)');
    expect(failureIn(read)).not.toContain('second line');
    expect(failureIn(read)).not.toMatch(/\p{Cc}/u);
  });
});

function packDestinationIn(calls: readonly string[]): string {
  const [, destination] = /--pack-destination (\S+)/.exec(calls.join('\n')) ?? [];
  if (destination === undefined) {
    throw new Error(`npm pack was not called: ${calls.join('; ')}`);
  }
  return destination;
}

/** The versions of a listing that cf-loom published, lowest first. */
function publishedIn(listing: readonly Listed[]): readonly string[] {
  return listing.filter(({ byCfLoom }) => byCfLoom).map(({ version }) => version);
}

/** Reads the Baseline of a package that lists these versions, through an npm that records its calls. */
async function readListing(lab: Lab, listing: readonly Listed[]) {
  const versions = listing.map(({ version, byCfLoom }) =>
    aVersion(version, byCfLoom ? {} : { cfLoom: null }),
  );
  const registry = await lab.aRegistry(ordersWith(...versions));
  const recording = aRecordingNpm(lab);
  const npm = lab.aPlace({ userConfig: loginTo(registry), path: recording.path });
  const query = { packageName: ordersPackage, declared: orders, against: undefined };
  return { read: await baselineOf(npm, query), registry, recording };
}

const listings = everyListing().map((listing) => [listingText(listing), listing] as const);
const withBaseline = listings.filter(([, listing]) => publishedIn(listing).length > 0);
const withoutBaseline = listings.filter(([, listing]) => publishedIn(listing).length === 0);

describe.concurrent('baselineOf, among every list of up to four versions', () => {
  test.for(withBaseline)(
    'the Baseline of %s is the highest stable version cf-loom published, else its highest prerelease',
    async ([, listing], { lab }) => {
      const { read, registry, recording } = await readListing(lab, listing);

      const versions = listing.map(({ version }) => version);
      const published = publishedIn(listing);
      const stable = published.filter(isStableVersion);
      const [expected = ''] = (stable.length > 0 ? stable : published).toReversed();
      const triedFirst = versions.filter(isStableVersion).reverse();
      const triedThen = versions.filter((version) => !isStableVersion(version)).reverse();
      const tried = [...triedFirst, ...triedThen];
      expect(baselineIn(read).snapshot.version).toBe(expected);
      expect(tarballsRequested(registry)).toEqual([tarballPathOf(ordersPackage, expected)]);
      expect(versionsViewedIn(recording.calls())).toEqual(
        tried.slice(0, tried.indexOf(expected) + 1),
      );
    },
  );

  test.for(withoutBaseline)(
    '%s has no Baseline, naming the highest version and every one listed',
    async ([, listing], { lab }) => {
      const { read, registry } = await readListing(lab, listing);

      const versions = listing.map(({ version }) => version);
      const listed = { packageName: ordersPackage, versions };
      expect(read).toEqual({ kind: 'read', listing: listed, baseline: { kind: 'none-published' } });
      expect(tarballsRequested(registry)).toEqual([]);
    },
  );
});

describe('baselineOf and its temporary folder', () => {
  test.for([
    ['succeeds', ordersWith(aVersion('1.0.0')), 'read'],
    ['fails', ordersWith(aVersion('1.0.0', { snapshotJson: '{' })), 'failed'],
  ] as const)(
    'the temporary folder is made under the system’s and removed whether a read %s',
    async ([, served, kind], { lab }) => {
      const registry = await lab.aRegistry(served);
      const recording = aRecordingNpm(lab);
      const npm = lab.aPlace({ userConfig: loginTo(registry), path: recording.path });
      const tmp = lab.aFolder();
      const { TMPDIR: before } = process.env;
      setEnvironment('TMPDIR', tmp);

      const read = await baselineOf(npm, {
        packageName: ordersPackage,
        declared: orders,
        against: undefined,
      }).finally(() => setEnvironment('TMPDIR', before));

      const destination = packDestinationIn(recording.calls());
      expect(read.kind).toBe(kind);
      expect(destination.startsWith(`${tmp}${sep}`)).toBe(true);
      expect(existsSync(destination)).toBe(false);
    },
  );

  test('a temporary folder that cannot be removed does not fail a read', async ({ lab }) => {
    const registry = await lab.aRegistry(ordersWith(aVersion('1.0.0')));
    const tmp = lab.aFolder();
    const npm = lab.aPlace({ userConfig: loginTo(registry), path: aPackLockingNpm(lab, tmp) });
    const { TMPDIR: before } = process.env;
    setEnvironment('TMPDIR', tmp);

    const read = await baselineOf(npm, {
      packageName: ordersPackage,
      declared: orders,
      against: undefined,
    }).finally(() => {
      setEnvironment('TMPDIR', before);
      chmodSync(tmp, 0o755);
    });

    expect(read.kind).toBe('read');
  });

  test('a temporary folder that cannot be made fails rather than throws', async ({ lab }) => {
    const registry = await lab.aRegistry(ordersWith(aVersion('1.0.0')));
    const npm = lab.aPlace({ userConfig: loginTo(registry) });
    const { TMPDIR: before } = process.env;
    setEnvironment('TMPDIR', join(lab.aFolder(), 'nowhere'));

    const read = await baselineOf(npm, {
      packageName: ordersPackage,
      declared: orders,
      against: undefined,
    }).finally(() => setEnvironment('TMPDIR', before));

    expect(failureIn(read)).toMatch(
      /^@org\/contract-orders-service@1.0.0's tarball cannot be read: /,
    );
  });

  test('a tarball npm names but did not write fails rather than throws', async ({ lab }) => {
    const body = `case "$1" in\nview) case "$2" in *@1.0.0) echo '${viewedMetadata}';; *) echo '["1.0.0"]';; esac;;\npack) echo '[{"filename":"missing.tgz"}]';;\nesac`;
    const npm = lab.aPlace({ path: aStubNpm(lab, body) });

    const read = await baselineOf(npm, {
      packageName: ordersPackage,
      declared: orders,
      against: undefined,
    });

    expect(failureIn(read)).toMatch(
      /^@org\/contract-orders-service@1.0.0's tarball cannot be read: /,
    );
  });
});

/** What the stub npm of `aPlaceThatPrints` prints for each call `baselineOf` makes; an empty text prints nothing. */
type Prints = {
  readonly versions?: string;
  readonly tags?: string;
  readonly fields?: string;
  readonly pack?: string;
};

function aPlaceThatPrints(lab: Lab, prints: Prints) {
  const printing = (text = '') => (text === '' ? 'true' : `echo '${text}'`);
  const { versions = '["1.0.0"]', tags, fields = viewedMetadata, pack } = prints;
  const viewing = `case "$3" in versions) ${printing(versions)};; dist-tags) ${printing(tags)};; *) ${printing(fields)};; esac`;
  const body = `case "$1" in\nview) ${viewing};;\npack) ${printing(pack)};;\nesac`;
  return lab.aPlace({ path: aStubNpm(lab, body) });
}

async function readPrinted(lab: Lab, prints: Prints, against?: string) {
  const npm = aPlaceThatPrints(lab, prints);
  return await baselineOf(npm, { packageName: ordersPackage, declared: orders, against });
}

describe('baselineOf and what npm prints', () => {
  const twoVersions = `[${viewedMetadata},${viewedMetadata}]`;
  const viewing = `npm view ${ordersPackage}`;
  const viewingVersion = `npm view ${ordersPackage}@1.0.0`;

  test.for([
    ['an object', '{}'],
    ['an object of versions', '{"1.0.0":{}}'],
    ['a bare version', '"1.0.0"'],
    ['a number', '7'],
    ['null', 'null'],
    ['a list of objects', '[{"a":1},{"b":2}]'],
  ] as const)(
    'a versions print that is %s fails with what it printed',
    async ([, print], { lab }) => {
      const read = await readPrinted(lab, { versions: print });

      expect(failureIn(read)).toBe(`${viewing} printed ${print}, not a list of versions`);
    },
  );

  test('a versions print of nothing is a package with no latest dist-tag', async ({ lab }) => {
    const read = await readPrinted(lab, { versions: '' });

    expect(failureIn(read)).toBe(
      `${ordersPackage} lists no version, or has no latest dist-tag, which npm view needs to list them`,
    );
  });

  test.for([
    ['text', '"next"'],
    ['a tag that is no text', '{"next":7}'],
    ['a tag that holds an object', '{"next":{"v":"1.0.0"}}'],
    ['a list of text', '["next"]'],
    ['a list of two maps', '[{"next":"1.0.0"},{"next":"1.0.0"}]'],
    ['nothing', ''],
  ] as const)(
    'a dist-tags print of %s fails --against with what it printed',
    async ([, print], { lab }) => {
      const read = await readPrinted(lab, { tags: print }, 'next');

      const printed = print === '' ? 'nothing' : print;
      expect(failureIn(read)).toBe(
        `${viewing} dist-tags printed ${printed}, not a map of dist-tags`,
      );
    },
  );

  test.for([
    ['a map without the tag', '{}'],
    ['a map whose tag points at a version the package does not list', '{"next":"9.9.9"}'],
  ] as const)(
    'a dist-tags print of %s is a name the package does not list',
    async ([, print], { lab }) => {
      const read = await readPrinted(lab, { tags: print }, 'next');

      expect(failureIn(read)).toBe(
        `${ordersPackage} lists no version or dist-tag next: --against takes one of them`,
      );
    },
  );

  test.for([
    ['a bare version', '"1.0.0"'],
    ['an empty list', '[]'],
    ['a number', '7'],
    ['nothing', ''],
  ] as const)(
    'a print of %s for a version fails with what it printed',
    async ([, print], { lab }) => {
      const read = await readPrinted(lab, { fields: print });

      const printed = print === '' ? 'nothing' : print;
      expect(failureIn(read)).toBe(
        `${viewingVersion} printed ${printed}, not one version's fields`,
      );
    },
  );

  test('a version that npm view prints as a list of two fails with its first 60 characters', async ({
    lab,
  }) => {
    const read = await readPrinted(lab, { fields: twoVersions });

    const cut = `${twoVersions.slice(0, 60)}…`;
    expect(failureIn(read)).toBe(`${viewingVersion} printed ${cut}, not one version's fields`);
  });

  test('a print of exactly 60 characters is not cut', async ({ lab }) => {
    const print = `"${'a'.repeat(58)}"`;

    const read = await readPrinted(lab, { fields: print });

    expect(print).toHaveLength(60);
    expect(failureIn(read)).toBe(`${viewingVersion} printed ${print}, not one version's fields`);
  });

  test('a print is cut between characters, never inside an emoji', async ({ lab }) => {
    const print = `"${'😀'.repeat(59)}"`;

    const read = await readPrinted(lab, { fields: print });

    const cut = `"${'😀'.repeat(59)}…`;
    expect(failureIn(read)).toBe(`${viewingVersion} printed ${cut}, not one version's fields`);
  });

  test('a print of exactly 60 characters, emoji among them, is not cut', async ({ lab }) => {
    const print = `"${'😀'.repeat(58)}"`;

    const read = await readPrinted(lab, { fields: print });

    expect(Array.from(print)).toHaveLength(60);
    expect(failureIn(read)).toBe(`${viewingVersion} printed ${print}, not one version's fields`);
  });

  test.for([
    ['an empty object', '{}'],
    ['an empty list', '[]'],
    ['a file name', '"a.tgz"'],
    ['a number', '7'],
    ['null', 'null'],
    ['a list of numbers', '[7]'],
    ['a map of a file name', '{"p":"a.tgz"}'],
    ['a list of two reports', '[{"filename":"a.tgz"},{"filename":"b.tgz"}]'],
    ['a map of two packages', '{"a":{"filename":"a.tgz"},"b":{"filename":"b.tgz"}}'],
    ['nothing', ''],
  ] as const)(
    'npm pack printing %s fails the Baseline read with what it printed',
    async ([, print], { lab }) => {
      const read = await readPrinted(lab, { pack: print });

      const printed = print === '' ? 'nothing' : print;
      expect(failureIn(read)).toBe(
        `npm pack ${ordersPackage}@1.0.0 printed ${printed}, not the report of one packed package`,
      );
    },
  );

  test.for([
    ['a report without a file name', '[{}]'],
    ['a file name that is no text', '[{"filename":7}]'],
  ] as const)(
    'npm pack printing %s fails the Baseline read with printed no tarball',
    async ([, print], { lab }) => {
      const read = await readPrinted(lab, { pack: print });

      expect(failureIn(read)).toBe(`npm pack ${ordersPackage}@1.0.0 printed no tarball`);
    },
  );

  test.for([
    ['a number', '7', 'printed 7, not a user name'],
    ['a map', '{"username":"tester"}', 'printed {"username":"tester"}, not a user name'],
    ['an empty name', '""', 'printed no user name'],
  ] as const)(
    'npm whoami printing %s refuses the login, saying what it printed',
    async ([, print, said], { lab }) => {
      const registry = await lab.aRegistry({});
      const printing = `case "$1" in whoami) echo '${print}'; exit 0;; esac\n${developersNpm}`;
      const npm = lab.aPlace({ userConfig: loginTo(registry), path: aStubNpm(lab, printing) });

      const read = await baselineOf(npm, {
        packageName: ordersPackage,
        declared: orders,
        against: undefined,
      });

      expect(failureIn(read)).toContain(`npm has no login there it accepts (npm whoami ${said})`);
    },
  );
});

/** An npm that answers `view` with the 404 whose summary is given, and `whoami` with a user, writing the registry each `whoami` was pointed at to the log it returns. */
function aNpmThatRefuses404(lab: Lab, summary: string) {
  const folder = lab.aFolder();
  const refusal = join(folder, 'view.json');
  const log = join(folder, 'whoami.log');
  writeFileSync(refusal, JSON.stringify({ error: { code: 'E404', summary } }));
  const body = `case "$1" in\nview) cat '${refusal}'; exit 1;;\nwhoami) echo "$npm_config_registry" >> '${log}'; echo '"tester"';;\nesac`;
  const place = lab.aPlace({ path: aStubNpm(lab, body) });
  const asked = () =>
    existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean) : [];
  return { place, asked };
}

/** A seeded generator of the same sequence every run, so a failing draw can be replayed. */
function seededNext(seed: number): () => number {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

/** A name of up to `longest` characters, drawn from `alphabet`. */
function nameFrom(next: () => number, alphabet: string, longest: number): string {
  const length = Math.floor(next() * (longest + 1));
  return Array.from({ length }, () => alphabet[Math.floor(next() * alphabet.length)]).join('');
}

/** What npm could print for `name`: runs of its characters, drawn at random, each replaced by one mark. */
function redactedPrintOf(next: () => number, name: string): string {
  let printed = '';
  for (let at = 0; at < name.length; ) {
    const hidden = next() < 0.3 ? 1 + Math.floor(next() * (name.length - at)) : 0;
    printed += hidden === 0 ? name[at] : '***';
    at += Math.max(hidden, 1);
  }
  return printed;
}

/** `name` with one character dropped, one added or one changed: a name close to it that is not it. */
function nearlyNamed(next: () => number, name: string): string {
  const at = Math.floor(next() * (name.length + 1));
  const character = nameFrom(next, 'ab', 1) || 'a';
  const kind = Math.floor(next() * 3);
  if (kind === 0) {
    return name.slice(0, at) + name.slice(at + 1);
  }
  return kind === 1
    ? name.slice(0, at) + character + name.slice(at)
    : name.slice(0, at) + character + name.slice(at + 1);
}

/** The oracle: a regular expression that reads each mark as one or more characters. */
function couldHide(printed: string, name: string): boolean {
  const parts = printed.split('***').map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`^${parts.join('.+')}$`, 's').test(name);
}

describe.concurrent('baselineOf and the 404 npm prints', () => {
  const scoped = '@org%2fcontract-orders-service';

  test.for([
    [
      'a one-word reason phrase',
      `Gone - GET http://registry.test/${scoped}`,
      'http://registry.test/',
    ],
    [
      'a reason phrase of several words',
      `Package Is Not Here - GET http://registry.test/${scoped}`,
      'http://registry.test/',
    ],
    [
      'a detail that names a second URL with the package’s path',
      `Not Found - GET http://first.test/${scoped} - GET http://second.test/${scoped}`,
      'http://first.test/',
    ],
    [
      'a redirect target',
      `Not Found - GET http://other.test/proj/${scoped} - Not found`,
      'http://other.test/proj/',
    ],
  ] as const)(
    'a 404 summary with %s is settled on the URL after its first GET',
    async ([, summary, registry], { lab }) => {
      const { place, asked } = aNpmThatRefuses404(lab, summary);

      const read = await baselineOf(place, {
        packageName: ordersPackage,
        declared: orders,
        against: undefined,
      });

      expect(read).toMatchObject({
        baseline: { kind: 'unknown-package', registry, username: 'tester' },
      });
      expect(asked()).toEqual([registry]);
    },
  );

  test.for([
    ['no GET', 'Not Found'],
    [
      'a URL whose last segment is another name',
      'Not Found - GET http://registry.test/@org%2fother',
    ],
    [
      'a URL whose last segment has a malformed % escape',
      'Not Found - GET http://registry.test/%E0%A4%A',
    ],
  ] as const)(
    'a 404 summary with %s fails, naming no registry, and npm whoami is not asked',
    async ([, summary], { lab }) => {
      const { place, asked } = aNpmThatRefuses404(lab, summary);

      const read = await baselineOf(place, {
        packageName: ordersPackage,
        declared: orders,
        against: undefined,
      });

      expect(failureIn(read)).toBe(`npm view ${ordersPackage}'s 404 names no registry: ${summary}`);
      expect(asked()).toEqual([]);
    },
  );

  test('a 404 summary whose URL holds a redacted UUID fails, naming it, and npm whoami is not asked', async ({
    lab,
  }) => {
    const url = `http://registry.test/***/${scoped}`;
    const { place, asked } = aNpmThatRefuses404(lab, `Not Found - GET ${url}`);

    const read = await baselineOf(place, {
      packageName: ordersPackage,
      declared: orders,
      against: undefined,
    });

    const redacted = `npm redacted part of the registry URL (${url})`;
    expect(failureIn(read)).toBe(
      `npm view ${ordersPackage} failed: ${redacted}, so cf-loom cannot name the registry to ask npm whoami`,
    );
    expect(asked()).toEqual([]);
  });

  const secret = 'abcdefghijabcdefghijabcdefghijabcdef';
  const uuid = '123e4567-e89b-12d3-a456-426614174000';
  const aDefinitions = { kind: 'definitions', name: 'defs' } as const;

  test.for([
    ['an unscoped token', `npm_${secret}`, 'npm_***'],
    ['an unscoped name ending in a UUID', `pkg-${uuid}`, 'pkg-***'],
    ['an unscoped UUID', uuid, '***'],
    ['an unscoped token followed by more text', `npm_${secret}-tail`, 'npm_***-tail'],
    ['a scoped name ending in a token', `@org/x-npm_${secret}`, '@org%2fx-npm_***'],
    ['a scoped name ending in a UUID', `@org/a-${uuid}`, '@org%2fa-***'],
    ['a scope that is a token', `@npm_${secret}/x`, '@npm_***%2fx'],
  ] as const)(
    'a 404 for %s, which npm prints redacted, is settled on the registry that answered',
    async ([, packageName, printed], { lab }) => {
      const summary = `Not Found - GET http://registry.test/proj/${printed} - Not found`;
      const { place, asked } = aNpmThatRefuses404(lab, summary);

      const read = await baselineOf(place, {
        packageName,
        declared: aDefinitions,
        against: undefined,
      });

      const registry = 'http://registry.test/proj/';
      expect(read).toMatchObject({
        baseline: { kind: 'unknown-package', registry, username: 'tester' },
      });
      expect(asked()).toEqual([registry]);
    },
  );

  test.for([
    ['a token with nothing before the mark', 'npm_***'],
    ['another scoped name', '@org%2fother-***'],
  ] as const)(
    'a 404 whose last segment is %s, which cannot be npm’s print of the package, names no registry',
    async ([, printed], { lab }) => {
      const summary = `Not Found - GET http://registry.test/${printed}`;
      const { place, asked } = aNpmThatRefuses404(lab, summary);

      const read = await baselineOf(place, {
        packageName: ordersPackage,
        declared: orders,
        against: undefined,
      });

      expect(failureIn(read)).toBe(`npm view ${ordersPackage}'s 404 names no registry: ${summary}`);
      expect(asked()).toEqual([]);
    },
  );

  test('a 404 whose registry part and package name are both redacted fails naming the registry', async ({
    lab,
  }) => {
    const packageName = `npm_${secret}`;
    const url = 'http://registry.test/***/npm_***';
    const { place, asked } = aNpmThatRefuses404(lab, `Not Found - GET ${url}`);

    const read = await baselineOf(place, {
      packageName,
      declared: aDefinitions,
      against: undefined,
    });

    const redacted = `npm redacted part of the registry URL (${url})`;
    expect(failureIn(read)).toBe(
      `npm view ${packageName} failed: ${redacted}, so cf-loom cannot name the registry to ask npm whoami`,
    );
    expect(asked()).toEqual([]);
  });

  test('a 404 whose last segment holds a hundred marks and a character the name lacks names no registry', async ({
    lab,
  }) => {
    const packageName = 'a'.repeat(200);
    const summary = `Not Found - GET http://registry.test/${'***'.repeat(100)}z`;
    const { place, asked } = aNpmThatRefuses404(lab, summary);

    const read = await baselineOf(place, {
      packageName,
      declared: aDefinitions,
      against: undefined,
    });

    expect(failureIn(read)).toBe(`npm view ${packageName}'s 404 names no registry: ${summary}`);
    expect(asked()).toEqual([]);
  });

  test('a 404’s last segment is read as a print of the package exactly when each mark can hide one or more characters', async ({
    lab,
  }) => {
    const next = seededNext(635);
    const registry = 'http://registry.test/';
    const drawn: { packageName: string; segment: string }[] = [];
    for (let draw = 0; draw < 240; draw += 1) {
      const packageName = `a${nameFrom(next, 'ab', 7)}`;
      const segments = [
        redactedPrintOf(next, packageName),
        redactedPrintOf(next, nearlyNamed(next, packageName)),
        nameFrom(next, 'ab*', 9),
      ];
      drawn.push({ packageName, segment: segments[draw % 3] ?? '' });
    }

    const settled: boolean[] = [];
    for (const { packageName, segment } of drawn) {
      const { place } = aNpmThatRefuses404(lab, `Not Found - GET ${registry}${segment}`);
      const read = await baselineOf(place, {
        packageName,
        declared: aDefinitions,
        against: undefined,
      });
      settled.push(read.kind === 'read');
    }

    const expected = drawn.map(({ packageName, segment }) => couldHide(segment, packageName));
    expect(expected).toContain(true);
    expect(expected).toContain(false);
    expect(settled).toEqual(expected);
  });
});
