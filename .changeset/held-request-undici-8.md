---
"@cf-loom/contract": patch
---

A Handler's `request.signal`, and the Request a client call sends with its `signal`, still abort with their source after a garbage collection on every Node release; only an internal doc comment changes, to say that undici's `Request` before 8.12.4 needs this and later releases do it themselves.
