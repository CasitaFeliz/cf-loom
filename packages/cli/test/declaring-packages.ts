import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { valueAt } from './cli-project.ts';

/** The files of a project by path. */
export type ProjectFiles = Readonly<Record<string, string>>;

/** The two kinds of package Node loads. */
export type ModuleType = 'module' | 'commonjs';

/** An installed package at 1.0.0 whose entry holds the code, and nothing else. */
export function anInstalledPackage(name: string, type: ModuleType, code: string): ProjectFiles {
  const manifest = { name, version: '1.0.0', type, main: 'index.js' };
  return {
    [`node_modules/${name}/package.json`]: JSON.stringify(manifest),
    [`node_modules/${name}/index.js`]: `${code}\n`,
  };
}

/** An installed package whose code first appends its name to `ran.log`, in the folder the process runs in. */
export function aLoggingPackage(name: string, type: ModuleType, code: string): ProjectFiles {
  const logging = `appendFileSync('ran.log', ${JSON.stringify(`${name}\n`)});`;
  const imported =
    type === 'module'
      ? "import { appendFileSync } from 'node:fs';"
      : "const { appendFileSync } = require('node:fs');";
  return anInstalledPackage(name, type, `${imported} ${logging}\n${code}`);
}

/** Makes `require` in an ES module, which has none. */
export const requiring =
  "const require = process.getBuiltinModule('node:module').createRequire(import.meta.url);";

/** The entry of a Definitions Package that declares the Rejection `locked`, of each kind of package. */
export const declaring: Readonly<Record<ModuleType, string>> = {
  module: [
    "import { defineDefinitions, defineRejection } from '@cf-loom/contract';",
    'export const definitions = defineDefinitions({});',
    "export const locked = defineRejection({ code: 'LOCKED', status: 409, message: 'L' });",
  ].join('\n'),
  commonjs: [
    "const { defineDefinitions, defineRejection } = require('@cf-loom/contract');",
    'exports.definitions = defineDefinitions({});',
    "exports.locked = defineRejection({ code: 'LOCKED', status: 409, message: 'L' });",
  ].join('\n'),
};

/** A Service's Root whose one Endpoint answers the Rejection `locked`, which the lines bring in. */
export function aRootLocking(...bringing: readonly string[]): readonly string[] {
  return [
    "import { defineEndpoint, defineGroup, defineService } from '@cf-loom/contract';",
    "import { z } from 'zod';",
    ...bringing,
    'export const ping = defineEndpoint({',
    "  name: 'ping', description: 'P', method: 'GET', path: '/ping', visibility: 'internal',",
    '  guards: [], rejections: [locked], success: { status: 200, body: z.object({}) },',
    '});',
    "export const pings = defineGroup({ name: 'pings', description: 'P', endpoints: [ping] });",
    "export const service = defineService({ name: 'orders-service', groups: [pings] });",
  ];
}

/** The files of a Definitions Package named `@org/definitions` whose source and built entry are the texts given. */
export function aBuiltDefinitionsPackage(source: string, built = source): ProjectFiles {
  const manifest = {
    name: '@org/definitions',
    version: '0.0.0',
    type: 'module',
    exports: './dist/index.js',
    files: ['dist'],
  };
  return {
    'package.json': JSON.stringify(manifest),
    'src/definitions/index.ts': source,
    'dist/index.js': built,
    'dist/index.d.ts': 'export {};\n',
  };
}

/** `@org/re`, which takes the Rejection `locked` from `@org/defs`, as each kind of package. */
const reexporting: Readonly<Record<ModuleType, string>> = {
  module: "export { definitions, locked } from '@org/defs';",
  commonjs: "exports.locked = require('@org/defs').locked;",
};

/** The origin of `LOCKED` where `@org/defs` declares it. */
export const lockedFromDefs = Object.fromEntries([['LOCKED', '@org/defs@1.0.0']]);

/** `@org/defs`, which declares the Rejection `locked`, and `@org/re`, which takes it from there. */
export function bothPackages(type: ModuleType): ProjectFiles {
  return {
    ...anInstalledPackage('@org/defs', type, declaring[type]),
    ...anInstalledPackage('@org/re', type, reexporting[type]),
  };
}

/** The origin of each code and Guard of the committed Snapshot, by its name, but for the Standard Rejections. */
export function originsOf(project: string): Readonly<Record<string, unknown>> {
  const { codes, guards } = JSON.parse(
    readFileSync(join(project, 'contract.snapshot.json'), 'utf8'),
  );
  const origins = Object.entries({ ...codes, ...guards })
    .map(([name, declared]) => [name, valueAt(declared, 'origin')])
    .filter(([, origin]) => origin !== 'standard');
  return Object.fromEntries(origins);
}
