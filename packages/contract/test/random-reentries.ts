import { z } from 'zod';
import { seededNext } from './random-schemas.ts';

/** How a schema of a reentry graph holds another: an `.optional()` field, an array, a union or a record. */
type Wrap = 'optional' | 'array' | 'union' | 'record';

const wraps: readonly Wrap[] = ['optional', 'array', 'union', 'record'];

/** The step a hold adds to a location, in the author's terms: none for an `.optional()` field. */
const stepText: Readonly<Record<Wrap, string>> = {
  optional: '',
  array: '[]',
  union: '<|1>',
  record: '{}',
};

/** One field of a schema of the graph: the schema it holds, and how. */
type Hold = { readonly to: number; readonly wrap: Wrap };

/**
 * A seeded graph of 3 to 11 object schemas, each holding one to three others and sometimes a
 * `z.date()`, most of them with an id, walked from three roots. It is drawn to meet a schema again
 * while the same schema is on the walk's path twice, and to fail a def inside a failing def.
 */
export type ReentryGraph = {
  readonly schemas: readonly z.ZodType[];
  readonly holds: readonly (readonly Hold[])[];
  readonly hasId: readonly boolean[];
  readonly hasDate: readonly boolean[];
  readonly roots: readonly number[];
};

/** The graph a seed draws, the same every run, so a failing draw can be replayed. */
export function reentryGraph(seed: number): ReentryGraph {
  const next = seededNext(seed);
  const size = 3 + Math.floor(next() * 9);
  const hasId: boolean[] = [];
  const hasDate: boolean[] = [];
  const holds: Hold[][] = [];
  for (let index = 0; index < size; index++) {
    hasId.push(next() < 0.65);
    holds.push(holdsOf(next, size));
    hasDate.push(next() < 0.45);
  }
  const roots = [0, size - 1, Math.floor(next() * size)];
  return { schemas: schemasOf(holds, hasId, hasDate), holds, hasId, hasDate, roots };
}

function holdsOf(next: () => number, size: number): Hold[] {
  const held: Hold[] = [];
  for (let count = 1 + Math.floor(next() * 3); count > 0; count--) {
    const to = Math.floor(next() * size);
    held.push({ to, wrap: wraps[Math.floor(next() * wraps.length)] ?? 'optional' });
  }
  return held;
}

function schemasOf(
  holds: readonly (readonly Hold[])[],
  hasId: readonly boolean[],
  hasDate: readonly boolean[],
): z.ZodType[] {
  const schemas: z.ZodType[] = [];
  for (const [index, held] of holds.entries()) {
    const shape: Record<string, z.ZodType> = {};
    for (const [field, { to, wrap }] of held.entries()) {
      Object.defineProperty(shape, `e${field}`, {
        enumerable: true,
        get: () => heldBy(wrap, schemaAt(schemas, to)),
      });
    }
    if (hasDate[index]) {
      shape['d'] = z.date();
    }
    const object = z.object(shape);
    schemas.push(hasId[index] ? object.meta({ id: `n${index}` }) : object);
  }
  return schemas;
}

function heldBy(wrap: Wrap, held: z.ZodType): z.ZodType {
  switch (wrap) {
    case 'optional':
      return held.optional();
    case 'array':
      return z.array(held).optional();
    case 'union':
      return z.union([z.string(), held]).optional();
    case 'record':
      return z.record(z.string(), held).optional();
  }
}

function schemaAt(schemas: readonly z.ZodType[], index: number): z.ZodType {
  const schema = schemas[index];
  if (schema === undefined) {
    throw new Error(`The graph holds a schema at ${index}.`);
  }
  return schema;
}

/** The schemas reached from `from` through one hold or more, `from` itself only if a hold leads back. */
function reachedFrom(graph: ReentryGraph, from: number): ReadonlySet<number> {
  const reached = new Set<number>();
  const pending = [from];
  for (let index = pending.pop(); index !== undefined; index = pending.pop()) {
    for (const { to } of graph.holds[index] ?? []) {
      if (!reached.has(to)) {
        reached.add(to);
        pending.push(to);
      }
    }
  }
  return reached;
}

/** Whether a schema lies on a cycle of the graph, one or more holds that lead back to it. */
export function isOnCycle(graph: ReentryGraph, index: number): boolean {
  return reachedFrom(graph, index).has(index);
}

/** Whether a schema is a `z.date()` holder itself or reaches one: the walk refuses it wherever it is used. */
export function reachesDate(graph: ReentryGraph, index: number): boolean {
  return [index, ...reachedFrom(graph, index)].some((held) => graph.hasDate[held] === true);
}

