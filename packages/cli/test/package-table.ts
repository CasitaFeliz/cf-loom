import {
  aLoggingPackage,
  type ModuleType,
  type ProjectFiles,
  requiring,
} from './declaring-packages.ts';

/** A file that names packages: the Root, an ES module and a CommonJS module it imports. */
type Site = 'root' | 'es' | 'cjs';

/** One package of the table: what its code is, the file that names it, and the statements that do. */
type Row = {
  readonly label: string;
  readonly type: ModuleType;
  readonly code: string;
  readonly site: Site;
  readonly naming: (name: string) => readonly string[];
  readonly files?: (name: string) => ProjectFiles;
};

type Way = (name: string) => string;

const ways: Readonly<Record<string, Way>> = {
  import: (name) => `import '${name}';`,
  'import()': (name) => `try { await import('${name}'); } catch {}`,
  require: (name) => `try { require('${name}'); } catch {}`,
  resolve: (name) => `import.meta.resolve('${name}');`,
  query: (name) => `import.meta.resolve('${name}/index.js?q');`,
  'require.resolve': (name) => `require.resolve('${name}');`,
};
const commonJsWays: Readonly<Record<string, Way>> = {
  'import()': (name) => `pending.push(import('${name}').catch(() => {}));`,
  require: (name) => `try { require('${name}'); } catch {}`,
  'require.resolve': (name) => `require.resolve('${name}');`,
};
const waysFrom: Readonly<Record<Site, Readonly<Record<string, Way>>>> = {
  root: ways,
  es: ways,
  cjs: commonJsWays,
};

const endings = {
  'es returns': ['module', 'export const v = 1; export function f() {}'],
  'es throws': ['module', "export const v = 1; throw new Error('x');"],
  'es awaits': ['module', 'export const v = await 1;'],
  'cjs returns': ['commonjs', 'exports.v = 1;'],
  'cjs throws': ['commonjs', "exports.v = 1; throw new Error('x');"],
} as const;

/** The code of a package that has Node load the package named and never run it. */
const loadings: Readonly<Record<string, readonly [ModuleType, Way]>> = {
  missing: ['module', (name) => `import 'not-installed';\nimport '${name}';`],
  thrown: ['module', (name) => `import './throws.js';\nimport '${name}';`],
  unexported: ['module', (name) => `import { nope } from '${name}';`],
  branch: [
    'commonjs',
    (name) => `if (process.env.NEVER) module.exports = require('${name}'); else exports.w = 1;`,
  ],
};

/** Every ordered pair of ways a site names a package, a way with itself included; a static import of a package that throws is left out, since nothing can catch it. */
const pairRows: readonly Row[] = Object.entries(endings).flatMap(([ending, [type, code]]) =>
  (['root', 'es', 'cjs'] as const).flatMap((site) =>
    pairsOf(Object.keys(waysFrom[site]))
      .filter((pair) => !(ending.endsWith('throws') && pair.includes('import')))
      .map(([first, second]) => ({
        label: `${ending}, ${site}: ${first} + ${second}`,
        type,
        code,
        site,
        naming: (name) => [first, second].map((way) => waysFrom[site][way]?.(name) ?? ''),
      })),
  ),
);

/** Each way Node loads a package it never runs, for each kind of package. */
const loadedRows: readonly Row[] = (['es returns', 'cjs returns'] as const).flatMap((ending) =>
  Object.entries(loadings).map(([why, [holderType, codeOf]]) => {
    const [type, code] = endings[ending];
    return {
      label: `${ending}, loaded: ${why}`,
      type,
      code,
      site: 'root',
      naming: (name) => [`try { await import('${name}-holder'); } catch {}`],
      files: (name) => ({
        ...aLoggingPackage(`${name}-holder`, holderType, codeOf(name)),
        [`node_modules/${name}-holder/throws.js`]: "throw new Error('x');\n",
      }),
    };
  }),
);

const thenRow: Row = {
  label: 'es exports then',
  type: 'module',
  code: 'export function then() {}',
  site: 'root',
  naming: (name) => [`import * as ns from '${name}';`, 'void ns;'],
};

const rows: readonly Row[] = [...pairRows, ...loadedRows, thenRow];

/** The table as a project: its packages, the lines its Root holds to name them, and the label of each package by its name. */
export type PackageTable = {
  readonly files: ProjectFiles;
  readonly root: readonly string[];
  readonly labels: Readonly<Record<string, string>>;
};

/** Every pair of ways to name a package, from each site, of each kind of package, and every way Node loads one it never runs. */
export function thePackageTable(): PackageTable {
  const named = rows.map((row, index) => ({ row, name: `p${index}` }));
  const naming = (site: Site) =>
    named.filter(({ row }) => row.site === site).flatMap(({ row, name }) => row.naming(name));
  const cjs = ['const pending = [];', ...naming('cjs'), 'exports.pending = pending;'];
  const packages = named.map(({ row, name }) => ({
    ...aLoggingPackage(name, row.type, row.code),
    ...row.files?.(name),
  }));
  return {
    files: Object.assign(
      {},
      ...packages,
      aLoggingPackage('es-site', 'module', [requiring, ...naming('es')].join('\n')),
      aLoggingPackage('cjs-site', 'commonjs', cjs.join('\n')),
    ),
    root: [
      "import 'es-site';",
      "import cjs from 'cjs-site';",
      requiring,
      ...naming('root'),
      'await Promise.all(cjs.pending);',
    ],
    labels: Object.fromEntries(named.map(({ row, name }) => [name, row.label])),
  };
}

function pairsOf(names: readonly string[]): readonly (readonly [string, string])[] {
  return names.flatMap((first) => names.map((second) => [first, second] as const));
}
