# @cf-loom/handlers

## 1.0.0-rc.5

### Major Changes

- 3ea08d1: Every package declares in `engines.node` a caret at each Node release it is tested on, `^24.16.0 || ^26.15.0`, instead of `>=24`: npm warns when another Node installs it and refuses under `engine-strict`. CI runs every test on each of the two releases, and the README promises TypeScript `~7.0.2`, the release cf-loom is built and tested with, instead of any TypeScript 7.

### Patch Changes

- 607b38a: A name, a key or an id in a line a library or the CLI writes is one item, whatever it holds: a text from outside cf-loom in a list, a record or a path stands as itself when made of ASCII letters, digits and `_ @ / $ . : + ~ -`, the item class, and no bare `and` or `or` (a key of a path, whose keys a dot separates, when made of `_ @ / $ -`), and as JSON otherwise, so `"a, b" and c` reads as two names where `a, b and c` read as three. A site in a line stands the same way: an Endpoint's identity as itself when its method is of the item class and its path is a `/` followed by the item class and `{}`, a Message Version's identity as an item does, either as JSON otherwise (`endpoints."GET /a, b" (x)`), so a list of sites never reads as more sites than it holds; every valid Contract's sites keep their bytes. This holds for the keys of a Qualifier its schema strips, the Root exports of a file that exports more than one Root (`exports more than one Root: "a, b", c and "x y"`), the package names and origins of a code declared twice, of a Definitions Package or Contract Package two packages export, and of a package with no version, the Messages a `CloseAbortedError` hands back, a Message Handler's console line and what `settled()` rejects with, the Fact id of a `MessageNotSentError`, the params of a decoded Snapshot, the two Endpoints of an OpenAPI path that names a param twice (`"DELETE /orders/{}" and "GET /orders/{}"`), and the filters and priority groups of a Durable consumer. An Issue's path and a decoded Snapshot's location write each key as one item too: `body.items.0."a.b"."c d"`, `endpoints."GET /orders/{}".name`, where a key with a dot or a space ran into the keys around it. A Qualifier whose schema strips several keys is one failure for each key, at its place in the Qualifier, `endpoints.GET /orders (listOrders) guards[0].qualifier."a, b".c`, where it was one failure listing them with dotted paths; a code declared twice by one source is told `the Contract twice` and `the Contract 3 times`, where it was `the Contract, twice`, so the comma no longer breaks the list. A Fact id or Broker message id with a space no longer reads as several words in a Fault line.
- 9793957: The READMEs correct what they said wrong and say what was missing. A second `consume` rejects, and a Direct call answers `Expected no value` only for a Qualifier, an admitted Context or a body its declaration has none of. The messaging README says how a Service, one that only publishes included, notices that its NATS connection closed for good, and that retrying a `publish` or `send` does not help then; the server README names the `kind` of a `ServedFault` and shows an `onServiceFault`; the client README says which JavaScript it is published as and that no range of browsers is promised. What a Stub imports is in the CLI README, and rules another document holds are links to it.
- f865b8b: The README promises TypeScript `~7.1.2`, the release cf-loom is now built and tested with, in place of `~7.0.2`. The types the packages publish are the same as before. On 7.1, a package that emits declarations and links a Contract Package or a Definitions Package, as in a pnpm workspace, must install `zod` and `@cf-loom/contract` as the README says: one listed only in `devDependencies` can be TS2883.
- Updated dependencies [607b38a]
- Updated dependencies [f3617f6]
- Updated dependencies [9793957]
- Updated dependencies [3ea08d1]
- Updated dependencies [3fb98cf]
- Updated dependencies [f865b8b]
  - @cf-loom/contract@1.0.0-rc.5

## 1.0.0-rc.4

### Patch Changes

