# Phase 10B.2 – remote scene playback: design note

Status: **not implemented: infeasible under the documented API and the current
infrastructure.** Investigated on 19 December 2026 (sections 1–7) and verified
again for Phase 15 on 20 December 2026 (section 8). No remote playback adapter,
Edge Function or Content-Security-Policy change was added. Phase 15 built the
fallback instead: the scene videos of a Pupil Cloud download folder are matched
to recordings by the `recording_id` in each folder's `info.json` and played
locally (section 9, and `data-model.md`, "Scene video from an export folder").
The Hebrew report for the team is
[`phase-15-playback-report.md`](phase-15-playback-report.md).

**Phase 18F (25 December 2026)** takes another route and does not change this finding: the server
makes a private copy of one video, and the application plays the copy
([`scene-video-storage.md`](scene-video-storage.md)).

Phase 10B.1 plays a scene video that the reviewer selects from their own
device; no request reaches Pupil Cloud for media. This note records what the
official sources say about playing the scene video from Pupil Cloud instead,
what remains unknown, and what a later phase would have to change.

Sources were read on 19 December 2026. They may change, so re-check them before
any implementation:

| Source | Used for |
| ------ | -------- |
| Pupil Cloud API specification, `https://api.cloud.pupil-labs.com/v2/swagger.json` (Swagger 2.0, `info.version` 2.0), fetched without a token | Endpoints, roles, response fields |
| Pupil Labs documentation, "Recording Format" (`https://docs.pupil-labs.com/neon/data-collection/data-format/`) | Scene video file naming in downloads |
| Supabase documentation, "Edge Function limits" (`https://supabase.com/docs/guides/functions/limits`) | Runtime limits |

## 1. What the specification documents

| Item | Finding | Status |
| ---- | ------- | ------ |
| File listing | `GET /workspaces/{ws}/recordings/{rid}/files` returns `RecordingFile` items: `id`, `name`, `mimetype`, `size_bytes`, `download_url`, `upload_url`, `uploaded_bytes`, `started_at`, `created_at`, `recording_id`, `workspace_id`. | Verified (spec) |
| File download | `GET /workspaces/{ws}/recordings/{rid}/files/{filename}`, `produces: application/octet-stream`, responses `200` (binary) or `302` ("Redirection url to download file"), `401`, `403`. | Verified (spec) |
| Whole recording | `GET /workspaces/{ws}/recordings/{rid}.zip` (`503` while uploading). A full archive, not a playable stream. | Verified (spec) |
| Recording fields related to viewing | `RecordingWithFilesResponse` carries `transcoded_url`, `transcoding_status` (`queued`, `processing`, `done`, `error`, `n/a`), `is_viewable`, `download_url`, `thumbnail_url`. Their meaning, lifetime and authorisation are **not described**. | Fields verified; semantics not documented |
| `scene_camera.{format}` | "Get Recording's Scene Camera Intrinsics". It returns camera calibration, **not video**. `pupil-cloud-api.md` section 3.15 listed it among file downloads; that entry is corrected. | Verified (spec) |
| Workspace video policy | `WorkspaceResponse.world_video_mode`: `NORMAL`, `NOUPLOAD`, `BLUR`, `NOAUDIO`, `BLUR_NOAUDIO`; and `raw_file_downloads` (boolean). A workspace may hold no scene video, a blurred one, or one without audio. | Verified (spec); effect on the files not documented |
| Byte ranges | No operation documents a `Range` request header, a `206` response or `Accept-Ranges`. | **Not documented** |
| Streaming | No streaming or playback endpoint is documented. The download endpoint must not be assumed to support streaming or seeking. | **Not documented** |
| Roles | `GET` on recordings and files allows `VIEWER`; `DELETE` and `PATCH` of a recording require `OWNER`, `EDITOR`, `ADMIN` or `DEMO`. A token created by a Viewer therefore cannot change or delete recordings. | Verified (spec) |
| Scene video format | The download format "Timeseries Data + Scene Video" names the file `<beginning of section ID>_<section start time>-<section end time>.mp4`. The unit of the times is not stated; a published export has decimal times (`fc7f4f44_0.0-8.235.mp4`, `https://ncc-brain.github.io/PyNeon/tutorials/read_recording_cloud.html`, read on 28 December 2026). The codec is not stated. The name and type of the scene video inside the native `files` listing are not documented. | Partly documented |

