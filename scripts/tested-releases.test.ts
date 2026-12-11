import { readFileSync } from 'node:fs';
import { glob } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse, stringify } from 'yaml';
import { classesOf, type Leg, legsOfCi, releaseOf, type ToolKey, toolKeys } from './ci-legs.ts';

const root = join(import.meta.dirname, '..');

/**
 * How each tool cf-loom promises a range of widens a release CI runs it on into the releases its
 * maintainers call compatible with it: a caret for npm and Node, which follow semver, and a tilde
 * for TypeScript, whose minors may break.
 */
const widenings: Readonly<Record<ToolKey | 'typescript', '^' | '~'>> = {
  node: '^',
  npm: '^',
  typescript: '~',
};

type Tool = keyof typeof widenings;

/** Whether `release` is one exact release, `<major>.<minor>.<patch>`, which CI installs as it is and a range can widen. */
function isExactRelease(release: unknown): release is string {
  return typeof release === 'string' && /^\d+\.\d+\.\d+$/.test(release);
}

/** Compares two releases number by number, so that `24.16.0` follows `24.9.0`, which text would not. */
function byRelease(left: string, right: string): number {
  const [leftMajor = 0, leftMinor = 0, leftPatch = 0] = left.split('.').map(Number);
  const [rightMajor = 0, rightMinor = 0, rightPatch = 0] = right.split('.').map(Number);
  return leftMajor - rightMajor || leftMinor - rightMinor || leftPatch - rightPatch;
}

/** The range cf-loom promises for `tool` when CI runs it on `releases`, distinct and exact: each release widened, joined by ` || ` in ascending order of the releases. */
function promisedRange(tool: Tool, releases: readonly string[]): string {
  return [...releases]
    .sort(byRelease)
    .map((release) => `${widenings[tool]}${release}`)
    .join(' || ');
}

/** What the repository says about the releases it supports, as it holds it: one text for each statement, and each package's manifest by its path. */
type Statements = {
  readonly workflow: string;
  readonly nodeVersion: string;
  readonly workspace: string;
  readonly manifests: Readonly<
    Record<string, { readonly engines?: { readonly node?: string; readonly npm?: string } }>
  >;
  readonly readme: string;
  readonly cliReadme: string;
};

/** The releases of `tool` the legs of CI name, one for each leg that names one. */
function releasesOf(legs: readonly Leg[], tool: ToolKey): unknown[] {
  const releases: unknown[] = [];
  for (const leg of legs) {
    const release = releaseOf(leg, tool);
    if (release !== undefined) {
      releases.push(release);
    }
  }
  return releases;
}

/** What the repository says about the releases of one tool: where it declares the range, which only some tools read, and which documents quote it. */
type ToolStatements = {
  readonly tool: Tool;
  readonly releases: readonly unknown[];
  readonly declared: Readonly<Record<string, string | undefined>>;
  readonly documents: Readonly<Record<string, string>>;
};

/**
 * What differs between the range CI's releases of a tool give and what the repository says: each
 * release is one exact release, each declaration is that range, and each document quotes it in
 * backticks.
 */
function rangeProblems({ tool, releases, declared, documents }: ToolStatements): string[] {
  if (releases.length === 0) {
    return [`no leg of ci.yml names a release of ${tool}`];
  }
  const distinct = [...new Set(releases)];
  const exact = distinct.filter(isExactRelease);
  if (exact.length !== distinct.length) {
    return distinct
      .filter((release) => !isExactRelease(release))
      .map((release) => `\`${String(release)}\` is not one exact release of ${tool}`);
  }
  const range = promisedRange(tool, exact);
  const problems: string[] = [];
  for (const [place, said] of Object.entries(declared)) {
    if (said !== range) {
      const found = said === undefined ? 'absent' : `\`${said}\``;
      problems.push(`${place} is ${found}, but CI tests ${tool} \`${range}\``);
    }
  }
  for (const [name, text] of Object.entries(documents)) {
    if (!text.includes(`\`${range}\``)) {
      problems.push(`${name} does not quote \`${range}\``);
    }
  }
  return problems;
}

