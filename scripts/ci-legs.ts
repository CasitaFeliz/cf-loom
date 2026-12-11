import { isDeepStrictEqual } from 'node:util';
import { parse } from 'yaml';

/** A `vitest run` as a step writes it: through `pnpm vitest`, or through `node` on Vitest's own file, as `cli-npm` does to keep pnpm's Node folder off its `PATH`. */
const vitestRun = /\bvitest(?:\.mjs)? run\b/;

/** A `vitest run` command: the `--project` filters it passes, the `--shard` it passes, if any, and the matrix keys that `--shard` reads. */
export type Command = {
  readonly filters: readonly string[];
  readonly shard: string | undefined;
  readonly shardKeys: readonly string[];
};

/** A `${{ matrix.<key> }}` in a step's text. */
const matrixValue = /\$\{\{\s*matrix\.(\w+)\s*\}\}/g;

/** The `--shard` of `command`, quoted or not, with each `${{ matrix.<key> }}` put in, and the keys it reads. */
function shardOf(
  command: string,
  matrix: Readonly<Record<string, unknown>>,
): Pick<Command, 'shard' | 'shardKeys'> {
  const found = command.match(/--shard[= ]\s*(?:'([^']*)'|"([^"]*)"|(\S+))/);
  const written = found?.[1] ?? found?.[2] ?? found?.[3];
  if (written === undefined) {
    return { shard: undefined, shardKeys: [] };
  }
  const shardKeys = [...written.matchAll(matrixValue)].map(([, key]) => key ?? '');
  const shard = written.replace(matrixValue, (_, key) => String(matrix[key] ?? ''));
  return { shard, shardKeys };
}

/** Every `vitest run` command in `text`, one for each line it stands on, in the order they stand. */
export function commandsIn(
  text: string,
  matrix: Readonly<Record<string, unknown>> = {},
): Command[] {
  const commands: Command[] = [];
  for (const line of text.split('\n')) {
    const at = line.search(vitestRun);
    if (at !== -1) {
      const command = line.slice(at);
      const filters = [...command.matchAll(/--project\s+(?:'([^']*)'|"([^"]*)"|(\S+))/g)];
      commands.push({
        filters: filters.map(([, single, double, bare]) => single ?? double ?? bare ?? ''),
        ...shardOf(command, matrix),
      });
    }
  }
  return commands;
}

/**
 * The combinations of a job's matrix: the product of its lists, none when it has no list, then
 * each `include` entry as a combination of its own. An entry that extends a combination of the lists, or an `exclude`, is
 * not expanded, and throws.
 */
function combinationsOf(matrix: Readonly<Record<string, unknown>>): Record<string, unknown>[] {
  const { include = [], exclude, ...lists } = matrix;
  if (exclude !== undefined) {
    throw new Error('The matrix has an exclude, which this reader does not expand.');
  }
  let combinations: Record<string, unknown>[] = Object.keys(lists).length === 0 ? [] : [{}];
  for (const [key, values] of Object.entries(lists)) {
    combinations = combinations.flatMap((combination) =>
      (values as unknown[]).map((value) => ({ ...combination, [key]: value })),
    );
  }
  const product = [...combinations];
  for (const entry of include as Record<string, unknown>[]) {
    const extended = product.some((combination) =>
      Object.keys(lists).every(
        (key) => !(key in entry) || isDeepStrictEqual(combination[key], entry[key]),
      ),
    );
    if (extended) {
      throw new Error(
        `An include entry extends a combination of the lists, which this reader does not expand: ${JSON.stringify(entry)}`,
      );
    }
    combinations.push(entry);
  }
  return combinations;
}

/** Whether a step with the condition `condition`, a conjunction of `matrix.<key> == '<value>'`, runs for `matrix`. */
function runsFor(condition: unknown, matrix: Readonly<Record<string, unknown>>): boolean {
  if (condition === undefined) {
    return true;
  }
  const terms = String(condition)
    .replace(/^\$\{\{|\}\}$/g, '')
    .split('&&');
  return terms.every((term) => {
    const tested = term.trim().match(/^matrix\.(\w+) == '([^']*)'$/);
    if (tested === null) {
      throw new Error(`The condition of a vitest step is no test of the matrix: ${condition}`);
    }
    return String(matrix[tested[1] ?? '']) === tested[2];
  });
}

