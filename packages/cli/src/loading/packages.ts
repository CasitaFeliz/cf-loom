import {
  definitionsPackageOf,
  exportedByBothOf,
  type ImportedContractPackage,
  type ImportedDefinitions,
  identityLineOf,
  standardRejectionsSourceOf,
} from '@cf-loom/contract/internal';
import { contractPackagesOf } from './contract-packages.ts';
import { definitionsPackagesOf } from './definitions-packages.ts';
import type { ImportedPackage } from './imported-packages.ts';

/** The Definitions Packages and the Contract Packages among the modules read for a Root, or why the Contract cannot take its Standard Rejections. */
export type ResolvedPackages =
  | {
      readonly kind: 'resolved';
      readonly packages: readonly ImportedDefinitions[];
      readonly contractPackages: readonly ImportedContractPackage[];
    }
  | { readonly kind: 'failed'; readonly message: string };

/**
 * The Definitions Packages and the Contract Packages among the modules read for a Root, as their
 * package.json names them or not; the one a Contract names as `standardRejections` must belong to
 * exactly one of the Definitions Packages, with a name and a version.
 */
export function resolvePackages(
  root: unknown,
  imported: readonly ImportedPackage[],
): ResolvedPackages {
  const packages = definitionsPackagesOf(imported);
  const contractPackages = contractPackagesOf(imported);
  const named = standardRejectionsSourceOf(root);
  if (named === undefined) {
    return { kind: 'resolved', packages, contractPackages };
  }
  const provenance = definitionsPackageOf(packages, named);
  switch (provenance.kind) {
    case 'origin':
      return namedBy(provenance.package, { packages, contractPackages });
    case 'none': {
      const none = "standardRejections is exported by no package the Contract's files import";
      return failed(`${none}: name the definitions a Definitions Package exports`);
    }
    case 'ambiguous': {
      const both = exportedByBothOf(provenance.packages, 'it');
      return failed(`standardRejections is ${both}: import it from one package`);
    }
  }
}

/** The packages once the one a Contract names as `standardRejections` has a name and a version, else why not. */
function namedBy(
  origin: ImportedDefinitions,
  resolved: Omit<Extract<ResolvedPackages, { readonly kind: 'resolved' }>, 'kind'>,
): ResolvedPackages {
  switch (origin.kind) {
    case 'identified':
      return { kind: 'resolved', ...resolved };
    case 'unnamed':
    case 'unversioned':
      return failed(identityLineOf(origin));
  }
}

function failed(message: string): ResolvedPackages {
  return { kind: 'failed', message };
}
