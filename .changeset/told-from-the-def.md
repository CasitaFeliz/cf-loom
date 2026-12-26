---
'@cf-loom/contract': patch
'@cf-loom/cli': patch
---

`generate`, and what `serve()` checks before the first request, tell what a schema with an id holds from that schema,
`defs.<id>` and the path inside it, where they told it from the first place that reached it, through every recursive
schema above. An id on a field's `.optional()` or `.nonoptional()` is still told at the field, and a schema with no id
on a cycle that a declaration enters at it may be told in that declaration. `(declared in …)` names the nearest schema
around the construct that a Definitions Package declares. A schema whose id or other `.meta()` key is refused starts a
count of its own toward the 256 schemas as written, as one with an accepted id does, and is walked once. A cycle
without `.meta({ id })` is one line for each schema to fix, with the other places in `(also in …)`, where it was one
line for each declaration that met it. A chain of recursive schemas no longer makes the report, or the time, grow with
the square of its length.
