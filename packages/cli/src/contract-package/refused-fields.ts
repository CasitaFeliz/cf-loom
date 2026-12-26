import { isPlainObject, ownOf, wordOf } from '@cf-loom/contract/internal';
import type { PackageName } from '../loading/index.ts';

/** npm's own test of a scope's registry key, word for word: `@npmcli/config` copies such a key of a `publishConfig` into its options. */
const scopeRegistryKey = /@.*:registry$/i;

/** The values of `publishConfig.access` npm refuses for an unscoped package; `private` is npm 12's alias of `restricted`. */
const restrictedAccess: ReadonlySet<unknown> = new Set(['restricted', 'private']);

/**
 * The lines saying why npm, or cf-loom's reading of the registry, refuses a Definitions Package's
 * package.json as published, read from that package.json alone, one per refused field in this
 * order: `private` set to a value npm reads as true; each `publishConfig` key that sends
 * `npm publish` to a registry `npm view` does not read; `publishConfig.access` `restricted` or
 * `private` on an unscoped package; `publishConfig.provenance` `true` with a `provenance-file`.
 */
export function refusedFieldLinesOf(
  manifest: Readonly<Record<string, unknown>>,
  packageName: PackageName,
): readonly string[] {
  const publishConfig = ownOf(manifest, 'publishConfig');
  return [
    ...privateLinesOf(manifest),
    ...registryKeyLinesOf(publishConfig),
    ...accessLinesOf(publishConfig, packageName),
    ...provenanceLinesOf(publishConfig),
  ];
}

function privateLinesOf(manifest: Readonly<Record<string, unknown>>): readonly string[] {
  return ownOf(manifest, 'private')
    ? [
        'package.json marks the package private, which npm refuses to publish: remove its private field',
      ]
    : [];
}

function registryKeyLinesOf(publishConfig: unknown): readonly string[] {
  const keys = isPlainObject(publishConfig) ? Object.keys(publishConfig) : [];
  return keys.filter(namesRegistry).map(registryKeyLineOf);
}

function namesRegistry(key: string): boolean {
  return key === 'registry' || key === 'scope' || scopeRegistryKey.test(key);
}

function registryKeyLineOf(key: string): string {
  const read = `package.json's publishConfig has ${wordOf(key)}, which npm publish reads and npm view does not`;
  return `${read}, so cf-loom would read the Baseline on one registry and publish on another: set it in .npmrc instead`;
}

function accessLinesOf(publishConfig: unknown, { scope }: PackageName): readonly string[] {
  const access = ownOf(publishConfig, 'access');
  return scope === undefined && restrictedAccess.has(access)
    ? [
        `package.json has publishConfig.access "${access}", which npm refuses for an unscoped package`,
      ]
    : [];
}

function provenanceLinesOf(publishConfig: unknown): readonly string[] {
  return ownOf(publishConfig, 'provenance') === true && ownOf(publishConfig, 'provenance-file')
    ? [
        "package.json's publishConfig sets provenance and provenance-file together, which npm refuses to publish",
      ]
    : [];
}