/**
 * One leg of a job of CI: the job's name, the values of its matrix as the workflow writes them, the
 * `vitest run` commands of the steps that run for them, and the names of its run and its class
 * ([CLAUDE.md](../CLAUDE.md#repository) defines them).
 */
export type Leg = {
  readonly job: string;
  readonly matrix: Readonly<Record<string, unknown>>;
  readonly commands: Command[];
  readonly run: string;
  readonly class: string;
};

/** The matrix keys that name the release of a tool, on each of which a class runs once. */
export const toolKeys = ['node', 'npm'] as const;

/** A matrix key that names the release of a tool. */
export type ToolKey = (typeof toolKeys)[number];

/** The release of `tool` a leg runs on, if its matrix names one: the value as written, or the `version` of a mapping. */
export function releaseOf(leg: Leg, tool: ToolKey): unknown {
  const value = leg.matrix[tool];
  return typeof value === 'object' && value !== null ? Reflect.get(value, 'version') : value;
}

/** The jobs of a workflow, as far as this reader reads them. */
type Jobs = Record<
  string,
  { strategy?: { matrix: Record<string, unknown> }; steps: { if?: unknown; run?: unknown }[] }
>;

/** The legs of every job of CI that runs Vitest: the matrix combinations of each, with the commands of the steps whose `if` holds for it. */
export function legsOfCi(workflow: string): Leg[] {
  const legs: Leg[] = [];
  for (const [job, { strategy, steps }] of Object.entries(parse(workflow).jobs as Jobs)) {
    const vitestSteps = steps.filter(({ run }) => typeof run === 'string' && vitestRun.test(run));
    if (vitestSteps.length === 0) {
      continue;
    }
    if (strategy?.matrix === undefined) {
      throw new Error(
        `The job ${job} runs Vitest with no matrix, which this reader does not read.`,
      );
    }
    for (const matrix of combinationsOf(strategy.matrix)) {
      const commands = vitestSteps
        .filter((step) => runsFor(step.if, matrix))
        .flatMap((step) => commandsIn(String(step.run), matrix));
      legs.push(legOf(job, matrix, commands));
    }
  }
  return legs;
}

/** The leg of `job` that runs `commands` for `matrix`, named for its run and its class. */
function legOf(job: string, matrix: Readonly<Record<string, unknown>>, commands: Command[]): Leg {
  const shardKeys = commands.flatMap((command) => command.shardKeys);
  return {
    job,
    matrix,
    commands,
    run: nameOf(job, matrix, shardKeys),
    class: nameOf(job, matrix, [...shardKeys, ...toolKeys]),
  };
}

/** The name of a group of legs of `job`: the job, then its matrix values but those of the keys `apart`. */
function nameOf(
  job: string,
  matrix: Readonly<Record<string, unknown>>,
  apart: readonly string[],
): string {
  const kept = Object.entries(matrix).filter(([key]) => !apart.includes(key));
  return kept.length === 0 ? job : `${job} ${JSON.stringify(Object.fromEntries(kept), byKey)}`;
}

/** Writes each mapping with its keys sorted, so a name does not depend on the order the workflow writes them in. */
function byKey(_: string, value: unknown): unknown {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value).sort(([left], [right]) => (left < right ? -1 : 1)),
  );
}

/**
 * The legs of CI in their classes: the legs of one job with one `memory` value, which every other
 * matrix key either splits among legs (a `shard`) or repeats for each release of a tool (`npm`, `node`).
 */
export function legsByClass(legs: readonly Leg[]): Map<string, Leg[]> {
  const classes = new Map<string, Leg[]>();
  for (const leg of legs) {
    const { memory } = leg.matrix;
    const key = memory === undefined ? leg.job : `${leg.job} ${memory}`;
    classes.set(key, [...(classes.get(key) ?? []), leg]);
  }
  return classes;
}

/** The legs of one run together: those of the same job whose matrices match but for the keys `apart`, which split a run among legs or repeat it. */
export function legsMatchingBut(
  legs: readonly Leg[],
  apart: readonly string[],
): Map<string, Leg[]> {
  const groups = new Map<string, Leg[]>();
  for (const leg of legs) {
    const matrix = Object.entries(leg.matrix).filter(([key]) => !apart.includes(key));
    const key =
      matrix.length === 0 ? leg.job : `${leg.job} ${JSON.stringify(Object.fromEntries(matrix))}`;
    groups.set(key, [...(groups.get(key) ?? []), leg]);
  }
  return groups;
}
