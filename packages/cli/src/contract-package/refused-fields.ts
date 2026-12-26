import { ownOf } from '@cf-loom/contract/internal';

/**
 * The lines saying why npm refuses a Definitions Package's package.json as published, read from that
 * package.json alone: `private` set to a value npm reads as true.
 */
export function refusedFieldLinesOf(
  manifest: Readonly<Record<string, unknown>>,
): readonly string[] {
  return privateLinesOf(manifest);
}

function privateLinesOf(manifest: Readonly<Record<string, unknown>>): readonly string[] {
  return ownOf(manifest, 'private')
    ? [
        'package.json marks the package private, which npm refuses to publish: remove its private field',
      ]
    : [];
}
