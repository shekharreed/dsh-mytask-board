# Security policy

## Supported versions

| Version | Supported |
| --- | --- |
| 0.1.x | Yes |

## Reporting a vulnerability

Report vulnerabilities privately to the maintainers instead of opening a public issue. Include the affected version, a minimal reproduction, and the impact you observed. You should receive a response within a few business days.

## Data model

- Task data is stored per Workspace under `<workspace>/.dsh/tasks/` and may contain project-sensitive text. Decide explicitly whether that directory should be committed or shared.
- The HTTP routes are exact owner-only routes on DSH's authenticated `/api` carrier. The plugin adds no second authentication layer and should not be exposed without the carrier.
- The plugin stores no credentials and makes no outbound network requests.

## Scope

Reports about DSH itself, the Web carrier, or third-party plugins are out of scope for this repository.
