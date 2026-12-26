import type * as core from 'zod/v4/core';
import { hasOwnId } from './metadata.ts';
import type { NotAllowed } from './nodes.ts';
import {
  type Composition,
  type FailureTree,
  type Memo,
  type Reach,
  type Reached,
  type ReachedSchema,
  refusalsIn,
} from './walked.ts';

/**
 * Where its anchor's records stood when a schema was entered: what is above it and unclaimed when
 * the schema closes was raised or reached inside it.
 */
export type Start = { readonly raised: number; readonly reaches: number };

/**
 * What the walk records of the schemas with no id it answers from memory: every place each is
 * reached, and which of them each refusal and composition was raised inside, so the fold tells
 * each at the places that schema is reached; each is claimed once, by the innermost such schema
 * whose walk it was raised or reached in. A schema with an id places what it holds from its
 * `defs.<id>` and claims nothing. Each anchor keeps records of its own.
 */
export type Memos = {
  /** A remembered schema reached at a place, its first entry aside; a schema with an id keeps no reach. */
  readonly reached: (schema: core.$ZodType, at: Reached) => void;
  /** Refusals the walk returns, the first time each is returned being where it was raised. */
  readonly raised: (tree: FailureTree) => void;
  /** An `allOf` or a `union` node the walk built or was building, whose refusal joins those no remembered schema has claimed. */
  readonly built: (composition: Composition) => void;
  /** Refusals told where they are placed, which no schema around them claims. */
  readonly placed: (tree: FailureTree) => void;
  readonly start: () => Start;
  /**
   * The walk of a remembered schema with no id closed: it claims what was raised and reached during
   * it that no schema inside it claimed.
   */
  readonly close: (closed: ReachedSchema, start: Start) => void;
  /** Opens the records of an anchor: the schemas remembered outside it claim nothing inside. */
  readonly enterAnchor: () => void;
  /** Closes the innermost anchor: its records are dropped, and the ones outside it serve again. */
  readonly leaveAnchor: () => void;
  readonly memoOf: ReadonlyMap<NotAllowed, Memo>;
};

/** The records of one anchor. */
type Frame = {
  readonly memoBySchema: Map<core.$ZodType, Memo>;
  /** The reaches of a schema whose walk has not closed yet, which its memo takes when it does. */
  readonly earlyReaches: Map<core.$ZodType, Reach[]>;
  /** The refusals and compositions no remembered schema has claimed yet, the latest on top. */
  readonly raised: NotAllowed[];
  /** The reaches no remembered schema has claimed yet, the latest on top. */
  readonly reaches: Reach[];
};

type State = {
  /** The records of each anchor being walked, the innermost last. */
  readonly frames: Frame[];
  readonly memoOf: Map<NotAllowed, Memo>;
  readonly logged: Set<NotAllowed | FailureTree>;
};

/** The records of one walk. */
export function startMemos(): Memos {
  const state: State = { frames: [aFrame()], memoOf: new Map(), logged: new Set() };
  return {
    reached: (schema, at) => reached(state, schema, at),
    raised: (tree) => logRaised(state, tree),
    built: ({ refusal }) => {
      frameOf(state).raised.push(refusal);
    },
    placed: (tree) => {
      refusalsIn(tree, state.logged);
    },
    start: () => startOf(frameOf(state)),
    close: (closed, start) => close(state, closed, start),
    enterAnchor: () => {
      state.frames.push(aFrame());
    },
    leaveAnchor: () => {
      state.frames.pop();
    },
    memoOf: state.memoOf,
  };
}

function aFrame(): Frame {
  return { memoBySchema: new Map(), earlyReaches: new Map(), raised: [], reaches: [] };
}

function startOf({ raised, reaches }: Frame): Start {
  return { raised: raised.length, reaches: reaches.length };
}

function frameOf({ frames }: State): Frame {
  const frame = frames.at(-1);
  if (frame === undefined) {
    throw new Error('A walk has left more anchors than it entered: a bug.');
  }
  return frame;
}

/** A reach of a remembered schema, which the memo whose walk it is made in claims when that closes. */
function reached(state: State, schema: core.$ZodType, at: Reached): void {
  if (hasOwnId(schema)) {
    return;
  }
  const frame = frameOf(state);
  const reach: Reach = { at, within: undefined };
  const reaches = frame.memoBySchema.get(schema)?.reaches ?? earlyReachesOf(frame, schema);
  reaches.push(reach);
  frame.reaches.push(reach);
}

function earlyReachesOf({ earlyReaches }: Frame, schema: core.$ZodType): Reach[] {
  const known = earlyReaches.get(schema) ?? [];
  earlyReaches.set(schema, known);
  return known;
}

function logRaised(state: State, tree: FailureTree): void {
  const { raised } = frameOf(state);
  for (const refusal of refusalsIn(tree, state.logged)) {
    raised.push(refusal);
  }
}

/**
 * A remembered schema's memo is made where its walk entered it; it claims what was raised during
 * that walk and the reaches made during it that no schema inside it claimed, then its own entry
 * is one reach of it, for the schema around it.
 */
function close(state: State, closed: ReachedSchema, start: Start): void {
  const frame = frameOf(state);
  const raised = frame.raised.splice(start.raised);
  const reaches = frame.reaches.splice(start.reaches);
  claim(state, closed, { raised, reaches });
  reached(state, closed.schema, closed.at);
}

/** What was raised and reached during one schema's walk and is claimed by none inside it. */
type Unclaimed = { readonly raised: readonly NotAllowed[]; readonly reaches: readonly Reach[] };

function claim(state: State, { schema, at }: ReachedSchema, unclaimed: Unclaimed): void {
  const frame = frameOf(state);
  const memo: Memo = { at, reaches: frame.earlyReaches.get(schema) ?? [] };
  frame.memoBySchema.set(schema, memo);
  frame.earlyReaches.delete(schema);
  for (const refusal of unclaimed.raised) {
    state.memoOf.set(refusal, memo);
  }
  for (const reach of unclaimed.reaches) {
    reach.within = memo;
  }
}
