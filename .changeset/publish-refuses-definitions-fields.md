---
"@cf-loom/cli": major
---

`publish`, `--dry-run` included, exits 3 before staging a Definitions Package whose package.json has `private` set to a value npm reads as true, which npm refuses to publish; `publishConfig.access` `restricted` or `private` on an unscoped package, or `publishConfig.provenance` `true` with a `provenance-file`, which npm 12 refuses to publish; or a `publishConfig` that names a registry (`registry`, `scope` or a `@scope:registry` key), which `npm view` does not read: set the registry in `.npmrc`.
