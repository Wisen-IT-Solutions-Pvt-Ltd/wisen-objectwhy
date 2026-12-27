# Contributing

Bug reports and pull requests are welcome. For a new option or function, please open an issue first: the library should stay small.

## Setup

You need Node.js 22.18 or later for development. The published files run on Node.js 18.3 and later.

```bash
npm ci
npm run build
npm run validate
```

`npm run validate` runs everything that CI checks: formatting, lint, types, tests with coverage, build, smoke test, bundle size and package contents. The single steps are scripts in `package.json`.

## Where things are

| File                                            | Task                                                         |
| ----------------------------------------------- | ------------------------------------------------------------ |
| `src/compare.ts`                                | The comparison itself, without recursion                     |
| `src/match.ts`                                  | Pairs elements of unordered and keyed arrays                 |
| `src/inspect.ts`                                | Recognizes types and reads values without running their code |
| `src/paths.ts`                                  | Paths and path patterns                                      |
| `src/redact.ts`                                 | Copies values without redacted parts                         |
| `src/describe.ts`, `src/format.ts`              | Text for values and reports                                  |
| `src/serialize.ts`                              | Data for JSON                                                |
| `src/hints.ts`, `src/matchers.ts`, `src/cli.ts` | Separate entry points                                        |

## Rules

- No runtime dependencies.
- Never read a property with `value.name` when `value` belongs to the user: it could run a getter. Use the functions in `src/inspect.ts`.
- A comparison that is not complete must never report equality.
- Every bug fix comes with a test.
- Bundle size is limited in `scripts/size.mjs`. Do not raise a limit without a reason in the pull request.
