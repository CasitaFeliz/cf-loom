import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect } from 'vitest';
import { bin, cfLoomWith } from '../../test/cf-loom-run.ts';
import {
  aContractProject,
  aProject,
  cfLoom,
  lines,
  removeProjects,
} from '../../test/cli-project.ts';
import {
  aBuiltDefinitionsPackage,
  aLoggingPackage,
  aRootLocking,
  declaring,
  requiring,
} from '../../test/declaring-packages.ts';
import { loginTo } from '../../test/npm-environment.ts';
import { test } from '../../test/npm-lab.ts';
import { anNpmRecording } from '../../test/npm-recording.ts';
import { thePackageTable } from '../../test/package-table.ts';
import { installedPayments, paymentsSpecifier } from '../../test/payments-package.ts';

afterEach(removeProjects);

const service = [
  "import { defineService } from '@cf-loom/contract';",
  "export const service = defineService({ name: 'orders-service', groups: [] });",
];

const reexporting = "export { definitions, locked } from 'defs';";

function originOfLocked(project: string): unknown {
  const snapshot = JSON.parse(readFileSync(join(project, 'contract.snapshot.json'), 'utf8'));
  return snapshot.codes.LOCKED.origin;
}

/** The packages whose code ran since the last call, in order of name, once for each run. */
function ranIn(project: string): readonly string[] {
  const path = join(project, 'ran.log');
  const ran = existsSync(path) ? readFileSync(path, 'utf8').trimEnd().split('\n').sort() : [];
  writeFileSync(path, '');
  return ran;
}

/** How often each package of the table ran, by its label. */
function runsByLabel(
  labels: Readonly<Record<string, string>>,
  ran: readonly string[],
): Readonly<Record<string, number>> {
  const counted = Object.entries(labels).map(([name, label]) => [
    label,
    ran.filter((one) => one === name).length,
  ]);
  return Object.fromEntries(counted);
}