/** Whether two schemas with an id lie on one cycle and one holds a date: a def fails inside another. */
export function failsInsideGroup(graph: ReentryGraph): boolean {
  const ids = [...graph.hasId.keys()].filter((index) => graph.hasId[index] === true);
  return ids.some((outer) =>
    ids.some(
      (inner) =>
        inner !== outer &&
        graph.hasDate[inner] === true &&
        reachedFrom(graph, outer).has(inner) &&
        reachedFrom(graph, inner).has(outer),
    ),
  );
}

/** Where an anchor's plain walk refuses a cycle: the site of the anchor and the path inside it. */
export type CyclePlace = { readonly site: string; readonly location: string };

/** The cycles no id names that a plain walk of the graph meets, and how often it meets a schema its path holds twice. */
export type CycleMeetings = {
  /** The sites, an export `r0`, `r1` or `r2` or a def `n<i>`, and the paths, `exports.r0 e0.e2`, where the walk refuses a cycle. */
  readonly lines: ReadonlySet<string>;
  /** For each schema a cycle is met again at, the places the anchors meet it. */
  readonly metAt: ReadonlyMap<number, readonly CyclePlace[]>;
  /** How many times the walk meets a schema while its path already holds that schema twice. */
  readonly metOnPathTwice: number;
};

/** A walk of one anchor: what it remembers answers nothing in another. */
type Anchor = { readonly site: string; readonly remembered: Set<number> };

/** Where the walk stands: the anchor it walks, and the path inside it. */
type Standing = { readonly anchor: Anchor; readonly location: string };

type Meeting = {
  readonly graph: ReentryGraph;
  readonly lines: Set<string>;
  readonly metAt: Map<number, CyclePlace[]>;
  /** The schemas with an id already walked, which are walked once. */
  readonly walked: Set<number>;
  readonly path: number[];
  metOnPathTwice: number;
};

/**
 * What a plain depth-first walk of the graph refuses as a cycle no id names, in the order the
 * walker walks, read afresh from each anchor, a root or a schema with an id: a schema met again
 * with an id is a `ref`, one with no id on a cycle none of whose schemas has an id is refused there
 * and remembered with the cycle, and one on a cycle through an id is entered again. A schema with
 * an id is walked once.
 */
export function cycleMeetingsOf(graph: ReentryGraph): CycleMeetings {
  const meeting: Meeting = {
    graph,
    lines: new Set(),
    metAt: new Map(),
    walked: new Set(),
    path: [],
    metOnPathTwice: 0,
  };
  for (const [position, root] of graph.roots.entries()) {
    const anchor = { site: `exports.r${position}`, remembered: new Set<number>() };
    meet(meeting, { anchor, location: '' }, root);
  }
  return { lines: meeting.lines, metAt: meeting.metAt, metOnPathTwice: meeting.metOnPathTwice };
}

function meet(meeting: Meeting, standing: Standing, index: number): void {
  const { graph, path, walked } = meeting;
  const { anchor } = standing;
  if (walked.has(index) || anchor.remembered.has(index)) {
    return;
  }
  if (path.filter((held) => held === index).length >= 2) {
    meeting.metOnPathTwice++;
  }
  const closing = path.lastIndexOf(index);
  if (closing >= 0 && graph.hasId[index] === true) {
    return;
  }
  if (closing >= 0 && !path.slice(closing).some((held) => graph.hasId[held] === true)) {
    refuse(meeting, standing, index);
    for (const held of path.slice(closing)) {
      anchor.remembered.add(held);
    }
    return;
  }
  if (graph.hasId[index] !== true) {
    walkHolds(meeting, standing, index);
    return;
  }
  const inner = { site: `defs.n${index}`, remembered: new Set<number>() };
  walkHolds(meeting, { anchor: inner, location: '' }, index);
  walked.add(index);
}

function walkHolds(meeting: Meeting, { anchor, location }: Standing, index: number): void {
  meeting.path.push(index);
  for (const [field, { to, wrap }] of (meeting.graph.holds[index] ?? []).entries()) {
    const step = `e${field}${stepText[wrap]}`;
    const inside = location === '' ? step : `${location}.${step}`;
    meet(meeting, { anchor, location: inside }, to);
  }
  meeting.path.pop();
}

function refuse(meeting: Meeting, { anchor, location }: Standing, index: number): void {
  meeting.lines.add(`${anchor.site} ${location}`);
  const places = meeting.metAt.get(index) ?? [];
  places.push({ site: anchor.site, location });
  meeting.metAt.set(index, places);
}