/** What differs between the Node releases CI tests, `engines.node` of every package and the range the README quotes. */
function nodeProblems({ workflow, manifests, readme }: Statements): string[] {
  const declared = Object.fromEntries(
    Object.entries(manifests).map(([path, { engines }]) => [
      `engines.node of ${path}`,
      engines?.node,
    ]),
  );
  return rangeProblems({
    tool: 'node',
    releases: releasesOf(legsOfCi(workflow), 'node'),
    declared,
    documents: { 'README.md': readme },
  });
}

/** What differs between the npm releases the `cli-npm` job tests, `engines.npm` of the CLI and the range the CLI README quotes. */
function npmProblems({ workflow, manifests, cliReadme }: Statements): string[] {
  const declared = {
    'engines.npm of packages/cli/package.json':
      manifests['packages/cli/package.json']?.engines?.npm,
  };
  return rangeProblems({
    tool: 'npm',
    releases: releasesOf(
      legsOfCi(workflow).filter(({ job }) => job === 'cli-npm'),
      'npm',
    ),
    declared,
    documents: { 'packages/cli/README.md': cliReadme },
  });
}

/** What differs between the TypeScript release of the catalog and the range the README quotes. */
function typescriptProblems({ workspace, readme }: Statements): string[] {
  const release: unknown = parse(workspace).catalog?.typescript;
  return rangeProblems({
    tool: 'typescript',
    releases: [release],
    declared: {},
    documents: { 'README.md': readme },
  });
}

/**
 * What is wrong with where CI runs: a leg that names no Node release, and a class that does not run
 * on each Node release the legs name with each release of every other tool it names.
 */
function nodeCoverageProblems(legs: readonly Leg[]): string[] {
  const problems: string[] = [];
  for (const leg of legs) {
    if (releaseOf(leg, 'node') === undefined) {
      problems.push(`a leg of ${leg.job} names no node release: ${JSON.stringify(leg.matrix)}`);
    }
  }
  const nodes = [...new Set(releasesOf(legs, 'node'))];
  for (const [name, group] of classesOf(legs)) {
    const missing = combinationsMissedBy(group, nodes);
    if (missing.length > 0) {
      problems.push(`the legs of ${name} do not run on ${missing.join(', ')}`);
    }
  }
  return problems;
}

/** The combinations of releases a class does not run on, each as `node <release> with <tool> <release>`: every Node release of `nodes` with each release of every other tool the class names. */
function combinationsMissedBy(group: readonly Leg[], nodes: readonly unknown[]): string[] {
  const others = toolKeys.filter((tool) => tool !== 'node' && releasesOf(group, tool).length > 0);
  const tools: ToolKey[] = ['node', ...others];
  let wanted: unknown[][] = nodes.map((node) => [node]);
  for (const tool of others) {
    const releases = [...new Set(releasesOf(group, tool))];
    wanted = wanted.flatMap((combination) => releases.map((release) => [...combination, release]));
  }
  const ran = new Set(
    group.map((leg) => JSON.stringify(tools.map((tool) => releaseOf(leg, tool)))),
  );
  const missed = wanted.filter((combination) => !ran.has(JSON.stringify(combination)));
  return missed.map((combination) =>
    combination.map((release, index) => `${tools[index]} ${String(release)}`).join(' with '),
  );
}

/** What is wrong with the Node the repository develops, builds and releases with: it is not one of the releases CI tests. */
function repositoryNodeProblems({ workflow, nodeVersion }: Statements): string[] {
  const releases = releasesOf(legsOfCi(workflow), 'node');
  const own = nodeVersion.trim();
  return releases.includes(own)
    ? []
    : [`.node-version is \`${own}\`, which no leg of ci.yml runs on`];
}

/** The statements the repository holds, read from its files. */
async function repositoryStatements(): Promise<Statements> {
  const read = (path: string) => readFileSync(join(root, path), 'utf8');
  const paths: string[] = [];
  for await (const path of glob('packages/*/package.json', { cwd: root })) {
    paths.push(path);
  }
  return {
    workflow: read('.github/workflows/ci.yml'),
    nodeVersion: read('.node-version'),
    workspace: read('pnpm-workspace.yaml'),
    manifests: Object.fromEntries(paths.sort().map((path) => [path, JSON.parse(read(path))])),
    readme: read('README.md'),
    cliReadme: read('packages/cli/README.md'),
  };
}