## 2. Requirements a remote player would have to meet

1. **Authorisation, per request.** The same chain as the existing functions:
   `verify_jwt`, the user re-checked with their own JWT, an active membership
   with an allowed role in a non-archived study under RLS, and the configured
   study (`integrationScope.ts`).
2. **Project membership, per recording.** Before any file request: the recording
   must be listed by the verified project (`daniel test`, by UUID) and carry the
   same `id` and `workspace_id`, and the study must hold a reference to it
   (`recordings.pupil_cloud_id`, read under RLS). The browser sends only the
   study and the internal recording identifier, never a Pupil Cloud identifier,
   file name or URL.
3. **No token and no upstream URL in the browser.** The developer token stays in
   the Edge Function secrets. A `302` location, `download_url`,
   `transcoded_url` or `thumbnail_url` is never returned to the browser.
4. **GET only, no harm to the originals.** Every Pupil Cloud request stays a
   `GET`; nothing is created, changed, moved or deleted in Pupil Cloud.
5. **No persistence.** No copy of the video in Supabase Storage, the database or
   the browser cache (`Cache-Control: no-store` on any proxied response).

## 3. Options

| Option | Description | Assessment |
| ------ | ----------- | ---------- |
| A. Server proxy with byte ranges | An Edge Function reads the file server-side (following the `302` itself) and passes `Range` requests through, so the browser can seek. | The only option that meets section 2. **Blocked:** upstream `Range` support is not documented, for the API or for the `302` target. Without it, every seek would re-read the file from the start. |
| B. Return the `302` location or `download_url` to the browser | The browser plays directly from the storage location. | **Rejected:** exposes raw upstream URLs (forbidden), lets anyone holding the link play the video while it is valid, and requires widening the Content-Security-Policy to an unknown storage origin. |
| C. Copy to Supabase Storage, play through signed URLs | A server-side copy per recording. | **Rejected for now:** stores identifiable video outside Pupil Cloud, against the 10B.1 rule not to persist media. Requires an explicit decision of the project owner and an ethics review of the storage. |
| D. Keep local playback (10B.1) | The reviewer opens the file downloaded from Pupil Cloud's own interface. | **Recommended** until the open questions of section 6 are answered. |

## 4. Runtime limits (Supabase Edge Functions)

Per the Supabase limits page: memory 256 MB; wall-clock duration 150 s (Free)
or 400 s (Pro and above); CPU time 2 s per worker (async I/O excluded); request
idle timeout 150 s (`504`); exceeding a resource limit returns `546`. A proxy
must therefore stream (never buffer a file in memory) and keep each response
short. Playing a long scene video in one response is not feasible under the
wall-clock limit; it only works if the browser can request small ranges and the
upstream honours them (option A). Egress volume and cost were not assessed.

## 5. Revocation

- A revoked membership, an archived study or a disabled integration
  (`PUPIL_INTEGRATION_ENABLED`) stops every **new** request, because each range
  request is authorised again.
- A response already in progress continues until it ends or reaches the runtime
  limit; ranges should be kept small so that this window stays short.
- Rotating the Pupil Labs token is done in the Edge Function secrets. Whether a
  running worker picks up a changed secret without redeployment is not
  documented; redeploy after rotation to be sure.
- In the browser, sign-out, switching study and leaving the clip unmount the
  player, as in 10B.1.

## 6. Questions for Pupil Labs before any implementation

1. Does `GET …/files/{filename}`, or the location it redirects to, honour
   `Range` and answer `206`? Is the redirect location time-limited, and for how
   long?
2. Which entry of the `files` listing is the scene video, by documented
   `mimetype` or name, and with which codec?
3. What are `transcoded_url`, `transcoding_status` and `is_viewable`, and are
   they meant for API clients?
4. How does `world_video_mode` (`NOUPLOAD`, `BLUR`, `NOAUDIO`) affect the files
   and their availability through the API?
5. Rate limits or quotas for file downloads.

## 7. What a later phase would change