describe('cf-loom generate: the packages the Root reaches', () => {
  test("a package's code runs as often as Node runs it importing the Root", () => {
    const { files, root, labels } = thePackageTable();
    const project = aProject({ ...aContractProject([...root, ...service]), ...files });

    const node = spawnSync(process.execPath, ['src/contract/index.ts'], {
      cwd: project,
      encoding: 'utf8',
    });
    const underNode = runsByLabel(labels, ranIn(project));
    const ran = cfLoom(project, 'generate');
    const underCfLoom = runsByLabel(labels, ranIn(project));

    expect(node).toMatchObject({ status: 0, stderr: '' });
    expect(ran).toMatchObject({ status: 0, stderr: '' });
    expect(underCfLoom).toEqual(underNode);
    expect(underNode).toMatchObject({
      'es returns, root: resolve + resolve': 0,
      'cjs returns, loaded: branch': 0,
      'es returns, loaded: thrown': 0,
      'cjs throws, root: require + require.resolve': 1,
      'es returns, root: import + resolve': 1,
      'es exports then': 1,
    });
  });

  test.for([
    ['calls process.exit(0)', 'process.exit(0);'],
    ['awaits what never settles', 'await new Promise(() => {});'],
  ])(
    'a Root that only resolves a package that %s is generated as one that does not',
    ([, code = '']) => {
      const plain = aProject({
        ...aContractProject(service),
        ...aLoggingPackage('x', 'module', code),
      });
      const resolving = aProject({
        ...aContractProject([...service, "import.meta.resolve('x');"]),
        ...aLoggingPackage('x', 'module', code),
      });

      const ran = cfLoom(resolving, 'generate');

      expect(ran).toEqual(cfLoom(plain, 'generate'));
      expect(ran.status).toBe(0);
    },
  );

  test('a Rejection belongs to the package it is imported from, when the Root only resolves one that re-exports it', () => {
    const project = aProject({
      ...aContractProject(
        aRootLocking("import { locked } from 'defs';", "import.meta.resolve('re');"),
      ),
      ...aLoggingPackage('defs', 'module', declaring.module),
      ...aLoggingPackage('re', 'module', "export * from 'mid';"),
      ...aLoggingPackage('mid', 'module', reexporting),
    });

    const ran = cfLoom(project, 'generate');

    expect(ran).toMatchObject({ status: 0, stderr: '' });
    expect(originOfLocked(project)).toBe('defs@1.0.0');
  });

  test("a Rejection a package re-exports belongs to the one that declares it, when that one resolves the other's package.json", () => {
    const project = aProject({
      ...aContractProject(aRootLocking("import { locked } from 're';")),
      ...aLoggingPackage(
        'defs',
        'module',
        `${declaring.module}\nimport.meta.resolve('re/package.json');`,
      ),
      ...aLoggingPackage('re', 'module', reexporting),
    });

    const ran = cfLoom(project, 'generate');

    expect(ran).toMatchObject({ status: 0, stderr: '' });
    expect(originOfLocked(project)).toBe('defs@1.0.0');
  });

  test('a package a CommonJS branch names and never requires links no package to another', () => {
    const project = aProject({
      ...aContractProject(aRootLocking("import { locked } from 're';")),
      ...aLoggingPackage(
        'defs',
        'commonjs',
        `if (process.env.NEVER) module.exports = require('mid');\n${declaring.commonjs}`,
      ),
      ...aLoggingPackage('mid', 'commonjs', "module.exports = require('re');"),
      ...aLoggingPackage('re', 'module', reexporting),
    });

    const ran = cfLoom(project, 'generate');

    expect(ran).toMatchObject({ status: 0, stderr: '' });
    expect(originOfLocked(project)).toBe('defs@1.0.0');
  });

  test('a preload that takes every module Node resolves but a builtin for a file changes no origin', () => {
    const project = aProject({
      ...aContractProject(aRootLocking("import { locked } from 'defs';")),
      ...aLoggingPackage('defs', 'module', declaring.module),
      'files-only.mjs': lines([
        "import { registerHooks } from 'node:module';",
        "import { fileURLToPath } from 'node:url';",
        'registerHooks({',
        '  resolve(specifier, context, nextResolve) {',
        '    const resolved = nextResolve(specifier, context);',
        "    if (!resolved.url.startsWith('node:')) fileURLToPath(resolved.url);",
        '    return resolved;',
        '  },',
        '});',
      ]),
    });
    const env = Object.fromEntries([
      ...Object.entries(process.env),
      ['NODE_OPTIONS', `--import=${join(project, 'files-only.mjs')}`],
    ]);
    const options = { cwd: project, env, encoding: 'utf8' } as const;

    const ran = spawnSync(process.execPath, [bin, 'generate'], options);

    expect(ran).toMatchObject({ status: 0, stderr: '' });
    expect(originOfLocked(project)).toBe('defs@1.0.0');
  });

  test.for([
    ['', declaring.commonjs],
    [
      ', beside a getter that throws,',
      `exports.broken = 1;\nObject.defineProperty(exports, 'broken', { get() { throw new Error('x'); } });\n${declaring.commonjs}`,
    ],
  ])(
    'a Rejection a CommonJS package requires from a CommonJS Definitions Package%s keeps its origin',
    ([, defs = '']) => {
      const project = aProject({
        ...aContractProject(aRootLocking("import { locked } from 're';")),
        ...aLoggingPackage('defs', 'commonjs', defs),
        ...aLoggingPackage(
          're',
          'commonjs',
          "exports.locked = require('defs').locked;\nexports.definitions = require('@cf-loom/contract').defineDefinitions({});",
        ),
      });

      const ran = cfLoom(project, 'generate');

      expect(ran).toMatchObject({ status: 0, stderr: '' });
      expect(originOfLocked(project)).toBe('defs@1.0.0');
    },
  );

  test('definitions a CommonJS package requires as a whole module.exports keep their origin', () => {
    const notFound = "{ notFound: { code: 'LOCKED', status: 404, message: 'L' } }";
    const project = aProject({
      ...aContractProject([
        "import { defineService } from '@cf-loom/contract';",
        "import { definitions } from 're';",
        "export const service = defineService({ name: 'orders-service', standardRejections: definitions });",
      ]),
      ...aLoggingPackage(
        'defs',
        'commonjs',
        `module.exports = require('@cf-loom/contract').defineDefinitions({ standardRejections: ${notFound} });`,
      ),
      ...aLoggingPackage('re', 'commonjs', "exports.definitions = require('defs');"),
    });

    const ran = cfLoom(project, 'generate');

    expect(ran).toMatchObject({ status: 0, stderr: '' });
    expect(originOfLocked(project)).toBe('defs@1.0.0');
  });

  test.for(['module', 'commonjs'] as const)(
    'a file under src/contract/ the Root does not import can import a package the Root only resolved: %s',
    (type) => {
      const project = aProject({
        ...aContractProject([...service, "import.meta.resolve('x');"]),
        'src/contract/other.ts': lines([
          requiring,
          "const { v } = await import('x');",
          "if (v !== 1 || require('x').v !== 1) throw new Error('not run');",
        ]),
        ...aLoggingPackage('x', type, type === 'module' ? 'export const v = 1;' : 'exports.v = 1;'),
      });

      const ran = cfLoom(project, 'generate');

      expect(ran).toMatchObject({ status: 0, stderr: '' });
      expect(ranIn(project)).toEqual(['x']);
    },
  );

  test('two packages that reach each other are named in a line that claims no import', () => {
    const project = aProject({
      ...aContractProject(aRootLocking("import { locked } from 're';")),
      ...aLoggingPackage('defs', 'module', `${declaring.module}\nimport.meta.resolve('re');`),
      ...aLoggingPackage('re', 'module', reexporting),
    });

    const ran = cfLoom(project, 'generate');

    expect(ran).toEqual({
      status: 1,
      stdout: '',
      stderr:
        'codes.LOCKED definitions-ambiguous: A declaration belongs to one Definitions Package: exported by both defs and re, and their imports do not tell which one declares it\n',
    });
  });

  test("two packages that export a Provider's Elements and import each other: the line", () => {
    const mirror = '@org/payments-mirror';
    const payments = installedPayments();
    const at = `node_modules/${paymentsSpecifier}/index.js`;
    const project = aProject({
      ...aContractProject([
        "import { defineGroup, defineService, defineSubscription } from '@cf-loom/contract';",
        `import { paymentSettledV1 } from '${mirror}';`,
        "export const notifyOnSettled = defineSubscription({ name: 'notifyOnSettled', description: 'N', event: paymentSettledV1 });",
        "export const messages = defineGroup({ name: 'messages', description: 'M', subscriptions: [notifyOnSettled] });",
        "export const service = defineService({ name: 'orders-service', groups: [messages] });",
      ]),
      ...payments,
      [at]: `import '${mirror}';\n${payments[at]}`,
      ...{
        [`node_modules/${mirror}/package.json`]: JSON.stringify({
          name: mirror,
          version: '1.0.0',
          type: 'module',
          main: 'index.js',
        }),
        [`node_modules/${mirror}/index.js`]: `export { paymentSettledV1 } from '${paymentsSpecifier}';\n`,
      },
    });

    const ran = cfLoom(project, 'generate');

    expect(ran.stderr).toBe(
      `src/contract/index.ts: subscriptions.notifyOnSettled dependency-package: A Provider's Elements come from one Contract Package: payments-service's Elements are exported by both ${paymentsSpecifier} and ${mirror}, and their imports do not tell which one declares them\n`,
    );
    expect(ran.status).toBe(1);
  });
});

