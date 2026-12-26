import {
  aBuiltDefinitionsPackage,
  anInstalledPackage,
  type ProjectFiles,
} from './declaring-packages.ts';
import {
  type Draw,
  type DrawnModule,
  type DrawnPackages,
  drawnPackages,
  drawOf,
  everyWay,
  reachingOf,
} from './random-packages.ts';

/** A graph of packages a project's own code takes one Rejection and one Guard from, through `taken`. */
type Graph = {
  readonly index: number;
  readonly packages: DrawnPackages;
  readonly taken: DrawnModule;
};

const graphCount = 24;

function drawnGraphs(draw: Draw): readonly Graph[] {
  return Array.from({ length: graphCount }, (_, index) => {
    const names = { prefix: `@org/g${index}`, code: `LOCKED_${index}`, guard: `key${index}` };
    const packages = drawnPackages(draw, names);
    return { index, packages, taken: draw.pick(packages.modules) };
  });
}

function filesOf(graphs: readonly Graph[]): ProjectFiles {
  return Object.assign({}, ...graphs.map(({ packages }) => packages.files));
}

/** The origin each graph's Rejection and Guard have: the package that declares them. */
function originsOf(graphs: readonly Graph[]): Readonly<Record<string, string>> {
  const origins = graphs.flatMap(({ index, packages }) =>
    [`LOCKED_${index}`, `key${index}`].map((name) => [name, `${packages.declarer}@1.0.0`]),
  );
  return Object.fromEntries(origins);
}

/** Everything a seed of `randomContract` draws, in order: every way of a package, and what the rest of a project's code loads. */
export const everyDrawn = [
  'loads a Contract file',
  'loads a drawn module',
  'loads a package of its own',
  ...everyWay,
];

/** Two projects around one random Contract, that differ in what their other code loads, and what was drawn. */
export type RandomContract = {
  readonly quiet: ProjectFiles;
  readonly busy: ProjectFiles;
  readonly origins: Readonly<Record<string, string>>;
  readonly drawn: ReadonlySet<string>;
};

/**
 * A Service's Contract over random packages, twice: `quiet`, whose configuration is `config`
 * alone, and `busy`, whose configuration and whose file no Contract file imports each load one
 * thing of every graph first, then the Root, last since it links every graph.
 */
export function randomContract(seed: number, config: string): RandomContract {
  const draw = drawOf(seed);
  const graphs = drawnGraphs(draw);
  const own = (graph: Graph) => {
    const text = `export { key, locked } from '${graph.taken.specifier}';`;
    return anInstalledPackage(`@org/own${graph.index}`, 'module', text);
  };
  const quiet = {
    'package.json': JSON.stringify({ name: '@org/orders-service', type: 'module' }),
    'cf-loom.config.ts': config,
    'src/contract/index.ts': rootText(draw, graphs),
    ...Object.fromEntries(
      graphs.map((graph) => [`src/contract/g${graph.index}.ts`, contractFileText(draw, graph)]),
    ),
    ...filesOf(graphs),
    ...Object.assign({}, ...graphs.map(own)),
  };
  const loadingAll = (folder: string) =>
    [
      ...graphs.map((graph) => loadingText(draw, graph, folder)),
      `await import('${folder}index.ts');`,
    ].join('\n');
  const busy = {
    ...quiet,
    'cf-loom.config.ts': `${loadingAll('./src/contract/')}\n${config}`,
    'src/contract/unlisted.ts': `${loadingAll('./')}\n`,
  };
  return { quiet, busy, origins: originsOf(graphs), drawn: draw.drawn };
}

function loadingText(draw: Draw, { index, packages, taken }: Graph, folder: string): string {
  const own = { ...taken, specifier: `@org/own${index}` };
  return draw.way({
    'loads a Contract file': `import '${folder}g${index}.ts';`,
    'loads a drawn module': reachingOf(draw, draw.pick(packages.modules)),
    'loads a package of its own': reachingOf(draw, own),
  });
}

function contractFileText(draw: Draw, { index, packages, taken }: Graph): string {
  const written = [
    "import { defineEndpoint } from '@cf-loom/contract';",
    "import { z } from 'zod';",
    `import { key, locked } from '${taken.specifier}';`,
    draw.below(2) === 0 ? 'export { key, locked };' : '',
    draw.below(3) === 0 ? reachingOf(draw, draw.pick(packages.modules)) : '',
    `export const ping${index} = defineEndpoint({`,
    `  name: 'ping${index}', description: 'P', method: 'GET', path: '/ping${index}',`,
    "  visibility: 'internal', guards: [key], rejections: [locked],",
    '  success: { status: 200, body: z.object({}) },',
    '});',
  ];
  return `${written.join('\n')}\n`;
}

function rootText(draw: Draw, graphs: readonly Graph[]): string {
  const imported = graphs.map(({ index }) => `import { ping${index} } from './g${index}.ts';`);
  const reached = graphs
    .filter(() => draw.below(3) === 0)
    .map(({ packages }) => reachingOf(draw, draw.pick(packages.modules)));
  const endpoints = graphs.map(({ index }) => `ping${index}`).join(', ');
  const written = [
    "import { defineGroup, defineService } from '@cf-loom/contract';",
    ...imported,
    ...reached,
    `export const pings = defineGroup({ name: 'pings', description: 'P', endpoints: [${endpoints}] });`,
    "export const service = defineService({ name: 'orders-service', groups: [pings] });",
  ];
  return `${written.join('\n')}\n`;
}

/** A Definitions Package over random packages, and what was drawn. */
export type RandomDefinitions = {
  readonly files: ProjectFiles;
  readonly origins: Readonly<Record<string, string>>;
  readonly declarers: readonly string[];
  readonly drawn: ReadonlySet<string>;
};

/**
 * A Definitions Package that shares a Rejection and a Guard of each graph, whose source and whose
 * built entry each take them from any module of it, and whose configuration loads one more.
 */
export function randomDefinitions(seed: number, config: string): RandomDefinitions {
  const draw = drawOf(seed);
  const graphs = drawnGraphs(draw);
  const [source, built] = [definitionsText(draw, graphs), definitionsText(draw, graphs)];
  const loaded = graphs.map(({ packages }) => reachingOf(draw, draw.pick(packages.modules)));
  const files = {
    ...aBuiltDefinitionsPackage(source, built),
    'cf-loom.config.ts': `${loaded.join('\n')}\n${config}`,
    ...filesOf(graphs),
  };
  const declarers = graphs.map(({ packages }) => packages.declarer);
  return { files, origins: originsOf(graphs), declarers, drawn: draw.drawn };
}

function definitionsText(draw: Draw, graphs: readonly Graph[]): string {
  const written = [
    "import { defineDefinitions } from '@cf-loom/contract';",
    'export const definitions = defineDefinitions({});',
    ...graphs.map(({ index, packages }) => {
      const { specifier } = draw.pick(packages.modules);
      return `export { key as key${index}, locked as locked${index} } from '${specifier}';`;
    }),
    ...graphs.map(({ packages }) => reachingOf(draw, draw.pick(packages.modules))),
  ];
  return `${written.join('\n')}\n`;
}