- A new Edge Function (manual deployment from the Dashboard bundle) with a
  separate, tested streaming fetch path. The current `boundedFetch` caps every
  response at 1 MiB and refuses redirects on purpose; it must stay as it is for
  the existing functions.
- The Content-Security-Policy: `media-src` would gain the configured Supabase
  origin. `connect-src` would not change. `validate-dist.mjs` and its tests
  would be updated deliberately.
- `scripts/edge-functions.test.mjs`: the new function must still contain `GET`
  requests to Pupil Cloud only.
- An explicit decision of the project owner: CLAUDE.md lists video download as
  outside every phase so far.
- Tests against mocked upstream responses that follow the documented shapes
  only, as for the existing functions. A first live trial on a recording
  outside the research project, never on participant data.

## 8. Phase 15 verification and decision (20 December 2026)

The sources were read again, together with the web standards that decide how a
browser could play a remote file. No source was read that requires an account,
and no request was made to Pupil Cloud with a token or to a Supabase project.

| Source | Finding |
| ------ | ------- |
| Pupil Cloud API specification (`swagger.json`, 106,838 bytes, SHA-256 `09a8faac55ec58ef40e300516c5b1c19971ec6ad72c571c708e1a364f3eba893`, Swagger 2.0, `info.version` 2.0, 47 paths) | Section 1 still holds. The strings `Range`, `206`, `Accept-Ranges`, `Content-Range`, `signed` and `presign` occur nowhere in the specification. `stream` occurs only as a boolean query parameter of the AOI statistics operations. `download_recording_file` declares no header parameter and answers `200` (binary) or `302`. |
| Pupil Labs documentation, "Recording Format" | The "Timeseries Data + Scene Video" download has one folder per recording, named `<recording name>-<start of recording ID>`, with an `info.json` (`recording_id`; `duration` and `start_time` in nanoseconds; also wearer, workspace, template and device fields) and the scene video `<beginning of section ID>_<section start time>-<section end time>.mp4`. The codec is not stated. |
| Pupil Labs documentation, "Data streams" | Scene camera at 30 Hz, 1600 × 1200 px; eye cameras at 200 Hz. |
| Pupil Labs documentation, "Workspaces" | A Viewer can download data and play recordings back in Pupil Cloud's own interface. |
| Supabase documentation, "Edge Function limits" | As in section 4: 256 MB memory, 150 s wall clock on the Free plan (400 s on Pro and above), 2 s CPU per request, idle timeout 150 s. |
| Supabase documentation, "Egress" and "Pricing" | Free plan: 5 GB uncached and 5 GB cached egress per month, 500,000 Edge Function invocations, projects paused after a week of inactivity. Pro plan ($25 per month): 250 GB and 250 GB, 2 million invocations; above that $0.09 per GB uncached, $0.03 per GB cached and $2 per million invocations; the spend cap is on by default. Edge Function responses count toward egress. |
| WHATWG Fetch standard (HTTP-redirect fetch) | On a cross-origin redirect only the `Authorization` header is removed from the request. Pupil Cloud authenticates with the custom header `api-key`, so a server-side `fetch` with `redirect: 'follow'` would forward the token to whatever origin the `302` names. |
| W3C Media Source Extensions, ISO BMFF byte stream format | Media Source Extensions accept fragmented MP4 only (an initialization segment with `moov` and `mvex`, then `moof` media segments). A plain MP4 cannot be appended piece by piece. |
| HTML media elements | The request a `<video src>` element makes cannot carry custom headers, so it cannot carry the user's Supabase access token. |

### Blockers

The requirements of section 2 cannot all be met with what is documented:

1. **B1 – Which file is the scene video.** The `files` listing documents `name`
   and `mimetype` per entry but not which entry is the scene video. A recording
   also holds eye-camera video, and the names and formats of the native files
   are not documented. Choosing "the MP4" would be a guess, and a wrong guess
   shows a child's eye video instead of the scene.
2. **B2 – Seeking.** No operation documents `Range` requests or `206` answers,
   and there is no documented streaming endpoint (`transcoded_url` and
   `is_viewable` have no documented meaning). Without byte ranges a proxy must
   send the file from the start for every seek.