const nodeRange = '^24.16.0 || ^26.13.0';
const npmRange = '^11.13.0 || ^12.2.1';

/**
 * A workflow of the shape of CI's: a `check` job with the matrix lines given and a `cli-npm` job
 * with the matrix lines given, by default one over `nodes` and `npms`.
 */
const aWorkflow = ({
  checkMatrix = ['memory: [light]', 'node: [24.16.0, 26.13.0]'],
  checkSteps = ["- run: pnpm vitest run --project '!@cf-loom/cli'"],
  nodes = ['24.16.0', '26.13.0'],
  npms = ['11.13.0', '12.2.1'],
  cliNpmMatrix = [
    `node: [${nodes.join(', ')}]`,
    'npm:',
    ...npms.flatMap((version) => [`  - version: ${version}`, '    sha256: PENDING']),
  ],
}: {
  readonly checkMatrix?: readonly string[];
  readonly checkSteps?: readonly string[];
  readonly nodes?: readonly string[];
  readonly npms?: readonly string[];
  readonly cliNpmMatrix?: readonly string[];
} = {}) =>
  [
    'jobs:',
    '  check:',
    '    strategy:',
    '      matrix:',
    ...checkMatrix.map((line) => `        ${line}`),
    '    steps:',
    ...checkSteps.map((line) => `      ${line}`),
    '  cli-npm:',
    '    strategy:',
    '      matrix:',
    ...cliNpmMatrix.map((line) => `        ${line}`),
    '    steps:',
    '      - run: node node_modules/vitest/vitest.mjs run --project @cf-loom/cli',
    '',
  ].join('\n');

/** The statements of a repository in agreement, with the ones given changed. */
const aRepository = (changes: Partial<Statements> = {}): Statements => ({
  workflow: aWorkflow(),
  nodeVersion: '24.16.0\n',
  workspace: 'catalog:\n  typescript: 7.0.2\n',
  manifests: {
    'packages/cli/package.json': { engines: { node: nodeRange, npm: npmRange } },
    'packages/contract/package.json': { engines: { node: nodeRange } },
  },
  readme: `Run on Node in \`${nodeRange}\`. Use TypeScript \`~7.0.2\`.`,
  cliReadme: `cf-loom reads and publishes through an npm in \`${npmRange}\`, as declared.`,
  ...changes,
});

/** A leg of the coverage pool, as the generator's tuple: its job, its memory class if any, its Node release, its npm release if any, and its shard if any. */
type PoolLeg = {
  readonly job: 'check' | 'cli-npm';
  readonly memory?: 'light' | 'growth';
  readonly node: string;
  readonly npm?: string;
  readonly shard?: string;
};

/** Every subset of `items`. */
function subsetsOf<T>(items: readonly T[]): T[][] {
  const subsets: T[][] = [[]];
  for (const item of items) {
    for (const subset of [...subsets]) {
      subsets.push([...subset, item]);
    }
  }
  return subsets;
}

/** The legs of three classes as CI writes them: light on two Node releases, growth on two Node releases in two shards, cli-npm on two Node releases with two npm releases. */
function poolOfClasses(): PoolLeg[][] {
  const nodes = ['24.16.0', '26.15.0'];
  const light = nodes.map((node): PoolLeg => ({ job: 'check', memory: 'light', node }));
  const growth = nodes.flatMap((node) =>
    ['1/2', '2/2'].map((shard): PoolLeg => ({ job: 'check', memory: 'growth', node, shard })),
  );
  const cliNpm = nodes.flatMap((node) =>
    ['11.13.0', '12.2.1'].map((npm): PoolLeg => ({ job: 'cli-npm', node, npm })),
  );
  return [light, growth, cliNpm];
}

/** How the pool writes a release of a tool: as it is, or as a mapping with its `version`, as ci.yml writes npm. */
type ReleaseShape = 'plain' | 'mapping';

/** A release written in `shape`. */
function writtenAs(release: string, shape: ReleaseShape): unknown {
  return shape === 'plain' ? release : { version: release, sha256: 'aa' };
}

