import { describe, expect, test } from 'vitest';
import { collectedOnce } from './collected.ts';
import { cpuRatioOf, orderOf, orders, smallestRatioOf } from './growth.ts';

const sizes = { small: 2_000, large: 16_000 };

const namesBySize = new Map<number, readonly string[]>();
const setsBySize = new Map<number, ReadonlySet<string>>();

/** `size` distinct names, built once per size so that every fixture of a size shares them. */
function namesOf(size: number): readonly string[] {
  const names = namesBySize.get(size) ?? Array.from({ length: size }, (_, index) => `name${index}`);
  namesBySize.set(size, names);
  return names;
}

/** The names of `size` in a set, built once per size. */
function setOfNamesOf(size: number): ReadonlySet<string> {
  const set = setsBySize.get(size) ?? new Set(namesOf(size));
  setsBySize.set(size, set);
  return set;
}

/** A read of each name once: n steps. */
function readingEachName(size: number) {
  const names = namesOf(size);
  return () => names.map((name) => name.length);
}

/** A scan of every name, for an absent name at one name in `every`: n²/every comparisons. */
function scanningAtEvery(every: number) {
  return (size: number) => {
    const names = namesOf(size);
    return () => {
      let found = 0;
      for (let index = 0; index < size; index += every) {
        found += names.includes(`absent${index}`) ? 1 : 0;
      }
      return found;
    };
  };
}

/** A thousand lookups in a set of the names: the same steps at every size. */
function lookingUpThousandNames(size: number) {
  const names = setOfNamesOf(size);
  return () => {
    let found = 0;
    for (let index = 0; index < 1_000; index++) {
      found += names.has(`name${index}`) ? 1 : 0;
    }
    return found;
  };
}

/** A scan of the names for each of them, absent, over a fortieth of the size: n²/1,600 comparisons, a run under a tick of the CPU clock. */
function scanningFortiethOfNames(size: number) {
  const names = namesOf(size / 40);
  return () => {
    let found = 0;
    for (const name of names) {
      found += names.includes(`absent${name}`) ? 1 : 0;
    }
    return found;
  };
}

/**
 * `prepare`, whose first `times` runs at `waitingSize` each wait a quarter of a second for a core,
 * as a preempted run does: they take wall time and no CPU time.
 */
function waitingAtFirst(
  prepare: (size: number) => () => unknown,
  waitingSize: number,
  times: number,
) {
  let waits = 0;
  return (size: number) => {
    const call = prepare(size);
    return () => {
      if (size === waitingSize && waits < times) {
        waits++;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250);
      }
      return call();
    };
  };
}

/** A walk of every subset of `size` items, counting the members of each: n times 2 to the n steps. */
function walkingEverySubset(size: number) {
  return () => {
    let members = 0;
    for (let subset = 0; subset < 2 ** size; subset++) {
      for (let item = 0; item < size; item++) {
        members += Math.floor(subset / 2 ** item) % 2;
      }
    }
    return members;
  };
}

const fixtureDoubles = 8_192;
const fixtureBytes = fixtureDoubles * Float64Array.BYTES_PER_ELEMENT;

/** One try of `orderOf`: the heap in use when it began, after a full collection, and the fixtures it built. */
type Try = { readonly heapUsedAtStart: number; fixtures: number };

/**
 * Fixtures of 8,192 doubles on the heap, 64 KB each, whose run reads them for about `size`
 * milliseconds, and the tries they were built for: a build after a run begins a try.
 */
function fixturesOfTries() {
  const tries: Try[] = [];
  let current: Try = { heapUsedAtStart: 0, fixtures: 0 };
  let ranSinceBuild = true;
  const prepare = (size: number) => {
    if (ranSinceBuild) {
      ranSinceBuild = false;
      collectedOnce();
      current = { heapUsedAtStart: process.memoryUsage().heapUsed, fixtures: 0 };
      tries.push(current);
    }
    current.fixtures++;
    const fixture = Array.from({ length: fixtureDoubles }, (_, index) => index + 0.5);
    return () => {
      ranSinceBuild = true;
      let sum = 0;
      for (let pass = 0; pass < size * 122; pass++) {
        for (const value of fixture) {
          sum += value;
        }
      }
      return sum;
    };
  };
  return { prepare, tries };
}

