import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { valueAt } from './cli-project.ts';

/** The files of a project by path. */
export type ProjectFiles = Readonly<Record<string, string>>;

/** The two kinds of package Node loads. */
export type ModuleType = 'module' | 'commonjs';

/** A package installed under `node_modules/<name>`, its package.json named and versioned, with its files. */
export function anInstalledPackage(
  name: string,
  manifest: Readonly<Record<string, unknown>>,
  files: ProjectFiles,
): ProjectFiles {
  const at = `node_modules/${name}`;
  const written = Object.entries(files).map(([path, text]) => [`${at}/${path}`, text]);
  const packageJson = JSON.stringify({ name, version: '1.2.3', type: 'module', ...manifest });
  return { [`${at}/package.json`]: packageJson, ...Object.fromEntries(written) };
}

/** An installed package at 1.0.0 whose entry holds the code, and nothing else. */
export function aPackageOfCode(name: string, type: ModuleType, code: string): ProjectFiles {
  const manifest = { version: '1.0.0', type, main: 'index.js' };
  return anInstalledPackage(name, manifest, { 'index.js': `${code}\n` });
}

/** An installed package whose code first appends its name to `ran.log`, in the folder the process runs in. */
export function aLoggingPackage(name: string, type: ModuleType, code: string): ProjectFiles {
  const logging = `appendFileSync('ran.log', ${JSON.stringify(`${name}\n`)});`;
  const imported =
    type === 'module'
      ? "import { appendFileSync } from 'node:fs';"
      : "const { appendFileSync } = require('node:fs');";
  return aPackageOfCode(name, type, `${imported} ${logging}\n${code}`);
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

/** The Root file of a Definitions Package, which holds what is given besides `definitions`. */
export function aDefinitionsModule(exported: readonly string[] = []): string {
  const imports =
    "import { defineDefinitions, defineGuard, defineRejection } from '@cf-loom/contract';";
  return [imports, ...exported, 'export const definitions = defineDefinitions({});', ''].join('\n');
}

/**
 * The Definitions Package `@org/definitions` as its author left it once built: its `dist` is the
 * JavaScript of `source` unless `built` says it was built from other source.
 */
export function aBuiltDefinitions(
  manifest: Readonly<Record<string, unknown>> = {},
  { source = aDefinitionsModule(), built = source }: { source?: string; built?: string } = {},
): ProjectFiles {
  return {
    'package.json': JSON.stringify({
      name: '@org/definitions',
      version: '0.0.0',
      type: 'module',
      exports: './dist/index.js',
      files: ['dist'],
      ...manifest,
    }),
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
    ...aPackageOfCode('@org/defs', type, declaring[type]),
    ...aPackageOfCode('@org/re', type, reexporting[type]),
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
