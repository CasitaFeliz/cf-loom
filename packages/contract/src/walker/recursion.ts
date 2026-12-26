import { defsOf, judgedDefsOf, offCycle, refuseNodelessCycles, writeDef } from './cycle-defs.ts';
import { startMemos } from './memos.ts';
import { droppedIdOf, hasOwnId, writtenIdOf } from './metadata.ts';
import type { NotAllowed, SchemaNode } from './nodes.ts';
import {
  notAllowed,
  type Refused,
  refused,
  refusedDroppedId,
  writtenNestingLimit,
} from './not-allowed.ts';
import {
  deepestEntryOf,
  type Entered,
  type Entering,
  isRemembered,
  type State,
} from './recursion-state.ts';
import { startRemembered } from './remembered.ts';
import {
  type Composition,
  type JudgedDefs,
  type Memo,
  type Walked,
  type Walking,
  walked,
} from './walked.ts';
import { writtenDepthOf } from './written-depth.ts';

/**
 * The cycles of one walk: a schema with an id lies on a cycle, and every such schema in a
 * strongly connected group of schemas is written once under `defs` and is a `ref` wherever it
 * is used, whichever schema the walk enters the group at. A schema with an id is walked once, and
 * one entered more than 256 schemas below its root or the nearest schema with an id, as written,
 * is refused there.
 */
export type Recursion = {
  readonly within: (entering: Entering, walk: () => Walking) => Walking;
  readonly defs: () => Readonly<Record<string, SchemaNode>>;
  /** Every def the walk wrote or was writing, by its id, a def that failed included. */
  readonly judgedDefs: () => JudgedDefs;
  /** The next declaration is an anchor of its own, which walks afresh a cycle no id names. */
  readonly nextDeclaration: () => void;
  /** A composition the walk built or was building, whose refusal is raised inside the remembered schema it is built in. */
  readonly built: (composition: Composition) => void;
  /** The remembered schema each refusal was raised inside, those of compositions included. */
  readonly memoOf: ReadonlyMap<NotAllowed, Memo>;
};

/** The recursion state shared by every schema of one Snapshot, so ids are unique across it. */
export function startRecursion(): Recursion {
  const state: State = {
    ancestors: [],
    open: [],
    remembered: startRemembered(),
    entryById: new Map(),
    memos: startMemos(),
    count: 0,
  };
  return {
    within: (entering, walk) => within(state, entering, walk),
    defs: () => defsOf(state),
    judgedDefs: () => judgedDefsOf(state),
    nextDeclaration: () => {
      leaveAnchor(state);
      enterAnchor(state);
    },
    built: (composition) => state.memos.built(composition),
    memoOf: state.memos.memoOf,
  };
}

function* within(state: State, entering: Entering, walk: () => Walking): Walking {
  const known = rememberedOf(state, entering) ?? metAgain(state, entering);
  if (known !== undefined) {
    return known;
  }
  const isTooDeep = writtenDepthOf(state.ancestors, entering.schema) > writtenNestingLimit;
  const entered = enter(state, entering);
  const start = state.memos.start();
  const node = isTooDeep
    ? notAllowed(entering.inside, refused.writtenTooDeep)
    : yield* asAnchor(state, entering, walk);
  state.ancestors.pop();
  reachBack(state, entered.low);
  entered.isOnCycle ||= entered.isReached || entered.low < entered.index;
  const result = entered.isOnCycle
    ? writeDef(state, entered, node)
    : offCycle(state, entered, node);
  if (result.kind === 'not-allowed') {
    state.memos.raised(result.tree);
  }
  if (isRemembered(state, entered.schema)) {
    state.memos.close(entered, start);
  }
  return closeGroup(state, entered, result);
}

/** A schema with an id is an anchor, so what its walk remembers answers nothing outside it. */
function* asAnchor(state: State, { schema }: Entering, walk: () => Walking): Walking {
  if (!hasOwnId(schema)) {
    return yield* walk();
  }
  enterAnchor(state);
  const node = yield* walk();
  leaveAnchor(state);
  return node;
}

