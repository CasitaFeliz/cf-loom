import type * as core from 'zod/v4/core';
import { hasOwnId } from './metadata.ts';

/**
 * How deep a schema entered below a path of schemas sits, as the author wrote it: 1 when it has its
 * own id, which starts a count of its own as its def is a node of its own, else one more than the
 * schemas of the path since the last one that has an id, the path's first being 1.
 */
export function writtenDepthOf(
  path: readonly { readonly schema: core.$ZodType }[],
  schema: core.$ZodType,
): number {
  if (hasOwnId(schema)) {
    return 1;
  }
  const counted = path.findLastIndex((above) => hasOwnId(above.schema));
  return path.length - Math.max(counted, 0) + 1;
}
