import { seededNext } from '../../contract/test/random-schemas.ts';
import {
  anInstalledPackage,
  type ModuleType,
  type ProjectFiles,
  requiring,
} from './declaring-packages.ts';

/** A module of a drawn package: what names it, whether Node lets a module `require` it, and whether it exports `definitions`. */
export type DrawnModule = {
  readonly specifier: string;
  readonly packageName: string;
  readonly canBeRequired: boolean;
  readonly hasDefinitions: boolean;
};

/** A graph of installed packages: its files, its modules in the order drawn, and the package that declares what the others take. */
export type DrawnPackages = {
  readonly files: ProjectFiles;
  readonly modules: readonly DrawnModule[];
  readonly declarer: string;
};

/** The draws of a seed: a number below a limit, and one of some values. */
export type Draw = {
  readonly below: (limit: number) => number;
  readonly pick: <Value>(values: readonly Value[]) => Value;
  /** One of the texts, whose name `drawn` then holds. */
  readonly way: (texts: Readonly<Record<string, string>>) => string;
  readonly drawn: ReadonlySet<string>;
};

/** Every way a module takes a declaration from another or names one more, in order, which each seed draws. */
export const everyWay = [
  'names it by import',
  'names it by import()',
  'names it by import.meta.resolve',
  'names it by require',
  'names it by require.resolve',
  'takes by a named export',
  'takes by export *',
  'takes by import()',
  'takes by require in CommonJS',
  'takes by require in an ES module',
];

const moduleTypes: readonly ModuleType[] = ['module', 'commonjs'];

/** The draws of a seed, the same every run, so a failing draw can be replayed. */
export function drawOf(seed: number): Draw {
  const next = seededNext(Math.imul(seed + 1, 2654435761));
  const drawn = new Set<string>();
  const below = (limit: number) => Math.floor(next() * limit);
  const pick: Draw['pick'] = (values) => {
    const at = below(values.length);
    const picked = values.find((_, index) => index === at);
    if (picked === undefined) {
      throw new Error('Nothing to pick from');
    }
    return picked;
  };
  const way: Draw['way'] = (texts) => {
    const [name, text] = pick(Object.entries(texts));
    drawn.add(name);
    return text;
  };
  return { below, pick, way, drawn };
}

/** The text that has a module of the project's own, or an ES package, name a module and take nothing from it. */
export function reachingOf(draw: Draw, { specifier, canBeRequired }: DrawnModule): string {
  const ways = {
    'names it by import': `import '${specifier}';`,
    'names it by import()': `await import('${specifier}');`,
    'names it by import.meta.resolve': `import.meta.resolve('${specifier}');`,
  };
  const required = `process.getBuiltinModule('node:module').createRequire(import.meta.url)('${specifier}');`;
  return draw.way(canBeRequired ? { ...ways, 'names it by require': required } : ways);
}

/**
 * Three to five packages named from `prefix`, of one to three modules each. The first package
 * declares the Rejection `code` and the Guard `guard`; every module of the others takes both from
 * a module drawn before it and, one time in three, reaches one more, so no two packages reach
 * each other. In half the graphs ES modules await at their top level, and there none is required,
 * since Node refuses to `require` one that waits, and none is taken from by `import()`, which Node 26
 * lets read it too soon; the package that declares is then CommonJS, so every module has one to
 * take from.
 */
export function drawnPackages(
  draw: Draw,
  { prefix, code, guard }: Record<'prefix' | 'code' | 'guard', string>,
): DrawnPackages {
  const files: Record<string, string> = {};
  const modules: DrawnModule[] = [];
  const awaits = draw.below(2) === 0;
  const names = ['a', 'b', 'c', 'd', 'e']
    .slice(0, 3 + draw.below(3))
    .map((letter) => `${prefix}-${letter}`);
  const [declarer = prefix] = names;
  for (const packageName of names) {
    const type = awaits && packageName === declarer ? 'commonjs' : draw.pick(moduleTypes);
    const written: Record<string, string> = {};
    for (const file of ['index.js', 'other.js', 'sub/deep.js'].slice(0, 1 + draw.below(3))) {
      const specifier = `${packageName}/${file}`;
      const { text, hasDefinitions } =
        modules.length === 0
          ? { text: declaringText(type, { code, guard }), hasDefinitions: true }
          : takingText(draw, { type, awaits, ...sourcesOf(modules, packageName) });
      written[file] = `${text}\n`;
      const canBeRequired = type === 'commonjs' || !awaits;
      modules.push({ specifier, packageName, canBeRequired, hasDefinitions });
    }
    const manifest = { version: '1.0.0', type, main: 'index.js' };
    Object.assign(files, anInstalledPackage(packageName, manifest, written));
  }
  return { files, modules, declarer };
}