/** A schema entered on the path and in an open group, on a cycle if any earlier walk of it judged so. */
function enter(state: State, entering: Entering): Entered {
  const index = state.count++;
  const isOnCycle = state.remembered.enteredOf(entering.schema)?.isOnCycle === true;
  const entered: Entered = {
    ...entering,
    index,
    low: index,
    isReached: false,
    isOpen: true,
    isOnCycle,
    answer: undefined,
    depth: state.ancestors.length,
    outer: deepestEntryOf(state, entering.schema),
    slot: state.open.length,
    droppedThrough: undefined,
    def: undefined,
  };
  state.remembered.enter(entered);
  state.ancestors.push(entered);
  state.open.push(entered);
  return entered;
}

/** The answer the walk remembers for a schema, which reaches back to its group while that is still open. */
function rememberedOf(state: State, entering: Entering): Walked | undefined {
  const entered = state.remembered.answeredOf(entering.schema);
  if (entered === undefined) {
    return undefined;
  }
  if (entered.isOpen) {
    reachBackTo(state, entered);
  }
  state.memos.reached(entering.schema, entering.at);
  return entered.answer;
}

/**
 * The schema met again inside itself: its `ref` if it wrote an id, a failure if no schema of the
 * cycle wrote one, else nothing, so the walk goes on to one that has. An id the walk refuses
 * still names the cycle, whose schema then fails by that refusal alone.
 */
function metAgain(state: State, entering: Entering): Walked | undefined {
  const closing = deepestEntryOf(state, entering.schema);
  if (closing === undefined) {
    return undefined;
  }
  reachBackTo(state, closing);
  const id = writtenIdOf(entering.schema);
  if (id !== undefined) {
    return walked({ type: 'ref', name: id });
  }
  if (isNamedFrom(state, closing.depth)) {
    return undefined;
  }
  const cycle = state.ancestors.slice(closing.depth);
  const failure = notAllowed(entering.at, unnamedCycleRefusalOf(cycle));
  for (const ancestor of cycle) {
    state.remembered.remember(ancestor, failure);
  }
  state.memos.raised(failure.tree);
  state.memos.reached(entering.schema, entering.at);
  return failure;
}

/** Whether a schema on the path from `depth` on wrote an id, found without copying the path. */
function isNamedFrom(state: State, depth: number): boolean {
  for (let index = depth; index < state.ancestors.length; index++) {
    const member = state.ancestors[index];
    if (member !== undefined && hasOwnId(member.schema)) {
      return true;
    }
  }
  return false;
}

/** A cycle no id names is refused, naming the id a later call dropped from one of its schemas. */
function unnamedCycleRefusalOf(cycle: readonly Entered[]): Refused {
  for (const member of cycle) {
    const dropped = droppedIdOf(member.schema);
    if (dropped !== undefined) {
      return refusedDroppedId(dropped);
    }
  }
  return refused.unnamedCycle;
}

function enterAnchor(state: State): void {
  state.remembered.enterAnchor();
  state.memos.enterAnchor();
}

function leaveAnchor(state: State): void {
  state.remembered.leaveAnchor();
  state.memos.leaveAnchor();
}

/** The schema being walked now reaches back to the one numbered `low`, or lower. */
function reachBack(state: State, low: number): void {
  const current = state.ancestors.at(-1);
  if (current !== undefined) {
    current.low = Math.min(current.low, low);
  }
}

/** The schema being walked now reaches back to one whose group is still open. */
function reachBackTo(state: State, reached: Entered): void {
  reached.isReached = true;
  reachBack(state, reached.index);
}

/**
 * A schema that reaches back to nothing above it closes its group: every schema entered since
 * it. The group's nodeless cycles are judged first, once every def of it is written.
 */
function closeGroup(state: State, entered: Entered, result: Walked): Walked {
  if (entered.low !== entered.index) {
    return result;
  }
  const judged = refuseNodelessCycles(state, entered, result);
  for (let member = state.open.pop(); member !== undefined; member = state.open.pop()) {
    member.isOpen = false;
    if (member === entered) {
      break;
    }
  }
  return judged;
}