- fb46173: The packages are published to npmjs.com with public access and licensed `MIT OR Apache-2.0`: each package holds `LICENSE-MIT` and `LICENSE-APACHE`, and its `license` says `(MIT OR Apache-2.0)`. Versions 1.0.0-rc.0 to 1.0.0-rc.3 stay published as they are, public with the license `UNLICENSED`; 1.0.0-rc.4 is the first licensed version.
- c4a2e85: A refusal shows a value that untyped code passed and its type does not allow by its kind, running none of the value's code. A limits setting or an `account` that `inProcess()`, `applyBrokerPlan` and `sqs()` refuse is shown as `util.inspect` prints it only when it is a string, a number, a boolean, `null`, `undefined` or a list held as data (its first 100 entries, three levels deep): an object reads `an object`, a function `a function`, a Symbol `a symbol`, a bigint `a bigint` and any other list `a list`, so a refusal no longer prints every key of a wide object, a Symbol's whole description or a bigint's every digit, or throws what the value's `[inspect.custom]`, getter or Proxy trap threw in place of its own line naming the place; an object that used to print its keys (`{ seconds: 30 }`) now reads `an object`. A validation line names a function, a Symbol or a bigint by its kind too, where it printed a function's source or a Symbol's whole description, and where a throwing `Symbol.toPrimitive` threw out of `generate` and `serve`. A revoked Proxy that `serve` or a Handler names no longer throws `Cannot perform 'IsArray'`: it is named `an object`. A Rejection's `code` and a returned `kind` that are an object, a function, a list, a Symbol or a bigint are named by their kind in the `InvalidOutcomeError` and the Fault's `cause` of a Handler, instead of `[object Object]`, a function's source or what the value's `toString` threw. `fault({ retryAfter: 1n })` and `serve({ maxBodyBytes: 1n })` refuse with `got a bigint`, where they said `got 1`, the text of a valid number, and a Fake Provider's mistake for a Symbol or a bigint `retryAfter` or Reserved code names `a symbol` or `a bigint`.
- Updated dependencies [60c2979]
- Updated dependencies [d4b12a0]
- Updated dependencies [fb46173]
- Updated dependencies [173a819]
- Updated dependencies [51cbdc3]
- Updated dependencies [7f2943f]
- Updated dependencies [9112ec2]
- Updated dependencies [c4a2e85]
- Updated dependencies [116374b]
  - @cf-loom/contract@1.0.0-rc.4

## 1.0.0-rc.3

### Patch Changes

- Updated dependencies [5f109cb]
- Updated dependencies [c7fe597]
- Updated dependencies [78db080]
- Updated dependencies [9b10210]
- Updated dependencies [81c45a1]
  - @cf-loom/contract@1.0.0-rc.3

## 1.0.0-rc.2

### Major Changes

- 39ac3c9: `CheckedAdmission` is removed: a GuardHandler's Direct call returns `Admission<typeof apiKey>`, the type its implementation builds, which `CheckedAdmission` always equalled. Code that names `CheckedAdmission` names `Admission` instead; nothing changes at run time.

### Patch Changes

- Updated dependencies [dbab5a7]
- Updated dependencies [82776d6]
- Updated dependencies [ecd2a47]
- Updated dependencies [7a3d3f9]
  - @cf-loom/contract@1.0.0-rc.2

## 1.0.0-rc.1

### Major Changes

- 4551c99: `success()` and `admit()` take their declaration first, as `reject()` takes its Rejection: `success(getOrder, body)`, `success(createOrder, { headers, body })`, `success(deleteOrder)` for a 204 without headers, `admit(apiKey, { callerId })`, and `admit(permission)` for a Guard that provides no Context. A literal with a field the Endpoint or the Guard does not declare, such as a misspelled optional field or header, is now a type error where it is written; a variable may carry more, which the runtime strips, and a Success built in a helper or into a variable before its `return` type-checks. Every `success(…)` and `admit(…)` call gains its declaration as the first argument. A generic wrapper of `success` is refused; one typed with the concrete Endpoint, `(body: SuccessOf<typeof getOrder>['body']) => success(getOrder, body)`, compiles.
- 276b379: Every object parameter whose shape cf-loom gives refuses in its type a field it does not declare, given through a variable whose type is one object type as well as a literal: what `fault()` is given, a Direct call's second argument, its `request` and its last argument, a Message Handler's Direct call `meta`, `r.fault`, `r.unknownRejection`'s options, `fakeProvider`'s options, a client call's Input and options, `close`'s options, `deliver`'s meta, `applyBrokerPlan`'s limits and their `streamDefaults` and `durableConsumerDefaults`, `readersOf`'s table, and `defineConfig`'s configuration and its `layout`, as the options of `serve`, `consume`, `client()`, `messaging()`, `memory()`, `publish`, `send`, `jetstream()` and `applyBrokerPlan` already did. A union variable given where the parameter is required is refused when any of its members holds such a field at the top; an upcast, an untyped value or the settings one stream or Durable consumer holds in `applyBrokerPlan`'s limits is not refused in its type, and `applyBrokerPlan`'s limits and a configuration are refused at run time, naming the field. A variable that carried a misspelled field, such as `{ committed: 'no', retryable: true, retryAftr: 30 }` given to `fault()`, or a Handler's built Fault given to `r.fault`, no longer type-checks; a wrapper whose type parameter is constrained to one of these types, `<O extends CallOptions>(o: O) => client.getPayment(input, o)`, types its parameter as the concrete type instead. A value whose shape the Contract gives, an Input part, a body, a Context or Resources, stays open.