/** A workflow whose two jobs hold `legs`, with each Node release and npm release written in the shape given, and the steps of ci.yml. */
function workflowOfPool(
  legs: readonly PoolLeg[],
  shapes: { readonly node: ReleaseShape; readonly npm: ReleaseShape },
): string {
  const entryOf = ({ job: _, node, npm, ...kept }: PoolLeg) => ({
    ...kept,
    node: writtenAs(node, shapes.node),
    ...(npm === undefined ? {} : { npm: writtenAs(npm, shapes.npm) }),
  });
  const include = (job: PoolLeg['job']) => legs.filter((leg) => leg.job === job).map(entryOf);
  const check = {
    strategy: { matrix: { include: include('check') } },
    steps: [
      { if: "matrix.memory == 'light'", run: "pnpm vitest run --project '!*-growth'" },
      {
        if: "matrix.memory == 'growth'",
        run: `pnpm vitest run --project '*-growth' --shard='\${{ matrix.shard }}'`,
      },
    ],
  };
  const cliNpm = {
    strategy: { matrix: { include: include('cli-npm') } },
    steps: [{ run: 'node node_modules/vitest/vitest.mjs run --project @cf-loom/cli' }],
  };
  return stringify({ jobs: { check, 'cli-npm': cliNpm } }, { aliasDuplicateObjects: false });
}

/** The oracle: whether each class that `legs` hold runs every Node release named anywhere in them with each npm release the class names. */
function coversEveryRelease(classes: readonly (readonly PoolLeg[])[]): boolean {
  const nodes = new Set(classes.flat().map(({ node }) => node));
  return classes.every((legs) => {
    const npms = [...new Set(legs.map(({ npm }) => npm))];
    return (
      legs.length === 0 ||
      [...nodes].every((node) =>
        npms.every((npm) => legs.some((leg) => leg.node === node && leg.npm === npm)),
      )
    );
  });
}

/** Every subset of the pool's legs, as the legs each class holds. */
function subsetsOfPool(): PoolLeg[][][] {
  let subsets: PoolLeg[][][] = [[]];
  for (const legsOfClass of poolOfClasses()) {
    subsets = subsets.flatMap((classes) =>
      subsetsOf(legsOfClass).map((legs) => [...classes, legs]),
    );
  }
  return subsets;
}

/** How the coverage check judges every subset of the pool, written in `shapes`: how many pass, and the first that the oracle judges otherwise. */
function coverageAgainstOracle(shapes: {
  readonly node: ReleaseShape;
  readonly npm: ReleaseShape;
}): {
  passing: number;
  mismatches: string[];
} {
  let passing = 0;
  const mismatches: string[] = [];
  for (const classes of subsetsOfPool()) {
    const workflow = workflowOfPool(classes.flat(), shapes);
    const passes = nodeCoverageProblems(legsOfCi(workflow)).length === 0;
    passing += passes ? 1 : 0;
    if (passes !== coversEveryRelease(classes) && mismatches.length < 3) {
      mismatches.push(JSON.stringify(classes));
    }
  }
  return { passing, mismatches };
}

