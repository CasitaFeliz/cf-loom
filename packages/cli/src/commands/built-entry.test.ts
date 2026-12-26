import { afterEach, describe, expect } from 'vitest';
import { cfLoomWith } from '../../test/cf-loom-run.ts';
import { aContractProject, aProject, lines, removeProjects } from '../../test/cli-project.ts';
import {
  aBuiltDefinitionsPackage,
  anInstalledPackage,
  bothPackages,
  lockedFromDefs,
  originsOf,
  type ProjectFiles,
} from '../../test/declaring-packages.ts';
import type { Registry } from '../../test/fake-registry.ts';
import { loginTo } from '../../test/npm-environment.ts';
import { type Lab, test } from '../../test/npm-lab.ts';
import { everyWay } from '../../test/random-packages.ts';
import { randomDefinitions } from '../../test/random-projects.ts';
import { aVersion } from '../../test/served-version.ts';
import { entriesOf } from '../../test/tarball.ts';

afterEach(removeProjects);

const { 'cf-loom.config.ts': config = '' } = aContractProject([]);

const noFiles: ProjectFiles = {};

const stale =
  "@org/definitions's built files are not what contract.snapshot.json describes: build, then publish\n";

/** The module of a Definitions Package that also holds the lines. */
function aDefinitionsModule(...more: readonly string[]): string {
  return lines([
    "import { defineDefinitions, defineRejection } from '@cf-loom/contract';",
    'export const definitions = defineDefinitions({});',
    ...more,
  ]);
}

/** The module of a Definitions Package whose Rejection's message is what the code gives. */
function aModuleSaying(message: string, ...first: readonly string[]): string {
  const said = `export const said = defineRejection({ code: 'SAID', status: 409, message: ${message} });`;
  return aDefinitionsModule(...first, said);
}

/** Generates the project's Definitions Package, then publishes it to a registry that lists each package at 1.0.0, with `WHO` given to both. */
async function generatedAndPublished(lab: Lab, files: ProjectFiles, listed: readonly string[]) {
  const project = aProject(files);
  const packages = Object.fromEntries(
    listed.map((name) => [name, { versions: [aVersion('1.0.0')] }]),
  );
  const registry = await lab.aRegistry({ packages });
  const env = {
    ...lab.anNpmEnvironment({ userConfig: loginTo(registry) }),
    ...Object.fromEntries([['WHO', 'given']]),
  };
  const generated = await cfLoomWith(project, env, 'generate');
  const ran = await cfLoomWith(project, env, 'publish');
  return { project, generated, ran, registry };
}

/** The message of the Rejection `SAID` in the `snapshot.json` npm put. */
function publishedMessageOf({ published: [put] }: Registry): unknown {
  const files = put === undefined ? {} : entriesOf(put.tarball);
  return JSON.parse(files['snapshot.json'] ?? '{}').codes?.SAID?.message;
}

describe('cf-loom publish: what reaches the built entry of a Definitions Package', () => {
  test.for([
    [
      'sets an environment variable the CLI was given',
      "process.env['WHO'] = 'set';",
      aModuleSaying('process.env.WHO'),
      noFiles,
      'given',
    ],
    [
      'sets a global',
      "Reflect.set(globalThis, 'WHO', 'set');",
      aModuleSaying("globalThis.WHO ?? 'unset'"),
      noFiles,
      'unset',
    ],
    [
      'changes the folder the process runs in',
      "process.chdir('dist');",
      aModuleSaying("process.cwd().endsWith('dist') ? 'moved' : 'stayed'"),
      noFiles,
      'stayed',
    ],
    [
      'adds an option Node starts processes with',
      "process.execArgv.push('--import', 'data:text/javascript,globalThis.WHO = 1');",
      aModuleSaying("globalThis.WHO === 1 ? 'set' : 'unset'"),
      noFiles,
      'unset',
    ],
    [
      'names another file as the one that runs Node',
      "process.execPath = '/bin/false';",
      aModuleSaying("'said'"),
      noFiles,
      'said',
    ],
    [
      'registers a resolve hook',
      "process.getBuiltinModule('node:module').registerHooks({ resolve: (name, context, next) => next(name === 'x' ? 'y' : name, context) });",
      aModuleSaying('who', "import { who } from 'x';"),
      {
        ...anInstalledPackage('x', 'module', "export const who = 'x';"),
        ...anInstalledPackage('y', 'module', "export const who = 'y';"),
      },
      'x',
    ],
  ] as const)(
    'a configuration that %s changes nothing of what is generated and published',
    async ([, code, source, installed, message], { lab }) => {
      const files = {
        'cf-loom.config.ts': `${config}${code}\n`,
        ...aBuiltDefinitionsPackage(source),
        ...installed,
      };

      const { generated, ran, registry } = await generatedAndPublished(lab, files, []);

      expect(generated).toMatchObject({ status: 0, stderr: '' });
      expect(ran).toMatchObject({ status: 0, stderr: '' });
      expect(publishedMessageOf(registry)).toBe(message);
    },
  );

  test.for([
    ['an environment variable', "process.env.WHO = 'set';", 'process.env.WHO'],
    ['a global', "globalThis.WHO = 'set';", "globalThis.WHO ?? 'unset'"],
  ] as const)(
    'a build that lacks the import that sets %s, which only the source has, is refused',
    async ([, code, message], { lab }) => {
      const source = aModuleSaying(message, "import './who.js';");
      const files = {
        'cf-loom.config.ts': config,
        ...aBuiltDefinitionsPackage(source, aModuleSaying(message)),
        'src/definitions/who.js': `${code}\n`,
      };

      const { generated, ran, registry } = await generatedAndPublished(lab, files, []);

      expect(generated).toMatchObject({ status: 0, stderr: '' });
      expect(ran).toMatchObject({ status: 3, stderr: stale });
      expect(registry.published).toEqual([]);
    },
  );

  test.for(['module', 'commonjs'] as const)(
    'one that exports a Rejection it takes from a %s package that re-exports it is published',
    async (type, { lab }) => {
      const files = {
        'cf-loom.config.ts': config,
        ...aBuiltDefinitionsPackage(aDefinitionsModule("export { locked } from '@org/re';")),
        ...bothPackages(type),
      };

      const { project, generated, ran } = await generatedAndPublished(lab, files, ['@org/defs']);

      expect(generated).toMatchObject({ status: 0, stderr: '' });
      expect(originsOf(project)).toEqual(lockedFromDefs);
      expect(ran).toMatchObject({ status: 0, stderr: '' });
    },
  );

  test('random packages: the built entry declares what the source does, whichever modules each takes from', async ({
    lab,
  }) => {
    const { files, origins, declarers, drawn } = randomDefinitions(3, config);

    const { project, generated, ran } = await generatedAndPublished(lab, files, declarers);

    expect(generated).toMatchObject({ status: 0, stderr: '' });
    expect(originsOf(project)).toEqual(origins);
    expect(ran).toMatchObject({ status: 0, stderr: '' });
    expect([...drawn].sort()).toEqual(everyWay);
  });
});
