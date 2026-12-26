/**
 * A frame a process that runs the project's code sends the one that started it: a finding's stdout
 * text and its bytes, kept unread unless the run ends early, or the end's status and the text of
 * each stream.
 */
export type Frame =
  | { readonly kind: 'finding'; readonly text: Buffer; readonly finding: Buffer }
  | {
      readonly kind: 'end';
      readonly status: number;
      readonly stdout: Buffer;
      readonly stderr: Buffer;
    };

/** The frame of a finding. */
export type FoundFrame = Extract<Frame, { kind: 'finding' }>;

/** The frame that ends a run. */
export type End = Extract<Frame, { kind: 'end' }>;

type FieldsOf<Fields, Value> = {
  [Field in keyof Fields]: Fields[Field] extends Value ? Field : never;
}[keyof Fields];

/** Where a kind's fields travel: its tag, the fields its header carries as numbers, and those sent as bodies after it. */
type Layout<Kind extends Frame['kind']> = {
  readonly tag: string;
  readonly numbers: readonly FieldsOf<Extract<Frame, { kind: Kind }>, number>[];
  readonly bodies: readonly FieldsOf<Extract<Frame, { kind: Kind }>, Buffer>[];
};

/**
 * The one statement of the format: a frame is the header line `<tag> <number>… <length>…`, each
 * body's length in bytes, then its bodies as they are.
 */
const layouts: { readonly [Kind in Frame['kind']]: Layout<Kind> } = {
  finding: { tag: 'f', numbers: [], bodies: ['text', 'finding'] },
  end: { tag: 'x', numbers: ['status'], bodies: ['stdout', 'stderr'] },
};

const kinds = Object.keys(layouts) as readonly Frame['kind'][];
const lineFeed = 0x0a;
const malformed = "the process that runs the project's code sent bytes no frame begins with";

/** The bytes of a frame, its header line first. */
export function bytesOf(frame: Frame): Buffer[] {
  const { tag, numbers, bodies } = layouts[frame.kind];
  const fields: Readonly<Record<string, unknown>> = frame;
  const values = numbers.map((field) => fields[field] as number);
  const parts = bodies.map((field) => fields[field] as Buffer);
  const lengths = parts.map((part) => part.length);
  const header = [tag, ...values, ...lengths].join(' ');
  return [Buffer.from(`${header}\n`, 'latin1'), ...parts];
}

/** What the bytes held so far begin with: a whole frame and its length, or the length needed before one can be read. */
type Read =
  | { readonly kind: 'frame'; readonly frame: Frame; readonly length: number }
  | { readonly kind: 'short'; readonly needed: number };

/**
 * A reader of the frames in a stream of bytes, called with each chunk as it arrives, which holds a
 * frame's chunks until its last byte and joins them once; it hands out a finding's bytes, which the
 * CLI keeps, as a copy that holds no chunk, and the other bodies as views of it; it throws on bytes
 * no frame begins with.
 */
export function frameReaderOf(onFrame: (frame: Frame) => void): (chunk: Buffer) => void {
  let held: Buffer[] = [];
  let size = 0;
  let needed = 1;
  return (chunk) => {
    held.push(chunk);
    size += chunk.length;
    while (size >= needed) {
      const bytes = held.length === 1 ? (held[0] as Buffer) : Buffer.concat(held, size);
      const read = readOf(bytes);
      if (read.kind === 'short') {
        held = [bytes];
        needed = read.needed;
        return;
      }
      onFrame(withFindingCopied(read.frame));
      const rest = bytes.subarray(read.length);
      held = rest.length === 0 ? [] : [rest];
      size = rest.length;
      needed = 1;
    }
  };
}

function withFindingCopied(frame: Frame): Frame {
  return frame.kind === 'finding' ? { ...frame, finding: Buffer.from(frame.finding) } : frame;
}

function readOf(bytes: Buffer): Read {
  const headerEnd = bytes.indexOf(lineFeed);
  if (headerEnd === -1) {
    return { kind: 'short', needed: bytes.length + 1 };
  }
  const header = headerOf(bytes.subarray(0, headerEnd).toString('latin1'));
  const ends = endsOf(headerEnd + 1, header.lengths);
  const length = ends.at(-1) ?? headerEnd + 1;
  if (bytes.length < length) {
    return { kind: 'short', needed: length };
  }
  const { numbers, bodies } = layouts[header.kind];
  const fields: Record<string, unknown> = { kind: header.kind };
  numbers.forEach((field, at) => {
    fields[field] = header.numbers[at];
  });
  bodies.forEach((field, at) => {
    fields[field] = bytes.subarray(ends[at - 1] ?? headerEnd + 1, ends[at]);
  });
  return { kind: 'frame', frame: fields as Frame, length };
}

/** A header line read: its kind, the numbers it carries and its bodies' lengths; a throw when it is no header of the table. */
function headerOf(line: string) {
  const [tag, ...words] = line.split(' ');
  const kind = kinds.find((known) => layouts[known].tag === tag);
  if (kind === undefined) {
    throw new Error(malformed);
  }
  const { numbers, bodies } = layouts[kind];
  if (words.length !== numbers.length + bodies.length || !words.every(isCount)) {
    throw new Error(malformed);
  }
  const values = words.map(Number);
  return { kind, numbers: values.slice(0, numbers.length), lengths: values.slice(numbers.length) };
}

/** Whether a header's word is a count of bytes or a status: digits only, a safe integer. */
function isCount(word: string): boolean {
  return /^\d+$/.test(word) && Number.isSafeInteger(Number(word));
}

/** Where each body ends in the bytes, the first starting at `start`. */
function endsOf(start: number, lengths: readonly number[]): number[] {
  const ends: number[] = [];
  let end = start;
  for (const length of lengths) {
    end += length;
    ends.push(end);
  }
  return ends;
}
