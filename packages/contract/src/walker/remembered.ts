import type * as core from 'zod/v4/core';
import { hasOwnId } from './metadata.ts';
import type { NotAllowed } from './nodes.ts';
import { isWrittenTooDeep } from './not-allowed.ts';
import type { Entered } from './recursion-state.ts';
import { type FailureTree, isFailureTree, type Walked } from './walked.ts';

/** An entry whose answer the walk remembers. */
export type Answered = Entered & { readonly answer: Walked };

/**
 * Every schema a walk entered, kept for the whole walk so a closed group is final, and the answer
 * of each it answers from memory: kept for the walk for a schema with an id, else for the anchor
 * that walked it.
 */
export type Remembered = {
  readonly enter: (entered: Entered) => void;
  readonly remember: (entered: Entered, answer: Walked) => void;
  /** The schema as the walk last entered it, with its verdict and any answer still kept. */
  readonly enteredOf: (schema: core.$ZodType) => Entered | undefined;
  /** Opens the memory of an anchor, a declaration or a schema with its own id: the answers kept outside it answer nothing inside. */
  readonly enterAnchor: () => void;
  /** Closes the innermost anchor: its answers are dropped, and the ones outside it answer again. */
  readonly leaveAnchor: () => void;
  /** The entry that answers a schema in the anchor being walked, if any. */
  readonly answeredOf: (schema: core.$ZodType) => Answered | undefined;
  /** Whether a failure holds a schema refused for its depth, so its walk did not see all it reaches. */
  readonly holdsWrittenTooDeep: (tree: FailureTree) => boolean;
};

type State = {
  readonly enteredBySchema: Map<core.$ZodType, Entered>;
  /** The schemas with no id each anchor being walked answers from memory, the innermost last. */
  readonly frames: Map<core.$ZodType, Entered>[];
};

/**
 * The schemas one walk remembers, which tells once for each failure tree whether it holds a schema
 * refused for its depth.
 */
export function startRemembered(): Remembered {
  const state: State = {
    enteredBySchema: new Map(),
    frames: [new Map()],
  };
  return {
    enter: (entered) => {
      state.enteredBySchema.set(entered.schema, entered);
    },
    remember: (entered, answer) => remember(state, entered, answer),
    enteredOf: (schema) => state.enteredBySchema.get(schema),
    enterAnchor: () => {
      state.frames.push(new Map());
    },
    leaveAnchor: () => {
      state.frames.pop();
    },
    answeredOf: (schema) => answeredOf(state, schema),
    holdsWrittenTooDeep: holdingReaderOf(isWrittenTooDeep),
  };
}

function remember(state: State, entered: Entered, answer: Walked): void {
  entered.answer = answer;
  if (!hasOwnId(entered.schema)) {
    frameOf(state).set(entered.schema, entered);
  }
}

function frameOf({ frames }: State): Map<core.$ZodType, Entered> {
  const frame = frames.at(-1);
  if (frame === undefined) {
    throw new Error('A walk has left more anchors than it entered: a bug.');
  }
  return frame;
}

function answeredOf(state: State, schema: core.$ZodType): Answered | undefined {
  const kept = hasOwnId(schema) ? state.enteredBySchema : state.frames.at(-1);
  const entered = kept?.get(schema);
  return entered !== undefined && isAnswered(entered) ? entered : undefined;
}

function isAnswered(entered: Entered): entered is Answered {
  return entered.answer !== undefined;
}

/**
 * Whether a failure tree holds a refusal `isHeld` picks, read with an explicit stack and told once
 * for each tree, since a failing def's tree is shared by every failure that holds it.
 */
function holdingReaderOf(isHeld: (refusal: NotAllowed) => boolean): (tree: FailureTree) => boolean {
  const known = new Map<FailureTree, boolean>();
  return (tree) => holds(tree, isHeld, known);
}

function holds(
  tree: FailureTree,
  isHeld: (refusal: NotAllowed) => boolean,
  known: Map<FailureTree, boolean>,
): boolean {
  const answered = known.get(tree);
  if (answered !== undefined) {
    return answered;
  }
  const open: OpenTree[] = [{ tree, next: 0 }];
  for (let reading = open.at(-1); reading !== undefined; reading = open.at(-1)) {
    const part = reading.tree[reading.next++];
    if (part === undefined) {
      known.set(reading.tree, false);
      open.pop();
      continue;
    }
    const isFound = isFailureTree(part) ? known.get(part) : isHeld(part);
    if (isFound === true) {
      for (const holder of open) {
        known.set(holder.tree, true);
      }
      return true;
    }
    if (isFound === undefined && isFailureTree(part)) {
      open.push({ tree: part, next: 0 });
    }
  }
  return false;
}

/** A failure tree being read, and the index of its next part. */
type OpenTree = { readonly tree: FailureTree; next: number };