/** How many times a run costs before V8 optimizes it what it costs after, as a span of `readingEachName` was seen to. */
const unoptimizedCost = 6;

const heapReadEvery = 16_384;

/** The bytes an array holds for each reference it lists. */
const slotBytes = Float64Array.BYTES_PER_ELEMENT;

/**
 * A step of 512 additions, which takes tens of nanoseconds, as a call, with the most heap in use
 * that one of its runs saw, read once in every 16,384 runs.
 */
function stepSeeingTheHeap() {
  const seen = { runs: 0, mostHeapUsed: 0 };
  const call = () => {
    seen.runs++;
    if (seen.runs % heapReadEvery === 0) {
      seen.mostHeapUsed = Math.max(seen.mostHeapUsed, process.memoryUsage().heapUsed);
    }
    return additionsOfTheStep();
  };
  return { call, seen };
}

/** The 512 additions of the step, as a call that reads no heap. */
function additionsOfTheStep() {
  let sum = 0;
  for (let index = 0; index < 512; index++) {
    sum += index;
  }
  return sum;
}

/**
 * `prepare`, whose runs at every size do `unoptimizedCost` times their work until the third span of
 * the large size begins, as they do when V8 optimizes the code both sizes run in the middle of a
 * search.
 */
function optimizedAtThirdLargeSpan(prepare: (size: number) => () => unknown) {
  let largeSpans = 0;
  let lastSize = sizes.small;
  return (size: number) => {
    const call = prepare(size);
    return () => {
      largeSpans += size === sizes.large && lastSize !== size ? 1 : 0;
      lastSize = size;
      let result: unknown;
      for (let pass = 0; pass < (largeSpans < 3 ? unoptimizedCost : 1); pass++) {
        result = call();
      }
      return result;
    };
  };
}

/** The spans of nine measurements: one of the call for each, and the reference's before, between and after them. */
const mostSpans = 19;

/** Each place in a search where the speed of both sides can change once, before its span `before`, and each direction. */
const speedChanges = [true, false].flatMap((startsUnoptimized) =>
  Array.from({ length: mostSpans - 1 }, (_, index) => ({ startsUnoptimized, before: index + 2 })),
);

/** A change before the first span, so every span of a search runs at one speed. */
const unchangingSpeed = { startsUnoptimized: true, before: 1 };

/**
 * Timers of a call that costs 8 and a reference that costs 1, both `unoptimizedCost` times as much
 * on one side of `change`, with the spans they timed.
 */
function timersChangingSpeed(change: (typeof speedChanges)[number]) {
  const timed = { spans: 0 };
  const timerOf = (cost: number) => () => {
    timed.spans++;
    return timed.spans < change.before === change.startsUnoptimized ? unoptimizedCost * cost : cost;
  };
  return { call: timerOf(8), reference: timerOf(1), timed };
}

describe('smallestRatioOf', () => {
  test.each(speedChanges)(
    'a ratio of 8 never reads low when the speed of both sides changes before span $before, unoptimized first: $startsUnoptimized',
    (change) => {
      const { call, reference } = timersChangingSpeed(change);

      const ratio = smallestRatioOf(call, reference, 8);

      expect(ratio).toBeGreaterThanOrEqual(8);
    },
  );

  test('a measurement that reads high is answered by the next', () => {
    const { call, reference } = timersChangingSpeed({ startsUnoptimized: false, before: 2 });

    const ratio = smallestRatioOf(call, reference, 9);

    expect(ratio).toBe(8);
  });

  test('a search whose measurements are all at the bound takes nine, in 19 spans', () => {
    const { call, reference, timed } = timersChangingSpeed(unchangingSpeed);

    smallestRatioOf(call, reference, 8);

    expect(timed.spans).toBe(mostSpans);
  });

  test('a search stops at the first measurement under the bound, after three spans', () => {
    const { call, reference, timed } = timersChangingSpeed(unchangingSpeed);

    smallestRatioOf(call, reference, 9);

    expect(timed.spans).toBe(3);
  });
});

