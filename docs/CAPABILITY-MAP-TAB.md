# Project Capability Map Tab — Design and Interaction

> Goal: add an **optional** 「项目能力地图」(Project Capability Map) Tab to the Tasks panel. Each Workspace can link to a self-contained HTML file inside the project; once opened it is displayed in a sandbox inside the board, and not linking it does not affect the board.
> Reference file: `docs/architecture/parity/capability-map.html` (480 KiB, self-contained HTML/CSS/JS).

## 1. Product tradeoffs

- **Not a task detail Tab**: the capability map is project-level material, not an attachment of a single task; it goes in a top-level Tab of the Tasks panel.
- **Not mandatory configuration**: the Tab always exists; when unlinked it shows an explanation and a path input; no modal, no blocking of the board.
- **No file browser**: only entering/pasting a project-relative path is allowed, with the Host validating existence, extension, and boundaries; avoids introducing a directory tree for a small feature.
- **No arbitrary file serving**: read-only `.html`/`.htm`, read only from the current Workspace, max 5 MiB.
- **No external-link/external-resource proxying**: the HTML must be self-contained; external scripts/styles/images are blocked by CSP, avoiding turning the board into a general-purpose web host.

## 2. Data model

`board.json` gains an optional `map`:

```json
{
  "map": {
    "path": "docs/architecture/parity/capability-map.html",
    "title": "capability-map.html",
    "linkedAt": "2026-11-26T07:30:00.000Z",
    "updatedAt": "2026-11-26T07:30:00.000Z"
  }
}
```

- Defaults to `null`; old board files are automatically normalized to `null`, no migration required.
- Linking/replacing/unlinking all make the board `revision + 1`, reusing the existing optimistic concurrency.
- `state.map` additionally returns `available`, `bytes`, and `error` when unavailable; the client does not put a bad path straight into the iframe.

## 3. Interaction

### Tab

- Panel top: `看板` (Board) / `项目能力地图` (Project Capability Map).
- Switching to the map Tab: hide task filters/create, keep the project selector and refresh; switching back to the board restores them.
- Switching projects: each Workspace has an independent map; the map editing state resets; project selection still follows the persistence of the previously selected project.

### Unlinked

- Card: title, short description, path input (placeholder uses the reference path), `关联` (Link).
- Hints: relative to the project root; `.html`/`.htm` only; max 5 MiB; displayed sandboxed, cannot access board data.
- Link succeeds: `load()` refreshes the state and the map Tab immediately shows the iframe; on failure: inline error in the card + toast.

### Linked

- Toolbar: path (monospace, truncated), `重新加载` (Reload), `新标签页打开` (Open in new tab), `更换` (Replace), `解除关联` (Unlink).
- iframe: fills the remaining height, `sandbox="allow-scripts"`, does not load same-origin; does not cover the board layout.
- File deleted/out of bounds: show 「关联的能力地图不可用」 (The linked capability map is unavailable) + path/reason + replace/unlink; do not stuff a 404 page into the iframe.

### Failures and boundaries

| Situation | Behavior |
|---|---|
| Path empty/absolute/contains `..` | 400, inline error in the card |
| Not `.html`/`.htm` | 400, inline error in the card |
| File does not exist | 404, inline error in the card |
| File > 5 MiB | 413, inline error in the card |
| Symlink escaping the project | rejected by realpath validation |
| File deleted after linking | `state.map.available=false`, show replace/unlink |
| revision conflict | existing `REVISION_CONFLICT` handling, retry after refresh |

## 4. Server and security

### Validation

- The path must be relative, normalized with `/`, rejecting `..`, absolute paths, drive letters, NUL.
- Only `.html`/`.htm` are allowed.
- `realpath(project.path)` + `realpath(file)` double-confirm the file is still inside the Workspace; blocks symlink escape.
- `stat().isFile()`; max 5 MiB.
- Validated at link time and validated again on every read; nothing is read after deletion.

### Route

`GET /api/task-board/map?workspaceId=...`

- Goes through the existing owner-only `/api` carrier; no new unauthenticated custom routes.
- Only reads paths already linked in the board; does not accept arbitrary file paths in the query.
- Returns `text/html; charset=utf-8`, `cache-control: no-store`, `x-content-type-options: nosniff`, `referrer-policy: no-referrer`.
- Errors also return an HTML error page (which the iframe can display directly), not JSON.

### Sandbox

Response headers:

```text
Content-Security-Policy: sandbox allow-scripts; default-src 'none';
  style-src 'unsafe-inline'; script-src 'unsafe-inline';
  img-src data:; font-src data:; connect-src 'none';
  base-uri 'none'; form-action 'none'
```

iframe:

```html
<iframe sandbox="allow-scripts" referrerpolicy="no-referrer" />
```

Effects:

- The HTML's inline CSS/JS can run, and scripts can manipulate their own DOM;
- But it cannot read the DSH page's localStorage/cookie/board data;
- `connect-src 'none'` forbids fetch/XHR, preventing exfiltration of board data or cross-origin writes to `/api`;
- External scripts/styles/images are blocked, so the capability map must be self-contained HTML;
- `allow-same-origin` is not added, avoiding same-origin privilege escalation.

## 5. Implemented acceptance

- Linking the real file `docs/architecture/parity/capability-map.html` → `state.map.available=true`, and `readMap` returns HTML.
- Paths `../outside.html`, `.txt`, and missing files are all rejected.
- After the file is deleted, `state.map.available=false` and `readMap` returns 404.
- After `map.clear`, state.map=null.
- The route returns HTML, the CSP sandbox, and `connect-src 'none'`; errors return an HTML error page.
- The client Tab passes `node --check` and the client module smoke; the map iframe needs visual acceptance after refreshing the page.

## 6. Not doing

- Directory browsing/file picker;
- Arbitrary file types;
- External CDN/images/scripts;
- Linking a map per task (project-level is enough);
- Running scripts inside the iframe that require DSH same-origin capabilities.