describe('the Node releases cf-loom supports', () => {
  it("the Node releases CI tests are the ones every package's engines.node declares and the README quotes", async () => {
    const statements = await repositoryStatements();

    const problems = nodeProblems(statements);

    expect(problems).toEqual([]);
  });

  it("every class of CI's legs runs on each Node release CI tests with each release of its other tools", async () => {
    const { workflow } = await repositoryStatements();

    const problems = nodeCoverageProblems(legsOfCi(workflow));

    expect(problems).toEqual([]);
  });

  it("the repository's own Node is one of the Node releases CI tests", async () => {
    const statements = await repositoryStatements();

    const problems = repositoryNodeProblems(statements);

    expect(problems).toEqual([]);
  });

  it('is in agreement when each statement names the releases of the matrix', () => {
    const repository = aRepository();

    const problems = [
      ...nodeProblems(repository),
      ...nodeCoverageProblems(legsOfCi(repository.workflow)),
      ...repositoryNodeProblems(repository),
    ];

    expect(problems).toEqual([]);
  });

  it('a class that misses a Node release fails', () => {
    const workflow = aWorkflow({ checkMatrix: ['memory: [light]', 'node: [24.16.0]'] });

    const problems = nodeCoverageProblems(legsOfCi(workflow));

    expect(problems).toEqual(['the legs of check {"memory":"light"} do not run on node 26.13.0']);
  });

  it('an engines.node that admits a release CI does not test fails', () => {
    const repository = aRepository({
      manifests: {
        'packages/cli/package.json': { engines: { node: `${nodeRange} || ^28.0.0` } },
      },
    });

    const problems = nodeProblems(repository);

    expect(problems).toEqual([
      'engines.node of packages/cli/package.json is `^24.16.0 || ^26.13.0 || ^28.0.0`, but CI tests node `^24.16.0 || ^26.13.0`',
    ]);
  });

  it("one package's engines.node that differs from the others fails", () => {
    const repository = aRepository({
      manifests: {
        'packages/cli/package.json': { engines: { node: nodeRange } },
        'packages/contract/package.json': { engines: { node: '>=24' } },
      },
    });

    const problems = nodeProblems(repository);

    expect(problems).toEqual([
      'engines.node of packages/contract/package.json is `>=24`, but CI tests node `^24.16.0 || ^26.13.0`',
    ]);
  });

  it('a package with no engines fails', () => {
    const repository = aRepository({
      manifests: {
        'packages/cli/package.json': { engines: { node: nodeRange } },
        'packages/server/package.json': {},
      },
    });

    const problems = nodeProblems(repository);

    expect(problems).toEqual([
      'engines.node of packages/server/package.json is absent, but CI tests node `^24.16.0 || ^26.13.0`',
    ]);
  });

  it('a README quoting another Node range fails', () => {
    const repository = aRepository({ readme: 'Run on Node in `^24.16.0 || ^26.0.0`.' });

    const problems = nodeProblems(repository);

    expect(problems).toEqual(['README.md does not quote `^24.16.0 || ^26.13.0`']);
  });

  it('the Node range is in ascending numeric order of the releases, whatever order the matrix lists them in', () => {
    const range = '^24.9.0 || ^24.16.0 || ^26.13.0';
    const nodes = ['26.13.0', '24.9.0', '24.16.0'];
    const repository = aRepository({
      workflow: aWorkflow({
        checkMatrix: ['memory: [light]', `node: [${nodes.join(', ')}]`],
        nodes,
      }),
      manifests: { 'packages/contract/package.json': { engines: { node: range } } },
      readme: `Run on Node in \`${range}\`.`,
    });

    const problems = nodeProblems(repository);

    expect(problems).toEqual([]);
  });

  it('an include leg without a Node release fails', () => {
    const workflow = aWorkflow({
      checkMatrix: [
        'memory: [light]',
        'node: [24.16.0, 26.13.0]',
        'include:',
        '  - memory: growth',
        '    shard: 1/2',
      ],
      checkSteps: [
        "- if: matrix.memory == 'light'",
        "  run: pnpm vitest run --project '!*-growth' --project '!@cf-loom/cli'",
        "- if: matrix.memory == 'growth'",
        `  run: pnpm vitest run --project '*-growth' --shard='\${{ matrix.shard }}'`,
      ],
    });

    const problems = nodeCoverageProblems(legsOfCi(workflow));

    expect(problems).toEqual([
      'a leg of check names no node release: {"memory":"growth","shard":"1/2"}',
      'the legs of check {"memory":"growth"} do not run on node 24.16.0, node 26.13.0',
    ]);
  });

  it('a Node release that is not one exact release fails, and never throws', () => {
    const nodes = ['24.16.0', '26'];
    const repository = aRepository({
      workflow: aWorkflow({ checkMatrix: ['memory: [light]', 'node: [24.16.0, 26]'], nodes }),
      manifests: { 'packages/contract/package.json': { engines: { node: '^24.16.0 || ^26' } } },
      readme: 'Run on Node in `^24.16.0 || ^26`.',
    });

    const problems = [
      ...nodeProblems(repository),
      ...nodeCoverageProblems(legsOfCi(repository.workflow)),
    ];

    expect(problems).toEqual(['`26` is not one exact release of node']);
  });

  it('a Node release that is a prerelease, 26.0.0-rc.1, is not one exact release', () => {
    const nodes = ['24.16.0', '26.0.0-rc.1'];
    const range = '^24.16.0 || ^26.0.0-rc.1';
    const repository = aRepository({
      workflow: aWorkflow({
        checkMatrix: ['memory: [light]', `node: [${nodes.join(', ')}]`],
        nodes,
      }),
      manifests: { 'packages/contract/package.json': { engines: { node: range } } },
      readme: `Run on Node in \`${range}\`.`,
    });

    const problems = nodeProblems(repository);

    expect(problems).toEqual(['`26.0.0-rc.1` is not one exact release of node']);
  });

  it('a class that runs a Node release with one npm release but not with another fails', () => {
    const workflow = aWorkflow({
      cliNpmMatrix: [
        'include:',
        '  - node: 24.16.0',
        '    npm: 11.13.0',
        '  - node: 24.16.0',
        '    npm: 12.2.1',
        '  - node: 26.13.0',
        '    npm: 12.2.1',
      ],
    });

    const problems = nodeCoverageProblems(legsOfCi(workflow));

    expect(problems).toEqual(['the legs of cli-npm do not run on node 26.13.0 with npm 11.13.0']);
  });

  it('a Node release written as a mapping is read by its version, in the range and in the coverage check', () => {
    const nodeMappings = [
      'node:',
      '  - version: 24.16.0',
      '    sha256: aa',
      '  - version: 26.13.0',
      '    sha256: bb',
    ];
    const repository = aRepository({
      workflow: aWorkflow({
        checkMatrix: ['memory: [light]', ...nodeMappings],
        cliNpmMatrix: [...nodeMappings, 'npm: [11.13.0, 12.2.1]'],
      }),
    });

    const problems = [
      ...nodeProblems(repository),
      ...nodeCoverageProblems(legsOfCi(repository.workflow)),
    ];

    expect(problems).toEqual([]);
  });

  it('a leg that misses a tool its class names passes: a cli-npm leg with no npm beside legs that have one', () => {
    const workflow = aWorkflow({
      cliNpmMatrix: [
        'include:',
        '  - node: 24.16.0',
        '    npm: 12.2.1',
        '  - node: 26.13.0',
        '    npm: 12.2.1',
        '  - node: 26.13.0',
      ],
    });

    const problems = nodeCoverageProblems(legsOfCi(workflow));

    expect(problems).toEqual([]);
  });

  it("a class runs on every Node release with each release of its other tools exactly when the generator built it so, over every subset of three classes' legs, with node and npm written plain and as mappings", () => {
    const shapes: ReleaseShape[] = ['plain', 'mapping'];

    const judged = shapes.flatMap((node) =>
      shapes.map((npm) => ({ node, npm, ...coverageAgainstOracle({ node, npm }) })),
    );

    expect(judged).toEqual([
      { node: 'plain', npm: 'plain', passing: 142, mismatches: [] },
      { node: 'plain', npm: 'mapping', passing: 142, mismatches: [] },
      { node: 'mapping', npm: 'plain', passing: 142, mismatches: [] },
      { node: 'mapping', npm: 'mapping', passing: 142, mismatches: [] },
    ]);
  });

  it('a .node-version that is not among the Node releases CI tests fails', () => {
    const repository = aRepository({ nodeVersion: '24.15.0\n' });

    const problems = repositoryNodeProblems(repository);

    expect(problems).toEqual(['.node-version is `24.15.0`, which no leg of ci.yml runs on']);
  });
});