describe('orderOf', () => {
  test('a read of each name once is under the linear order', () => {
    const order = orderOf(readingEachName, sizes, orders.linear);

    expect(order).toBeLessThan(orders.linear);
  });

  test('a read of each name once reaches the flat order', () => {
    const order = orderOf(readingEachName, sizes, orders.flat);

    expect(order).toBeGreaterThanOrEqual(orders.flat);
  });

  test('a quadratic scan of a fortieth of the names, whose first runs at the large size wait for a core, reaches the linear order', () => {
    const waiting = waitingAtFirst(scanningFortiethOfNames, sizes.large, 3);

    const order = orderOf(waiting, sizes, orders.linear);

    expect(order).toBeGreaterThanOrEqual(orders.linear);
  });

  test('a read of each name once, whose first runs at the large size wait for a core, reaches the flat order', () => {
    const waiting = waitingAtFirst(readingEachName, sizes.large, 3);

    const order = orderOf(waiting, sizes, orders.flat);

    expect(order).toBeGreaterThanOrEqual(orders.flat);
  });

  test('a read of each name once, whose first 18 runs at the small size wait for a core, reaches the flat order', () => {
    const waiting = waitingAtFirst(readingEachName, sizes.small, 18);

    const order = orderOf(waiting, sizes, orders.flat);

    expect(order).toBeGreaterThanOrEqual(orders.flat);
  });

  test.each([1, 8])('a scan of the names at one name in %i reaches the linear order', (every) => {
    const order = orderOf(scanningAtEvery(every), sizes, orders.linear);

    expect(order).toBeGreaterThanOrEqual(orders.linear);
  });

  test('a thousand lookups in a set of the names are under the flat order', () => {
    const order = orderOf(lookingUpThousandNames, sizes, orders.flat);

    expect(order).toBeLessThan(orders.flat);
  });

  test('a walk of every subset reaches the polynomial order at twice the size', () => {
    const order = orderOf(walkingEverySubset, { small: 8, large: 16 }, orders.polynomial);

    expect(order).toBeGreaterThanOrEqual(orders.polynomial);
  });

  test('a read of each name once, optimized as the third span of the large size begins, reaches the flat order', () => {
    const reading = optimizedAtThirdLargeSpan(readingEachName);

    const order = orderOf(reading, sizes, orders.flat);

    expect(order).toBeGreaterThanOrEqual(orders.flat);
  });

  test("a try holds none of an earlier try's fixtures", () => {
    const { prepare, tries } = fixturesOfTries();

    orderOf(prepare, { small: 1, large: 8 }, orders.linear);

    const heapAtStarts = tries.map(({ heapUsedAtStart }) => heapUsedAtStart);
    const heldByLaterTries = Math.max(...heapAtStarts) - Math.min(...heapAtStarts);
    const largestTryBytes = Math.max(...tries.map(({ fixtures }) => fixtures)) * fixtureBytes;
    expect(heldByLaterTries).toBeLessThan(largestTryBytes / 2);
  });

  test("a bound of a test's own is refused", () => {
    const reading = (size: number) => () => size;

    // @ts-expect-error TS2345 a growth test asserts one of the orders, never a bound of its own
    const refused = () => orderOf(reading, sizes, 13);

    expect(refused).toBeTypeOf('function');
  });
});

describe('cpuRatioOf', () => {
  test('a read of 16,000 names takes at least twice the CPU time of a read of 2,000', () => {
    const large = readingEachName(16_000);
    const small = readingEachName(2_000);

    const ratio = cpuRatioOf(large, small, 2);

    expect(ratio).toBeGreaterThanOrEqual(2);
  });

  test('a read of 16,000 names, optimized with a read of 2,000 as its third span begins, takes at least three times the CPU time', () => {
    const reading = optimizedAtThirdLargeSpan(readingEachName);

    const ratio = cpuRatioOf(reading(sizes.large), reading(sizes.small), 3);

    expect(ratio).toBeGreaterThanOrEqual(3);
  });

  test('a call of tens of nanoseconds holds no memory for each of its runs', () => {
    const { call, seen } = stepSeeingTheHeap();
    collectedOnce();
    const heapUsedBefore = process.memoryUsage().heapUsed;

    cpuRatioOf(call, additionsOfTheStep, 2);

    const heldForEachRun = (seen.mostHeapUsed - heapUsedBefore) / seen.runs;
    expect(heldForEachRun).toBeLessThan(slotBytes / 2);
  });
});
