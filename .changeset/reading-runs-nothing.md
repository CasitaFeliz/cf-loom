---
'@cf-loom/cli': major
'@cf-loom/contract': major
---

cf-loom no longer runs a package the Contract's code only resolves, with `import.meta.resolve` or `require.resolve`, or
that Node loads and never runs: it reads what such a package exports without running it. A declaration two Definitions
Packages export, when each reaches the other, is refused with a line that says their imports do not tell which one
declares it, and that now includes a package that was only resolved, which got a wrong origin, and one shared through a
CommonJS file `import` refuses, or through a global a third package sets, whose origin was right.
