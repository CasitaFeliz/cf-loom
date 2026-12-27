---
'@cf-loom/cli': major
'@cf-loom/contract': major
---

cf-loom no longer runs a package the Contract's code only resolves, with `import.meta.resolve` or `require.resolve`, or
that Node loads and never runs: it reads what such a package exports without running it. A declaration two Definitions
Packages export, when each reaches the other and no third package they both reach exports it too, is refused with a
line that says their imports do not tell which one declares it, and that now includes a package that was only resolved,
which got a wrong origin. Also refused now, though their origin was right: a declaration shared through a CommonJS file
`import` refuses, through a global a third package sets, or through a CommonJS file that deletes itself from
`require.cache`, since cf-loom cannot see that one package reaches the other.