### Patch Changes

- ae3e590: The READMEs write the glossary's terms as CONTEXT.md spells them, such as Direct call, Former Input, Readers file, Fake Provider and Broker plan, and the messaging README's section "Applying the plan" is "Applying the Broker plan". The messages that name the Broker plan spell it so: `apply the Service's Broker plan` when a Stream or Durable consumer is missing, `<root> has no Broker plan: …` from `cf-loom broker-plan`, and `The value is not the Broker plan of the document cf-loom broker-plan --json prints: …` from `applyBrokerPlan`, which no longer calls the value "the plan" alone.
- 5e5b215: `serve` parses a request's Input and a Guard's demands once instead of twice, with no change to what it answers or to what a Handler receives.
- 30a4343: The TypeScript blocks of the contract, handlers, messaging and server READMEs compile together against one Service; the GuardHandler example rejects with the `www-authenticate` header its Rejection declares, and the server and messaging examples hand `serve` and `consume` the Resources their Handlers take; and the contract README's first declarations are those of `notes-service`, a small Service of its own. `onServiceFault`, `onAnswered` and `onBrokerTrouble` may return a value, which is awaited and ignored.
- 2a50fef: Every line a library writes stays one line: a key, a name, a path, an id or a message holding a line break, such as a record key a Caller sends that `serve` logs in an Issue, no longer splits an Error's message or a console line in two. Each of CR, LF, VT, FF, FS, GS, RS, U+0085, U+2028 and U+2029 is written as the visible text of its escape, as the CLI wrote the first five, and now writes all ten; a message of several lines still has one line per problem, and a `%o`, `%c` or other console format directive inside a Fault message or a Fact id no longer splices the cause into the console line.
- Updated dependencies [61db56f]
- Updated dependencies [e592e51]
- Updated dependencies [6edd65b]
- Updated dependencies [230b4a3]
- Updated dependencies [0fd9500]
- Updated dependencies [d71925d]
- Updated dependencies [ae3e590]
- Updated dependencies [bbc91bc]
- Updated dependencies [00ab03c]
- Updated dependencies [2ea2153]
- Updated dependencies [d2383fe]
- Updated dependencies [a3b1910]
- Updated dependencies [d9601a0]
- Updated dependencies [93dd25e]
- Updated dependencies [49121db]
- Updated dependencies [6d3a5df]
- Updated dependencies [80bd46e]
- Updated dependencies [30a4343]
- Updated dependencies [e464942]
- Updated dependencies [ea89c85]
- Updated dependencies [c2bd88c]
- Updated dependencies [8d566ea]
- Updated dependencies [71750b6]
- Updated dependencies [12a443e]
- Updated dependencies [9b9cfde]
- Updated dependencies [31b52ef]
- Updated dependencies [2a50fef]
  - @cf-loom/contract@1.0.0-rc.1

## 1.0.0-rc.0

### Major Changes

- 99e06d3: The first release candidate of cf-loom 1.0.0, published to npmjs.com with access restricted to the @cf-loom npm organization: install it logged in with an npm account in that organization, with `@rc`. Until 1.0.0 the Snapshot format is not frozen, so a Contract Package or Definitions Package publishes only prereleases, with `cf-loom check --prerelease` and `cf-loom publish --prerelease`.

### Patch Changes

- Updated dependencies [99e06d3]
  - @cf-loom/contract@1.0.0-rc.0
