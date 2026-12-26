import type { $ZodType } from 'zod/v4/core';
import {
  byCodePoint,
  type DefStanding,
  type Memo,
  type NotAllowed,
  siteTextOf,
  stepListOf,
} from '../walker/index.ts';
import type { NotAllowedFailure } from './failures.ts';
import { type ToldAt, toldAtOf } from './told-at.ts';

/** A refusal told where the author reads it, every site that reaches it, and its schema's standing at a `defs.<id>`. */
type Told = ToldAt & { readonly refusal: NotAllowed; readonly standing: DefStanding | undefined };

type DefStandings = ReadonlyMap<$ZodType, DefStanding>;

/**
 * What the walk refused, as one line for each construct of each schema: at its `defs.<id>` for
 * what sits inside a schema with an id, else at the first place in code point order, with the
 * other sites that reach it.
 */
export function notAllowedFailuresOf(
  refusals: readonly NotAllowed[],
  memoOf: ReadonlyMap<NotAllowed, Memo>,
  standings: DefStandings,
): readonly NotAllowedFailure[] {
  const unique = [...new Set(refusals)];
  const places = toldAtOf(unique, memoOf);
  const told = unique.map((refusal) => toldOf(refusal, places, standings));
  const bySchema = groupedBy(
    told,
    ({ refusal }) => refusal.schema,
    ({ refusal }) => refusal.construct,
  );
  const firsts = bySchema.map(firstOfGroup);
  const byLine = groupedBy(
    firsts,
    ({ rank }) => rank,
    ({ refusal }) => refusal.construct,
  );
  return byLine.map(firstOfGroup).map(failureOf);
}

/** A refusal at the place it is told. */
function toldOf(
  refusal: NotAllowed,
  places: ReadonlyMap<NotAllowed, ToldAt>,
  standings: DefStandings,
): Told {
  const placed = places.get(refusal);
  if (placed === undefined) {
    throw new Error('A refusal is told at no place: a bug.');
  }
  const { anchor } = placed.at;
  const standing = anchor === undefined ? undefined : standings.get(anchor);
  return { ...placed, refusal, standing };
}

/** The items grouped by two keys, the groups in the order each was first met. */
function groupedBy<Item, Outer>(
  items: readonly Item[],
  outerOf: (item: Item) => Outer,
  innerOf: (item: Item) => string,
): readonly (readonly Item[])[] {
  const byOuter = new Map<Outer, Map<string, Item[]>>();
  const groups: Item[][] = [];
  for (const item of items) {
    const byInner = byOuter.get(outerOf(item)) ?? new Map<string, Item[]>();
    byOuter.set(outerOf(item), byInner);
    const same = byInner.get(innerOf(item));
    if (same === undefined) {
      const group = [item];
      byInner.set(innerOf(item), group);
      groups.push(group);
    } else {
      same.push(item);
    }
  }
  return groups;
}

/**
 * One telling for a group, with every site of the group once: at the first place in code point
 * order, of those at one `defs.<id>` the one whose schema stands first, else the first met.
 */
function firstOfGroup(group: readonly Told[]): Told {
  const [first, ...others] = [...group].sort(byPlace);
  if (first === undefined) {
    throw new Error('A construct that is not allowed is reached from at least one place: a bug.');
  }
  const sites = new Map(first.sites);
  for (const told of others) {
    for (const [text, site] of told.sites) {
      sites.set(text, site);
    }
  }
  return { ...first, sites };
}

function byPlace(left: Told, right: Told): number {
  return left.rank - right.rank || (left.standing?.rank ?? 0) - (right.standing?.rank ?? 0);
}

function failureOf({ refusal, at, sites, standing }: Told): NotAllowedFailure {
  const { construct, instead, origin } = refusal;
  return {
    kind: 'not-allowed',
    site: at.site,
    steps: stepListOf(at.steps),
    construct,
    ...(instead !== undefined && { instead }),
    declaration: standing === undefined ? at.declaration : standing.declaration,
    alsoIn: [...sites]
      .filter(([text]) => text !== siteTextOf(at.site))
      .sort(([left], [right]) => byCodePoint(left, right))
      .map(([, site]) => site),
    origin: origin ?? standing?.origin,
  };
}
