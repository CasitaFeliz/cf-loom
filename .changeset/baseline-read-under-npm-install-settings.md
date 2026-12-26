---
"@cf-loom/cli": major
---

`check` and `publish` read a published version whatever npm's `allow-remote`, `min-release-age` and `before` say, since cf-loom only reads it: that one `npm pack` runs with `--allow-remote=all --min-release-age=-36500`, and `npm install` still obeys them. Breaking on npm 11.13.0 with a `before` in an `.npmrc`: that npm does not start when given both, so once the package has a Baseline `check` and `publish` exit 3, also with a `before` the Baseline is older than; set `min-release-age` instead, or use npm 11.21.3 or 12.2.1. Breaking too on a registry whose publication time for the Baseline is not a date npm can read: npm refuses the version (`ETARGET`). When npm fails with an error that has no code, the line gives npm's summary, no longer the first line of its stderr, which could be a warning; when it prints no error with a summary as JSON, the line gives all of its stderr.