function declaringText(
  type: ModuleType,
  { code, guard }: Record<'code' | 'guard', string>,
): string {
  const names = '{ defineDefinitions, defineGuard, defineRejection }';
  const values = {
    definitions: 'defineDefinitions({})',
    locked: `defineRejection({ code: '${code}', status: 409, message: 'L' })`,
    key: `defineGuard({ name: '${guard}', description: 'K', rejections: [] })`,
  };
  const written =
    type === 'commonjs'
      ? { bringing: `const ${names} = require('@cf-loom/contract');`, exporting: 'exports.' }
      : { bringing: `import ${names} from '@cf-loom/contract';`, exporting: 'export const ' };
  const exported = Object.entries(values).map(
    ([name, value]) => `${written.exporting}${name} = ${value};`,
  );
  return [written.bringing, ...exported].join('\n');
}

/**
 * What a module of a package can take from, whether it is the package's entry, the one module that
 * can declare `definitions`, and whether the package declares what the others take, so each of its
 * modules exports its `definitions`, by which cf-loom knows a Definitions Package.
 */
type Sources = {
  readonly modules: readonly DrawnModule[];
  readonly isEntry: boolean;
  readonly isDeclarer: boolean;
};

/** What a module of a package can take from: its own package's entry and every module of an earlier package. */
function sourcesOf(modules: readonly DrawnModule[], packageName: string): Sources {
  const entry = modules.find((module) => module.packageName === packageName);
  const others = modules.filter((module) => module.packageName !== packageName);
  return {
    modules: entry === undefined ? others : [entry, ...others],
    isEntry: entry === undefined,
    isDeclarer: others.length === 0,
  };
}

/** The module to write: its package's type, whether its graph awaits, and what it can take from. */
type Writing = Sources & { readonly type: ModuleType; readonly awaits: boolean };

/** What a module is written from: the module it takes from, how it gives `definitions`, and the module it reaches beside it. */
type Taking = {
  readonly source: DrawnModule;
  readonly definitions: 'own' | 'taken' | 'none';
  readonly beside: DrawnModule | undefined;
};

function takingText(
  draw: Draw,
  { type, awaits, modules, isEntry, isDeclarer }: Writing,
): Pick<DrawnModule, 'hasDefinitions'> & { readonly text: string } {
  const source = draw.pick(
    modules.filter(({ canBeRequired }) => type === 'module' || canBeRequired),
  );
  const definitions = draw.pick([
    ...(isDeclarer ? [] : ['none' as const]),
    ...(source.hasDefinitions ? ['taken' as const] : []),
    ...(isEntry ? ['own' as const] : []),
  ]);
  const beside = draw.below(3) === 0 ? draw.pick(modules) : undefined;
  const taking = { source, definitions, beside };
  const text = type === 'commonjs' ? commonJsText(draw, taking) : esText(draw, taking, awaits);
  return { text, hasDefinitions: definitions !== 'none' };
}

function commonJsText(draw: Draw, { source, definitions, beside }: Taking): string {
  const given = {
    own: "exports.definitions = require('@cf-loom/contract').defineDefinitions({});",
    taken: 'exports.definitions = taken.definitions;',
    none: '',
  };
  return [
    draw.way({ 'takes by require in CommonJS': `const taken = require('${source.specifier}');` }),
    'exports.locked = taken.locked;',
    'exports.key = taken.key;',
    given[definitions],
    beside === undefined ? '' : besideCommonJs(draw, beside),
  ].join('\n');
}

function besideCommonJs(draw: Draw, { specifier, canBeRequired }: DrawnModule): string {
  const resolved = { 'names it by require.resolve': `require.resolve('${specifier}');` };
  const required = { 'names it by require': `require('${specifier}');` };
  return draw.way(canBeRequired ? { ...resolved, ...required } : resolved);
}

function esText(draw: Draw, { source, definitions, beside }: Taking, awaits: boolean): string {
  const { specifier, canBeRequired, hasDefinitions } = source;
  const taken = definitions === 'taken' ? 'definitions, key, locked' : 'key, locked';
  const own = [
    "import { defineDefinitions } from '@cf-loom/contract';",
    'export const definitions = defineDefinitions({});',
  ].join('\n');
  const isWhole = hasDefinitions === (definitions === 'taken') && definitions !== 'own';
  const ways = {
    'takes by a named export': `export { ${taken} } from '${specifier}';`,
    ...(isWhole && { 'takes by export *': `export * from '${specifier}';` }),
    ...(awaits &&
      canBeRequired && {
        'takes by import()': `export const { ${taken} } = await import('${specifier}');`,
      }),
    ...(canBeRequired && {
      'takes by require in an ES module': `${requiring}\nexport const { ${taken} } = require('${specifier}');`,
    }),
  };
  return [
    definitions === 'own' ? own : '',
    draw.way(ways),
    beside === undefined ? '' : besideEs(draw, beside, awaits),
  ].join('\n');
}

function besideEs(draw: Draw, beside: DrawnModule, awaits: boolean): string {
  const reached = reachingOf(draw, beside);
  return reached.startsWith('await ') && !awaits ? `import '${beside.specifier}';` : reached;
}
