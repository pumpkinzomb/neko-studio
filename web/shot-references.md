# Project shot references

Use `/api/shot-references?session=<encoded project ID>` on the signed-in worker. GET returns the state directly, with no caching. POST requires a matching Origin and JSON, up to 1,000,000 bytes. A successful POST returns the complete committed state.

```json
{
  "version": 3,
  "imported": true,
  "assets": [{"path":"uploads/actor.jpg","kind":"character","note":"Blue coat"}],
  "bindings": {"shot-1":["uploads/actor.jpg"],"shot-2":[]}
}
```

Initial values are version 0, imported false, an empty list and an empty map. Each change increments the project version once. Use the last read version for every write. On HTTP 409 with `{"error":"conflict"}`, refetch and reconcile before editing. Never silently replay a stale snapshot. Invalid changes return 400, foreign origins 403 and unknown projects 404. Keep local data on errors, including ambiguous responses. Re-read to check whether a write committed.

| POST body fields | Behavior |
| --- | --- |
| `{action:"save",version,assets?,bindings?}` | Replace the entire tray if supplied. Patch only named shots, using an empty array to explicitly detach all. Removing a tray item keeps its existing bindings visible as untracked. |
| `{action:"replace",version,from,to,shots}` | Supply two paths and a nonempty unique list of shot IDs. Each must contain the source and lack the target. The target must be in the tray. Preserve order and all other shots. Any invalid target aborts the whole edit. |
| `{action:"import",version,assets,bindings}` | Send parsed browser v1 assets and known production bindings once, after successful local reads and project verification. Preserve server metadata and existing shot lists, even empty ones. Ignore missing or untracked images, unknown shots and `_draft`. Later imports return current state even with the original version. Retain the original browser data. |

Use up to 48 unique project image paths, kinds `character`, `product`, `location`, `prop`, and notes up to 280 UTF-16 units. Bind up to nine distinct paths per shot in input order. Uploads support JPEG, PNG, WebP, GIF and AVIF. Known generated image paths support the same formats except AVIF. The server checks path, file type, links and image signatures. Generation retains the stricter provider size and format checks.

## Generation

On `/api/motion` actions `prepare`, `reviewFrame` and `frame`, send the production `shot`, the current `referenceVersion` and ordered `references` objects with path, kind and note. Include an empty list for text only. Standalone drafts omit shot and stay outside production bindings. Before first storage, legacy callers can omit the version. Continue using the existing BYOK header and positive confirmation. Video submit needs only session, action, ticket and confirmed. Cancellation discards the review locally without sending a paid request.

A changed project reference version or production file invalidates the review, including after an undo. On 409 stale, reload and review again. Never auto-submit. Status, poll, history and explicit uncertain-job dismissal remain independent of reference state. The commitment point is the durable uncertain job under the production lock. The provider call runs after releasing the lock.
