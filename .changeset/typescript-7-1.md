---
"@cf-loom/cli": patch
"@cf-loom/client": patch
"@cf-loom/contract": patch
"@cf-loom/handlers": patch
"@cf-loom/messaging": patch
"@cf-loom/server": patch
"@cf-loom/testing": patch
---

The README promises TypeScript `~7.1.2`, the release cf-loom is now built and tested with, in place of `~7.0.2`. The types the packages publish are the same as before. On 7.1, a package that emits declarations and links a Contract Package or a Definitions Package, as in a pnpm workspace, must install `zod` and `@cf-loom/contract` as the README says: one listed only in `devDependencies` can be TS2883.
