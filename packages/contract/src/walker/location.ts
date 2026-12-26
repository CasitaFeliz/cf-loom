import type * as core from 'zod/v4/core';
import { endpointIdentityTextOf, type Token, tokenOf, wordOf } from '../lines/index.ts';
import {
  authorPathOf,
  chainDown,
  defTextOf,
  fieldStep,
  pathTailOf,
  type Step,
  type StepChain,
  stepsBelow,
} from './steps.ts';

/** An Endpoint by identity, with its name. */
type EndpointSite = { readonly kind: 'endpoint'; readonly identity: string; readonly name: string };

/** An Event or a Command by identity. */
type MessageSite = { readonly kind: 'event' | 'command'; readonly identity: string };

/** A Rejection by its code. */
type CodeSite = { readonly kind: 'code'; readonly code: string };

/** A declaration the Contract names, such as a Group or a Guard. */
type NamedSite = {
  readonly kind:
    | 'group'
    | 'standard-rejection'
    | 'guard'
    | 'subscription'
    | 'dependency'
    | 'export';
  readonly name: string;
};

/**
 * What a failure or a Change sits in, as the author declared it. The Check's `ChangeSite` is the
 * kinds a Change is found at, each with its Visibility; the Root and a schema with an id are sites
 * of failures only.
 */
export type Site =
  | { readonly kind: 'root' }
  | EndpointSite
  | MessageSite
  | CodeSite
  | NamedSite
  /** A schema by its `.meta({ id })`, where what it holds is told and where a too-deep Snapshot value sits. */
  | { readonly kind: 'def'; readonly name: string };

/** The sites a Change is found at: every kind of site but the Root and a schema with an id. */
export type ChangedSite = EndpointSite | MessageSite | CodeSite | NamedSite;

/**
 * A site as every line names it: `endpoints.GET /orders/{} (getOrder)`, `events.OrderCreated@2`,
 * `(root)`. An identity that breaks its grammar is written as JSON, so a site is one item of a list.
 */
export function siteTextOf(site: Site): Token {
  return siteTextUncheckedOf(site) as Token;
}

function siteTextUncheckedOf(site: Site): string {
  switch (site.kind) {
    case 'root':
      return '(root)';
    case 'endpoint':
      return `endpoints.${endpointIdentityTextOf(site.identity)} (${tokenOf(site.name)})`;
    case 'event':
      return `events.${wordOf(site.identity)}`;
    case 'command':
      return `commands.${wordOf(site.identity)}`;
    case 'code':
      return `codes.${tokenOf(site.code)}`;
    case 'group':
      return `groups.${tokenOf(site.name)}`;
    case 'guard':
      return `guards.${tokenOf(site.name)}`;
    case 'subscription':
      return `subscriptions.${tokenOf(site.name)}`;
    case 'dependency':
      return `dependencies.${tokenOf(site.name)}`;
    case 'export':
      return `exports.${tokenOf(site.name)}`;
    case 'standard-rejection':
      return `standardRejections.${tokenOf(site.name)}`;
    case 'def':
      return defTextOf(site.name);
  }
}

/** What the text of a place adds after its site for the steps under it: a space and the path, or nothing. */
function afterSiteOf(steps: readonly Step[]): string {
  const path = authorPathOf(steps);
  return path === null ? '' : ` ${path}`;
}

/** Where a failure sits on one line: its site, then its steps in the author's terms. */
export function siteLocationOf(site: Site, steps: readonly Step[]): string {
  return siteTextOf(site) + afterSiteOf(steps);
}

/**
 * The text a place `held` adds below the place `from` it sits inside, once that one stands at
 * `place`: what `siteLocationOf` writes after the text of `place`.
 */
export function belowTextOf(place: Place, held: StepChain, from: StepChain): string {
  const below = stepsBelow(held, from);
  return place.steps === undefined ? afterSiteOf(below) : pathTailOf(below);
}

/**
 * Where something sits: the declaration it is in, that declaration's site and the steps from the
 * site, so a tool that knows the declaration's file can name it. A place shares the steps of the
 * place it is inside, so the walk keeps a place for the cost of one step, never of its depth.
 */
export type Place = {
  readonly site: Site;
  /** The declaration the place sits in; none when the Snapshot, not a declaration, is judged. */
  readonly declaration: unknown;
  readonly steps: StepChain;
  /** The schema with the id the place sits under, when it is at `defs.<id>`; never printed. */
  readonly anchor?: core.$ZodType | undefined;
};

/** What a place is called in a sentence: the field it is at, else the name of its site. */
export function placeNameOf({ site, steps }: Place): string {
  const last = steps?.step;
  if (last?.kind === 'field' || last?.kind === 'part') {
    return last.name;
  }
  return 'name' in site ? site.name : siteTextOf(site);
}

/** The place of a declaration itself, at its site, with no steps. */
export function placeOf(site: Site, declaration: unknown): Place {
  return { site, declaration, steps: undefined };
}

/** A place further inside the same declaration, down the steps. */
export function inside<Held extends Place>(place: Held, ...steps: readonly Step[]): Held {
  return { ...place, steps: chainDown(place.steps, steps) };
}

/** A place down the fields of the same declaration, such as `visibility` or `success`, `status`. */
export function inFields<Held extends Place>(place: Held, ...names: readonly string[]): Held {
  return inside(place, ...names.map(fieldStep));
}

/** What the walk built or reported at `from`, as it stands when the walk enters the same schema at `to`. */
export function movedFrom<Held extends Place>(held: Held, from: Place, to: Place): Held {
  const below = stepsBelow(held.steps, from.steps);
  const { site, declaration, anchor } = to;
  return { ...held, site, declaration, anchor, steps: chainDown(to.steps, below) };
}
