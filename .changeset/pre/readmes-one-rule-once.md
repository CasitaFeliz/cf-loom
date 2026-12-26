---
"@cf-loom/cli": patch
"@cf-loom/client": patch
"@cf-loom/contract": patch
"@cf-loom/handlers": patch
"@cf-loom/messaging": patch
"@cf-loom/server": patch
"@cf-loom/testing": patch
---

The READMEs correct what they said wrong and say what was missing. A second `consume` rejects, and a Direct call answers `Expected no value` only for a Qualifier, an admitted Context or a body its declaration has none of. The messaging README says how a Service, one that only publishes included, notices that its NATS connection closed for good, and that retrying a `publish` or `send` does not help then; the server README names the `kind` of a `ServedFault` and shows an `onServiceFault`; the client README says which JavaScript it is published as and that no range of browsers is promised. What a Stub imports is in the CLI README, and rules another document holds are links to it.
