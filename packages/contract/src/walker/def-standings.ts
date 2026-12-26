import type * as core from 'zod/v4/core';
import { byCodePoint } from './canonical-json.ts';
import { type Place, siteTextOf } from './location.ts';
import type { Origin } from './nodes.ts';
import type { Reached } from './walked.ts';

/** A schema with its own id, reached at a place, as `walkSchema` records each reach. */
export type IdReach = { readonly schema: core.$ZodType; readonly id: string; readonly at: Reached };

/** How the lines placed at one schema's `defs.<id>` name the file and the package around it. */
export type DefStanding = {
  /** The first declaration, by its site's text in code point order, that reaches the schema directly or through other schemas with an id; of one site text, the first walked. */
  readonly declaration: unknown;
  /** The schema's own origin, else the least origin text in code point order around any of its reaches, a reach inside another such schema taking that schema's. */
  readonly origin: Origin | undefined;
  /** Its place among the standings of one walk, in code point order of the sites that give them, so a line of several schemas takes the first. */
  readonly rank: number;
};

/** The standing of each schema with its own id, of one walk. */
export type DefStandings = ReadonlyMap<core.$ZodType, DefStanding>;

/** The standing a place takes: that of its schema at a `defs.<id>`, none elsewhere. */
export function standingOf({ anchor }: Place, standings: DefStandings): DefStanding | undefined {
  return anchor === undefined ? undefined : standings.get(anchor);
}

/** The declaration a line at a place is filed in: at a `defs.<id>` its schema's standing one, else the place's own. */
export function filedDeclarationOf(at: Place, standings: DefStandings): unknown {
  const standing = standingOf(at, standings);
  return standing === undefined ? at.declaration : standing.declaration;
}

/** The reaches made inside each schema with an id, of whichever schema. */
type Held = ReadonlyMap<core.$ZodType, readonly IdReach[]>;

/** A value a reach gives its schema, and the text that puts it before the others. */
type Source<Value> = {
  readonly schema: core.$ZodType;
  readonly text: string;
  readonly value: Value;
};

/** The standing of each schema with its own id, from every place the walk reached it. */
export function defStandingsOf(reaches: readonly IdReach[]): DefStandings {
  const held = heldOf(reaches);
  const declarations = declarationsOf(reaches, held);
  const origins = originsOf(reaches, held);
  const ranked = [...declarations].map(([schema, declaration], rank) => {
    const standing = { declaration, origin: origins.get(schema), rank };
    return [schema, standing] as const;
  });
  return new Map(ranked);
}

function heldOf(reaches: readonly IdReach[]): Held {
  const held = new Map<core.$ZodType, IdReach[]>();
  for (const reach of reaches) {
    const { anchor } = reach.at;
    if (anchor !== undefined) {
      const inside = held.get(anchor) ?? [];
      inside.push(reach);
      held.set(anchor, inside);
    }
  }
  return held;
}

/** The declaration of each schema: the sources are the reaches made from a declaration itself. */
function declarationsOf(
  reaches: readonly IdReach[],
  held: Held,
): ReadonlyMap<core.$ZodType, unknown> {
  const direct = reaches.filter(({ at }) => at.anchor === undefined);
  const sources = direct.map(({ schema, at }) => ({
    schema,
    text: siteTextOf(at.site),
    value: at.declaration,
  }));
  return floodedFrom(sources, (schema) => held.get(schema) ?? []);
}

/** The origin of each schema that has one: a reach with no origin of its own takes that of the schema it is made in. */
function originsOf(reaches: readonly IdReach[], held: Held): ReadonlyMap<core.$ZodType, Origin> {
  const sources: Source<Origin>[] = [];
  for (const { schema, at } of reaches) {
    if (at.origin !== undefined) {
      sources.push({ schema, text: at.origin, value: at.origin });
    }
  }
  return floodedFrom(sources, (schema) =>
    (held.get(schema) ?? []).filter(({ at }) => at.origin === undefined),
  );
}

/**
 * Each schema given the value of the first source, in code point order of its text and then as
 * given, that leads to it, each assigned once.
 */
function floodedFrom<Value>(
  sources: readonly Source<Value>[],
  heldIn: (schema: core.$ZodType) => readonly IdReach[],
): ReadonlyMap<core.$ZodType, Value> {
  const assigned = new Map<core.$ZodType, Value>();
  for (const source of [...sources].sort((left, right) => byCodePoint(left.text, right.text))) {
    const pending = [source.schema];
    for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
      if (!assigned.has(next)) {
        assigned.set(next, source.value);
        for (const { schema } of heldIn(next)) {
          pending.push(schema);
        }
      }
    }
  }
  return assigned;
}
