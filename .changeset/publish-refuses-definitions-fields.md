---
"@cf-loom/cli": major
---

`publish`, `--dry-run` included, exits 3 before staging a Definitions Package that npm would refuse to publish as its package.json stands (`private` set, `publishConfig.access` `restricted` or `private` on an unscoped package, `publishConfig.provenance` with a `provenance-file`), or whose `publishConfig` names a registry (`registry`, `scope` or a `@scope:registry` key), which `npm view` does not read: set the registry in `.npmrc`.
