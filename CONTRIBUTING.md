# Contributing

## Requirements

- Node.js 24.
- DeepSeek Harness 0.2.x (see `engines.dsh` in `package.json`).

## Development

```bash
npm test        # node --test test/*.test.js
npm run check   # node --check index.js client.js + all tests
```

There is no build step and no runtime dependency: the package is plain ESM JavaScript.

## Installing the bundle locally

```bash
plugin_manager install_bundle: <this checkout>
```

The `web` profile installs this package as a `link:` dependency. Host tools and routes reload on profile recomposition; after changing `client.js`, refresh the Web page (Client HMR may pick it up automatically).

## Pull requests

- Keep each pull request focused on one problem.
- Run `npm run check` before opening a pull request.
- Update `README.md`, `CHANGELOG.md`, and the relevant document under `docs/` when behavior changes.
- Code comments and documentation are English. Runtime string literals (UI copy for the Chinese locale, document-template headings) stay unchanged because they are part of the product contract.

## Commit messages

Use [Conventional Commits](https://www.conventionalcommits.org/): `feat:`, `fix:`, `docs:`, `test:`, `refactor:`, `chore:`.

## Reporting issues

Include the DSH version, Node.js version, steps to reproduce, and the expected versus actual behavior. Do not paste task documents or other project data unless it is needed and safe to share.