describe('the TypeScript release cf-loom supports', () => {
  it("the TypeScript release the README promises is a tilde at the catalog's TypeScript", async () => {
    const statements = await repositoryStatements();

    const problems = typescriptProblems(statements);

    expect(problems).toEqual([]);
  });

  it('a README quoting another TypeScript release than the catalog fails', () => {
    const repository = aRepository({ workspace: 'catalog:\n  typescript: 7.1.0\n' });

    const problems = typescriptProblems(repository);

    expect(problems).toEqual(['README.md does not quote `~7.1.0`']);
  });

  it('a catalog TypeScript that is a range fails', () => {
    const repository = aRepository({ workspace: 'catalog:\n  typescript: ^7.0.2\n' });

    const problems = typescriptProblems(repository);

    expect(problems).toEqual(['`^7.0.2` is not one exact release of typescript']);
  });
});

describe('the npm releases the CLI supports', () => {
  it('the npm releases CI tests are the ones engines.npm declares and the CLI README quotes', async () => {
    const statements = await repositoryStatements();

    const problems = npmProblems(statements);

    expect(problems).toEqual([]);
  });

  it('is in agreement when each statement names the releases of the matrix', () => {
    const repository = aRepository();

    const problems = npmProblems(repository);

    expect(problems).toEqual([]);
  });

  it('a matrix without one of the releases fails', () => {
    const repository = aRepository({ workflow: aWorkflow({ npms: ['12.2.1'] }) });

    const problems = npmProblems(repository);

    expect(problems).toEqual([
      'engines.npm of packages/cli/package.json is `^11.13.0 || ^12.2.1`, but CI tests npm `^12.2.1`',
      'packages/cli/README.md does not quote `^12.2.1`',
    ]);
  });

  it('an engines.npm that admits a release CI does not test fails', () => {
    const repository = aRepository({
      manifests: {
        'packages/cli/package.json': { engines: { npm: `${npmRange} || ^13.0.0` } },
      },
    });

    const problems = npmProblems(repository);

    expect(problems).toEqual([
      'engines.npm of packages/cli/package.json is `^11.13.0 || ^12.2.1 || ^13.0.0`, but CI tests npm `^11.13.0 || ^12.2.1`',
    ]);
  });

  it('a README quoting another range fails', () => {
    const repository = aRepository({
      cliReadme: 'an npm in `^11.13.0 || ^12.0.0`, as declared.',
    });

    const problems = npmProblems(repository);

    expect(problems).toEqual(['packages/cli/README.md does not quote `^11.13.0 || ^12.2.1`']);
  });

  it("the npm releases are read from the cli-npm matrix's npm values, so a version under its node is not one", () => {
    const repository = aRepository({
      workflow: aWorkflow({
        cliNpmMatrix: [
          'node:',
          '  - version: 24.16.0',
          '  - version: 28.0.0',
          'npm:',
          '  - version: 11.13.0',
          '  - version: 12.2.1',
        ],
      }),
    });

    const problems = npmProblems(repository);

    expect(problems).toEqual([]);
  });

  it('the npm releases are read from the cli-npm job only, so an npm of another job is not one', () => {
    const repository = aRepository({
      workflow: aWorkflow({
        checkMatrix: ['memory: [light]', 'node: [24.16.0, 26.13.0]', 'npm: [13.0.0]'],
      }),
    });

    const problems = npmProblems(repository);

    expect(problems).toEqual([]);
  });

  it('npm releases listed as plain values are read as releases', () => {
    const repository = aRepository({
      workflow: aWorkflow({ cliNpmMatrix: ['node: [24.16.0, 26.13.0]', 'npm: [11.13.0, 12.2.1]'] }),
    });

    const problems = npmProblems(repository);

    expect(problems).toEqual([]);
  });

  it('an npm release that is not one exact release fails, and never throws', () => {
    const repository = aRepository({
      workflow: aWorkflow({ cliNpmMatrix: ['node: [24.16.0, 26.13.0]', 'npm: [12]'] }),
    });

    const problems = npmProblems(repository);

    expect(problems).toEqual(['`12` is not one exact release of npm']);
  });

  it('the npm range is in ascending numeric order of the releases, whatever order the matrix lists them in', () => {
    const range = '^11.9.0 || ^11.13.0 || ^12.2.1';
    const repository = aRepository({
      workflow: aWorkflow({ npms: ['12.2.1', '11.9.0', '11.13.0'] }),
      manifests: { 'packages/cli/package.json': { engines: { npm: range } } },
      cliReadme: `an npm in \`${range}\`.`,
    });

    const problems = npmProblems(repository);

    expect(problems).toEqual([]);
  });

  it('a workflow with no npm release fails', () => {
    const workflow =
      'jobs:\n  check:\n    strategy:\n      matrix:\n        memory: [light]\n    steps:\n      - run: pnpm vitest run\n';
    const repository = aRepository({ workflow });

    const problems = npmProblems(repository);

    expect(problems).toEqual(['no leg of ci.yml names a release of npm']);
  });
});
