---
'@cf-loom/contract': patch
'@cf-loom/cli': patch
---

`generate`, and what `serve()` checks before the first request, tell what a schema with an id holds from that schema,
`defs.<id>` and the path inside it, where they told it from the first place that reached it, through every recursive
schema above. A cycle without `.meta({ id })` is one line for each schema to fix, with the other places in
`(also in …)`, where it was one line for each declaration that met it. A chain of recursive schemas no longer makes the
report, or the time, grow with the square of its length.
