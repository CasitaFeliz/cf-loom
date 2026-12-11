import { isDeepStrictEqual } from 'node:util';
import { describe, expect, it } from 'vitest';
import { stringify } from 'yaml';
import { type Leg, legsOfCi, toolKeys } from './ci-legs.ts';

type Entry = Readonly<Record<string, unknown>>;

/**
 * The values the generator draws for each key: a class key (`memory`), a key that is no tool and
 * repeats a class (`os`), the tool keys written plain or as mappings in either key order, and two
 * keys a `--shard` may read (`shard`, `part`); `undefined` leaves the key out.
 */
const drawn: Readonly<Record<string, readonly unknown[]>> = {
  memory: ['light', 'growth'],
  os: [undefined, 'linux'],
  node: ['24.16.0', '26.15.0', { version: '24.16.0', sha256: 'aa' }],
  npm: [
    undefined,
    '12.2.1',
    { version: '12.2.1', sha256: 'bb' },
    { sha256: 'bb', version: '12.2.1' },
  ],
  shard: [undefined, '1/2', '2/2'],
  part: [undefined, '1/2'],
};

/** Every `include` entry of the values `drawn`, each written with its keys in the generator's order and reversed. */
function generatedEntries(): Entry[] {
  let combinations: [string, unknown][][] = [[]];
  for (const [key, values] of Object.entries(drawn)) {
    combinations = combinations.flatMap((combination) =>
      values.map((value): [string, unknown][] => [...combination, [key, value]]),
    );
  }
  const entries: Entry[] = [];
  for (const combination of combinations) {
    const written = combination.filter(([, value]) => value !== undefined);
    entries.push(Object.fromEntries(written));
    entries.push(Object.fromEntries(written.reverse()));
  }
  return entries;
}

/** A workflow of one job whose matrix is `entries`, with one Vitest step whose `--shard` reads `shardKey`, or none. */
function aWorkflow(entries: readonly Entry[], shardKey: string | undefined): string {
  const shard = shardKey === undefined ? '' : ` --shard='\${{ matrix.${shardKey} }}'`;
  const run = `pnpm vitest run --project p${shard}`;
  const workflow = {
    jobs: { check: { strategy: { matrix: { include: entries } }, steps: [{ run }] } },
  };
  return stringify(workflow, { aliasDuplicateObjects: false });
}

/** `entry` without the keys `apart`. */
function without(entry: Entry, apart: readonly string[]): Entry {
  return Object.fromEntries(Object.entries(entry).filter(([key]) => !apart.includes(key)));
}

/** The shapes, plain or mapping, in which `entries` write each tool key. */
function toolShapesOf(entries: readonly Entry[]): Record<string, string[]> {
  const shapes: Record<string, string[]> = {};
  for (const tool of toolKeys) {
    const written = entries.map((entry) => entry[tool]).filter((value) => value !== undefined);
    const kinds = written.map((value) => (typeof value === 'object' ? 'mapping' : 'plain'));
    shapes[tool] = [...new Set(kinds)].sort();
  }
  return shapes;
}

/** A leg read from a generated entry, beside what the oracle says of the entry: its matrix without its shard keys, and also without the tool keys. */
type Reading = {
  readonly leg: Leg;
  readonly keyOrder: string;
  readonly runOracle: Entry;
  readonly classOracle: Entry;
};

/** The legs of a workflow of `entries` whose `--shard` reads `shardKey`, each beside the oracle's view of its entry. */
function readingsOf(entries: readonly Entry[], shardKey: string | undefined): Reading[] {
  const shardKeys = shardKey === undefined ? [] : [shardKey];
  const legs = legsOfCi(aWorkflow(entries, shardKey));
  return entries.map((entry, index) => ({
    leg: legs[index] as Leg,
    keyOrder: Object.keys(entry).join(),
    runOracle: without(entry, shardKeys),
    classOracle: without(entry, [...shardKeys, ...toolKeys]),
  }));
}

/** How pairs of legs compare with the oracle: the pairs that disagree, the first of them, and the pairs of the two kinds the generator must draw. */
type Pairing = {
  mismatches: number;
  firstMismatches: string[];
  sameRunReordered: number;
  sameClassOtherRun: number;
};

/** Compares one pair of legs with the oracle, adding to `pairing`. */
function comparePair(left: Reading, right: Reading, pairing: Pairing): void {
  const sameRun = isDeepStrictEqual(left.runOracle, right.runOracle);
  const sameClass = isDeepStrictEqual(left.classOracle, right.classOracle);
  pairing.sameRunReordered += sameRun && left.keyOrder !== right.keyOrder ? 1 : 0;
  pairing.sameClassOtherRun += sameClass && !sameRun ? 1 : 0;
  const agrees =
    (left.leg.run === right.leg.run) === sameRun &&
    (left.leg.class === right.leg.class) === sameClass;
  if (agrees) {
    return;
  }
  pairing.mismatches += 1;
  if (pairing.firstMismatches.length < 3) {
    pairing.firstMismatches.push(
      `${left.leg.run} | ${left.leg.class} and ${right.leg.run} | ${right.leg.class}`,
    );
  }
}

describe("the runs and classes of CI's legs", () => {
  it('two legs share a run exactly when their matrices are equal but for the keys their --shard reads, and a class exactly when they are also equal but for the release of a tool, over every entry the generator builds, which draws every tool key', () => {
    const entries = generatedEntries();
    const pairing: Pairing = {
      mismatches: 0,
      firstMismatches: [],
      sameRunReordered: 0,
      sameClassOtherRun: 0,
    };

    for (const shardKey of ['shard', 'part', undefined]) {
      const readings = readingsOf(entries, shardKey);
      for (const left of readings) {
        for (const right of readings) {
          comparePair(left, right, pairing);
        }
      }
    }

    expect({ entries: entries.length, toolShapes: toolShapesOf(entries), ...pairing }).toEqual({
      entries: 576,
      toolShapes: Object.fromEntries(toolKeys.map((tool) => [tool, ['mapping', 'plain']])),
      mismatches: 0,
      firstMismatches: [],
      sameRunReordered: 7200,
      sameClassOtherRun: 72576,
    });
  });
});
