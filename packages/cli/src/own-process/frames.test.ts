import { serialize, setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { describe, expect, test } from 'vitest';
import { orderOf, orders } from '../../../contract/test/growth.ts';
import { seededNext } from '../../../contract/test/random-schemas.ts';
import { bytesOf, type Frame, frameReaderOf } from './index.ts';

const kibibyte = 1_024;
const pipeChunk = 64 * kibibyte;

/** Where a cut between two chunks can fall in a stream of frames. */
type Place = 'boundary' | 'header' | 'character' | 'body';

const texts = [
  '',
  'Wrote contract.snapshot.json\n',
  'é, 漢 and 🙂\n',
  'one line\n',
  'line\nafter line\n',
  'x'.repeat(300),
];
const findings = [
  Buffer.alloc(0),
  serialize({ lines: ['Wrote contract.snapshot.json'] }),
  serialize({ fields: { version: undefined }, ending: { status: 1, stderr: ['é'] } }),
];

/** A frame as plain values, so two frames compare by their bytes. */
function shownOf(frame: Frame): Record<string, unknown> {
  switch (frame.kind) {
    case 'finding':
      return {
        kind: frame.kind,
        text: frame.text.toString('hex'),
        finding: frame.finding.toString('hex'),
      };
    case 'end': {
      const { status, stdout, stderr } = frame;
      return {
        kind: frame.kind,
        status,
        stdout: stdout.toString('hex'),
        stderr: stderr.toString('hex'),
      };
    }
  }
}

/** A sequence of finding frames drawn from the texts and findings above, ended by an end frame of the status. */
function aSequence(next: () => number, status: number): Frame[] {
  const pick = <Value>(values: readonly Value[]): Value =>
    values[Math.floor(next() * values.length)] as Value;
  const frames: Frame[] = [];
  const count = Math.floor(next() * 4);
  for (let at = 0; at < count; at++) {
    frames.push({ kind: 'finding', text: Buffer.from(pick(texts)), finding: pick(findings) });
  }
  const [stdout, stderr] = [Buffer.from(pick(texts)), Buffer.from(pick(texts))];
  frames.push({ kind: 'end', status, stdout, stderr });
  return frames;
}

/** The places of a stream's bytes, by where each frame's header and texts lie in it. */
function placesOf(frames: readonly Frame[]): Place[] {
  const places: Place[] = [];
  for (const frame of frames) {
    const [header, ...bodies] = bytesOf(frame);
    places.push('boundary');
    for (let at = 1; at < (header?.length ?? 0); at++) {
      places.push('header');
    }
    for (const body of bodies) {
      const isText = frame.kind === 'end' || body === frame.text;
      for (const byte of body) {
        places.push(isText && (byte & 0xc0) === 0x80 ? 'character' : 'body');
      }
    }
  }
  return places;
}

/** The chunks a stream arrives in: cut before every byte, or before the offsets drawn. */
function chunksOf(stream: Buffer, cuts: readonly number[]): Buffer[] {
  const chunks: Buffer[] = [];
  let start = 0;
  for (const cut of [...cuts, stream.length]) {
    chunks.push(stream.subarray(start, cut));
    start = cut;
  }
  return chunks;
}

function readFrom(chunks: readonly Buffer[]): Frame[] {
  const read: Frame[] = [];
  const reader = frameReaderOf((frame) => read.push(frame));
  for (const chunk of chunks) {
    reader(chunk);
  }
  return read;
}

/** The cuts of a draw: before every byte, or before a tenth of the offsets drawn. */
function cutsOf(next: () => number, places: readonly Place[], everyByte: boolean): number[] {
  if (everyByte) {
    return places.map((_, at) => at).slice(1);
  }
  const drawn = new Set(places.map(() => Math.floor(next() * places.length)));
  const kept = [...drawn].filter((cut) => cut > 0 && next() < 0.1);
  return kept.sort((left, right) => left - right);
}

/** One drawn sequence, read back from the chunks drawn: whether it reads as written, and what it covered. */
function aRoundTrip(next: () => number, drawn: number) {
  const frames = aSequence(next, drawn % 4);
  const stream = Buffer.concat(frames.flatMap(bytesOf));
  const places = placesOf(frames);
  const everyByte = drawn % 10 === 0;
  const cuts = cutsOf(next, places, everyByte);
  const read = readFrom(chunksOf(stream, cuts));
  const isSame = JSON.stringify(read.map(shownOf)) === JSON.stringify(frames.map(shownOf));
  const kinds = frames.map((frame) => (frame.kind === 'end' ? `end ${frame.status}` : 'finding'));
  const cutPlaces = cuts.map((cut) => places[cut] ?? 'past the end');
  const covered = [...kinds, ...cutPlaces, everyByte ? 'single bytes' : 'drawn cuts'];
  return { isSame, covered };
}

describe('the frames a process that runs the project’s code sends', () => {
  test('every sequence of frames reads back as written, whatever chunks it arrives in', () => {
    const next = seededNext(657);
    const covered = new Set<string>();
    const mismatches: number[] = [];

    for (let drawn = 0; drawn < 400; drawn++) {
      const roundTrip = aRoundTrip(next, drawn);
      if (!roundTrip.isSame) {
        mismatches.push(drawn);
      }
      for (const place of roundTrip.covered) {
        covered.add(place);
      }
    }

    expect(mismatches).toEqual([]);
    expect([...covered].sort()).toEqual(
      [
        'finding',
        'end 0',
        'end 1',
        'end 2',
        'end 3',
        'boundary',
        'header',
        'character',
        'body',
        'single bytes',
        'drawn cuts',
      ].sort(),
    );
  });

  test.each([
    ['an unknown tag', 'q 0 0\n'],
    ['a missing number', 'f 0\n'],
    ['an extra number', 'x 0 0 0 0\n'],
    ['a number with a sign', 'f +1 0\n'],
    ['a negative number', 'x -1 0 0\n'],
    ['a fraction', 'f 1.5 0\n'],
    ['a letter', 'f 1a 0\n'],
    ['one past the largest safe integer', `f ${Number.MAX_SAFE_INTEGER + 1} 0\n`],
    ['an empty header', '\n'],
  ])('bytes that no frame begins with make the reader throw: %s', (_, header) => {
    const reader = frameReaderOf(() => undefined);

    const reading = () => reader(Buffer.from(header));

    expect(reading).toThrow(
      "the process that runs the project's code sent bytes no frame begins with",
    );
  });

  test('a frame cut short is never read', () => {
    const frame: Frame = {
      kind: 'end',
      status: 0,
      stdout: Buffer.from('Wrote x\n'),
      stderr: Buffer.alloc(0),
    };
    const stream = Buffer.concat(bytesOf(frame));

    const read = [1, 3, stream.length - 1].map((length) => readFrom([stream.subarray(0, length)]));

    expect(read).toEqual([[], [], []]);
  });
});

/** The chunks of a stream cut every `every` bytes. */
function cutEvery(stream: Buffer, every: number): Buffer[] {
  const count = Math.ceil(stream.length / every) - 1;
  return chunksOf(
    stream,
    Array.from({ length: count }, (_, at) => (at + 1) * every),
  );
}

function anEndOf(size: number): Buffer {
  const stdout = Buffer.alloc(size, 'x');
  return Buffer.concat(bytesOf({ kind: 'end', status: 0, stdout, stderr: Buffer.alloc(0) }));
}

function findingFramesOf(count: number): Buffer {
  const frames = Array.from({ length: count }, (_, at) => ({
    kind: 'finding' as const,
    text: Buffer.from(`Wrote src/file-${at}.ts\n`),
    finding: serialize({ lines: [`Wrote src/file-${at}.ts`] }),
  }));
  return Buffer.concat(frames.flatMap(bytesOf));
}

/**
 * A growth fixture built once per size and read by every run, since reading leaves the chunks as
 * they were and keeps nothing a later run could find.
 */
function readingOf(chunksFor: (size: number) => Buffer[]) {
  const chunksBySize = new Map<number, Buffer[]>();
  return (size: number) => {
    const chunks = chunksBySize.get(size) ?? chunksFor(size);
    chunksBySize.set(size, chunks);
    return () => readFrom(chunks).length;
  };
}

describe('the time the frame reader takes', () => {
  test('one end frame grows linearly in its bytes, in chunks of 64 KiB', () => {
    const reading = readingOf((size) => cutEvery(anEndOf(size), pipeChunk));

    const order = orderOf(
      reading,
      { small: 256 * kibibyte, large: 2_048 * kibibyte },
      orders.linear,
    );

    expect(order).toBeLessThan(orders.linear);
  });

  test('a run of finding frames grows linearly in their count', () => {
    const reading = readingOf((size) => cutEvery(findingFramesOf(size), pipeChunk));

    const order = orderOf(reading, { small: 1_000, large: 8_000 }, orders.linear);

    expect(order).toBeLessThan(orders.linear);
  });

  test('one frame that arrives a byte at a time grows linearly in its bytes', () => {
    const reading = readingOf((size) => cutEvery(anEndOf(size), 1));

    const order = orderOf(reading, { small: 8_000, large: 64_000 }, orders.linear);

    expect(order).toBeLessThan(orders.linear);
  });
});

setFlagsFromString('--expose-gc');
const collectGarbage = runInNewContext('gc') as () => void;

/** The bytes the heap and the buffers hold more after reading `count` finding frames of a kilobyte of text, delivered as a pipe delivers them, than before, with the garbage collected. */
function retainedAfterReading(count: number, onFrame: (frame: Frame) => void) {
  const reader = frameReaderOf(onFrame);
  collectGarbage();
  const before = process.memoryUsage();
  const perChunk = Math.floor(pipeChunk / kibibyte);
  for (let sent = 0; sent < count; sent += perChunk) {
    const frames = Array.from({ length: perChunk }, () => ({
      kind: 'finding' as const,
      text: Buffer.alloc(kibibyte - 32, 'x'),
      finding: Buffer.alloc(16, 1),
    }));
    reader(Buffer.concat(frames.flatMap(bytesOf)));
  }
  collectGarbage();
  collectGarbage();
  const after = process.memoryUsage();
  const retained = after.heapUsed + after.arrayBuffers - before.heapUsed - before.arrayBuffers;
  return { retained, reader };
}

describe('what the frame reader keeps of the frames it read', () => {
  test('after reading 40,000 frames of a kilobyte whose callback keeps nothing, the reader holds far less than their bytes', () => {
    const count = 40_000;

    const { retained, reader } = retainedAfterReading(count, () => undefined);

    expect(retained).toBeLessThan((count * kibibyte) / 20);
    expect(reader).toBeTypeOf('function');
  });

  test('a kept finding holds its own bytes, not the chunk it arrived in', () => {
    const count = 40_000;
    const kept: Buffer[] = [];

    const { retained } = retainedAfterReading(count, (frame) => {
      if (frame.kind === 'finding') {
        kept.push(frame.finding);
      }
    });

    expect(kept).toHaveLength(count);
    expect(retained).toBeLessThan((count * kibibyte) / 4);
  });
});
