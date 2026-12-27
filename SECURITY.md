# Security policy

## Supported versions

| Version | Supported |
| ------- | --------- |
| 0.1.x   | Yes       |

## Reporting a vulnerability

Please report security issues privately to [info@wisenitsolutions.com](mailto:info@wisenitsolutions.com), not in a public issue. Include the version and, if possible, a small example without personal data. We aim to acknowledge reports within five working days.

## What the library does and does not do

- It contains no network, storage, logging or telemetry code, and no `eval()` or `new Function()`.
- It never changes the compared values.
- It does not call getters (unless you set `invokeGetters`), `toJSON()`, `toString()` or iterators of the compared values.
- Limits for depth, differences and visited values are on by default.
- Reports escape control and text-direction characters, HTML and Markdown.

## What you need to know

- **Proxies.** Looking at a Proxy always runs its traps. An exception from a trap becomes a `comparison_error`; side effects and endless loops inside a trap cannot be prevented.
- **Large flat objects.** `maxNodes` counts visited values, but listing the keys of an object happens in one step before that.
- **Redaction works by path.** `password` only matches the top level; use `**.password` for every level. A secret that appears somewhere else, for example inside a message text or as a property name, is not recognized. Messages of your own comparators are printed as they are.
- **Results refer to your data.** Without `redactPaths`, `before` and `after` are the original values, not copies.
- **Comparisons are not constant-time.** Do not use them to check passwords or signatures.