describe('cf-loom publish: the packages a staged Definitions Package reaches', () => {
  test.for([
    [
      'only resolves one that calls process.exit(0)',
      "import.meta.resolve('x');",
      'process.exit(0);',
      [],
    ],
    [
      'imports one that exports a then that never settles',
      "import * as x from 'x'; void x;",
      'export function then() {}',
      ['x', 'x'],
    ],
  ] as const)('a Definitions Package that %s is published', async ([, top, code, log], { lab }) => {
    const source = `${top}\nimport { defineDefinitions } from '@cf-loom/contract';\nexport const definitions = defineDefinitions({});\n`;
    const project = aProject({
      'cf-loom.config.ts': aContractProject([])['cf-loom.config.ts'] ?? '',
      ...aBuiltDefinitionsPackage(source),
      ...aLoggingPackage('x', 'module', code),
    });
    const registry = await lab.aRegistry({});
    const recording = anNpmRecording(lab.aFolder());
    const env = {
      ...lab.anNpmEnvironment({ userConfig: loginTo(registry), path: recording.path }),
      ...recording.env,
    };
    const generated = await cfLoomWith(project, env, 'generate');
    ranIn(project);

    const ran = await cfLoomWith(project, env, 'publish');

    expect(generated).toMatchObject({ status: 0, stderr: '' });
    expect(ran).toMatchObject({ status: 0, stderr: '' });
    expect(ran.stdout).toContain('Published @org/definitions@1.0.0');
    expect(ranIn(project).filter((name) => name === 'x')).toEqual(log);
  });
});