3. **B3 – The redirect.** The origin and lifetime of the `302` location are not
   documented. Following it on the server means removing `api-key` by hand and
   fetching from an origin that cannot be allow-listed in advance; the
   existing functions refuse redirects on purpose (`redirect: 'manual'`,
   enforced by `scripts/edge-functions.test.mjs`). Passing the location to the
   browser is option B of section 3 (rejected): a URL that plays for anyone who
   holds it while it is valid, and a `media-src` widened to an unknown origin.
4. **B4 – Limits.** One response may run at most 150 s on the Free plan. A scene
   video of several minutes cannot be relayed in one response to a tablet
   unless small ranges work (B2). Egress on the Free plan is 5 GB a month.
5. **B5 – Authenticating the player.** `<video src>` cannot send the access
   token. The alternatives are a credential in the URL, which is a reusable
   bearer credential while it is valid (excluded by the Phase 15 requirement
   never to expose a reusable credential to the browser), or `fetch` with the
   token into memory followed by an object URL, which downloads the whole file
   before playback (no streaming; hundreds of megabytes in a tablet's memory).
   Streaming through Media Source Extensions would need fragmented MP4, and the
   format of the Pupil Cloud files is not documented.
6. **Policy.** CLAUDE.md and the approvals of Phases 9C and 10A exclude any
   download of video by the application. A proxy downloads video through
   Supabase; that needs an explicit decision of the project owner, not a code
   change.

**Decision.** No remote playback adapter is built. Nothing was added to the
Edge Functions, the database or the Content-Security-Policy. The bundle test
now also fails if any function refers to `/files`, `.zip`,
`raw-data-export`, `download_url`, `transcoded_url`, `thumbnail_url`,
`upload_url` or `.mp4`, or follows a redirect.

### Costs

- **The fallback (section 9) costs nothing** for the application: the files
  are read in the browser, so there is no Supabase egress and no function
  invocation. The download itself happens in Pupil Cloud's own interface,
  under the lab's Pupil Cloud plan; its download limits were not part of the
  sources read.
- **A proxy, for comparison only.** Monthly egress ≈ clips × average file size
  × viewings, multiplied again by the number of seeks if ranges do not work
  (B2). The size of a scene video file is not documented and was not measured.
  As an illustration with **assumed** values – 50 children, 3 clips each, two
  viewings, 100 MB or 300 MB per clip – one pass is 30 GB or 90 GB: six to
  eighteen times the Free plan's 5 GB; within the Pro plan's 250 GB at $25 a
  month, with $0.09 per GB beyond it. Measure the size of one real export
  before using any of these figures.

## 9. The fallback built in Phase 15

The reviewer downloads the recordings from Pupil Cloud's own interface
("Timeseries Data + Scene Video"), extracts the archive and selects the folder
once in the classification queue. The browser reads only the `info.json` of
each recording folder (at most 1 MiB each), keeps `recording_id` and
`duration`, and matches a folder to a recording of the study only when the
`recording_id` equals the recording's stored Pupil Cloud identifier. The
folder names (which contain the Pupil Cloud recording name) are never shown or
compared, and the videos are not read until the reviewer plays them. The
association is shown as verified only when the video came from that folder and
neither the `info.json` duration nor the video's own duration differs from the
recorded duration by more than two seconds; otherwise the reviewer confirms it
by hand as in Phase 10B.1. Everything stays in memory and is forgotten on
removal, sign-out, session expiry, study switch and reload. Details:
`data-model.md`, "Scene video from an export folder (Phase 15)".

## 10. Conditions to reopen remote playback

All of the following, in writing:

1. Pupil Labs documents which `files` entry is the scene video, its codec and
   container, and whether it is fragmented MP4.
2. Pupil Labs documents `Range` and `206` for the file endpoint or its redirect
   target, with the redirect origin and how long a location stays valid – or
   documents a playback endpoint meant for API clients.
3. The project owner decides that video may pass through the server, which
   plan carries the egress, and how a browser request is authenticated without
   a reusable credential in a URL (for example Media Source Extensions fed by
   `fetch` with the access token, if the files are fragmented).
4. A new, separately tested function with its own streaming fetch path
   (`boundedFetch` stays as it is), `media-src` or `connect-src` widened by a
   deliberate decision, and a first trial on a recording outside the research
   project.
