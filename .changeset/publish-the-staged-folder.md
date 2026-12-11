---
"@cf-loom/cli": patch
---

`publish` publishes the staged folder, so npm's `allow-file=root` or `none` no longer refuses every publish. It exits 3 when the integrity `npm publish` prints does not list the sha512 of the tarball it read, after npm has put the version. A version published from a git repository now carries npm's `gitHead` in its metadata.
