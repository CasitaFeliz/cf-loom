---
'@cf-loom/cli': major
---

The CLI loads the Contract before `cf-loom.config.ts`, so what the configuration imports no longer changes an origin,
`against` or a Stub's import. `publish` imports a Definitions Package's built entry in a process of its own, as a
Service that installed it would: it accepts a package that shares a Rejection it takes from another that re-exports it,
refuses a build that lacks what only the source or the configuration sets, or whose declarations read what the
configuration changed of the process itself, as its umask, its priority or `NODE_V8_COVERAGE`, or changed through a
`spawn` of Node's it replaced, and leaves no staging folder when the built entry ends its process. A configuration that
prepared the Contract, by setting an environment variable or a global, changing folder or registering a resolve hook,
no longer does: `generate` may write another Snapshot, with exit 0, or exit 3. Set a variable or a global in a file the
Root imports first, or with a Node option; change folder in a file the Root imports first; register a resolve hook with
a Node option, such as `--import`, since Node resolves the Root's static imports before any file runs. When both files
are broken, the Contract's error is printed.
