---
"@cf-loom/contract": patch
---

The TSDoc of `heldRequestOf` says that undici's `Request` follows its signal only while the `Request` is reachable before undici 8.12.4, not in every release: from 8.12.4, which Node bundles from 26.13.1, a signal follows its source for as long as the signal itself is reachable. `heldRequestOf` does what it did, so a Caller or a Handler that keeps only `request.signal` sees it abort on every Node release.
