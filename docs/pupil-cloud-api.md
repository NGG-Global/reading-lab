# Pupil Cloud API – capability matrix (Phases 9C, 10A, 18A and 18D)

This document records what the official Pupil Cloud API documents, as checked on
**18 December 2026**, and what the project uses. It is the basis for the
connection test (`docs/pupil-connection-test.md`) and for any later recording
discovery. Nothing here was tested against a live Pupil Cloud account: no
request was sent with a token, and no workspace, project or recording was read.

**Updated on 21 December 2026 for Phase 18A:** section 7 adds the addresses
found in official Pupil Labs example code, the evidence classes and the
requests of the data diagnostic.

**Updated on 23 December 2026 for Phase 18D:** section 8 is the capability matrix
of the research data acquisition. The API may have changed since; check the
specification again before relying on it.

## 1. Sources and method

| Source | Address | How it was used |
| ------ | ------- | --------------- |
| Pupil Cloud API, Swagger UI | `https://api.cloud.pupil-labs.com/v2` | Entry page; links the specification below. Linked as "Pupil Cloud API" from the official Pupil Labs documentation. |
| Pupil Cloud API, OpenAPI (Swagger 2.0) specification | `https://api.cloud.pupil-labs.com/v2/swagger.json` | **Primary source.** Fetched without a token on 2026-12-18 (23:18 UTC). `info.version` 2.0, host `api.cloud.pupil-labs.com`, base path `/v2`. Every endpoint below is quoted from it. |
| Pupil Labs documentation – Workspaces | `https://docs.pupil-labs.com/neon/pupil-cloud/workspaces/` | Workspace isolation statement. |
| Pupil Labs documentation – Projects | `https://docs.pupil-labs.com/neon/pupil-cloud/projects/` | Projects, events and enrichments live inside a project; a recording can be added to existing projects. |
| Pupil Labs documentation – Data format | `https://docs.pupil-labs.com/neon/data-collection/data-format/` | Units of exported CSV files. |
| Pupil Labs documentation – Enrichments, Reference Image Mapper, Auto Image Mapper, Areas of Interest, Events | `https://docs.pupil-labs.com/neon/pupil-cloud/enrichments/` and the pages under it; `https://docs.pupil-labs.com/neon/pupil-cloud/areas-of-interest/`; `https://docs.pupil-labs.com/neon/pupil-cloud/events/` | Product behaviour in the Pupil Cloud interface. These pages describe no REST endpoints. |
| Pupil Labs Alpha Lab – Gaze metrics in AOIs; Multi-measure AOI | `https://docs.pupil-labs.com/alpha-lab/gaze-metrics-in-aois/`, `https://docs.pupil-labs.com/alpha-lab/multi-measure-aoi/` | Where a developer token is created (`https://cloud.pupil-labs.com/settings/developer`). The pages link Google Colab notebooks, which were **not** opened. |
| `pupil-labs/aois_module` (official Pupil Labs GitHub organisation, MIT licence) | `https://github.com/pupil-labs/aois_module` | Read only to check how Pupil Labs' own code calls the API (`_to_cloud.py`). Treated as an example, **not** as proof of a supported endpoint. |

Not opened or not accessible: the Colab notebooks linked from Alpha Lab,
the `pupil-labs/npp-cloud-events` repository, and the archived 2020
`pupil-cloud-client-python` client (out of date by its own archive status).
GitHub could not be reached directly from the development environment; the
`aois_module` file was read through a separate web fetch. No terms of service,
service-level or quota page for the API was found.

### Verification status vocabulary

| Status | Meaning |
| ------ | ------- |
| **Verified (spec)** | The endpoint, method, parameters and response schema appear in the official specification fetched on 2026-12-18. Not exercised against a live account. |
| **Verified (docs)** | Stated in the official Pupil Labs documentation pages above. |
| **Official code only** | Appears in official Pupil Labs code but not in the published specification. Not relied on. |
| **Not documented** | Searched for and not found in the specification or the documentation. |
| **Unverified** | Plausibly related, but the specification does not say enough to rely on it. |

## 2. Basics

| Item | Finding | Status |
| ---- | ------- | ------ |
| Base URL and version | `https://api.cloud.pupil-labs.com/v2` (Swagger 2.0, `info.version` "2.0"). The project fixes this origin in `supabase/functions/_shared/pupilCloudClient.ts` (`PUPIL_CLOUD_API_BASE`). | Verified (spec) |
| Authentication header | Security definition `api_key`: header **`api-key: <developer token>`** (no `Bearer` prefix). Each operation accepts `api_key` **or** a second scheme `workspace_id` (header `workspace-id`), whose purpose the specification does not explain. The project sends `api-key` only. | Verified (spec) |
| Token issue | Developer token created by a Pupil Cloud user at `https://cloud.pupil-labs.com/settings/developer`. Token scope, lifetime and revocation are **not documented**. | Verified (docs) / scope not documented |
| Response envelope | `{ "code": number, "result": …, "status": string }`. | Verified (spec) |
| Status codes | 200, 201, 302, 400, 401, 403, 404, 409, 410, 503 appear in the specification. **429 does not.** Several read operations list only 200/401/403 (for example `GET /projects/{project_id}`: a 404 is not documented, so the connection test treats an undocumented 404 as "not found" defensively). | Verified (spec) |
| Roles | Each operation lists the workspace roles allowed (`x-pupilcloud.roles`: OWNER, ADMIN, EDITOR, VIEWER, sometimes DEMO). Reading a workspace, project or recording is allowed to VIEWER. | Verified (spec) |
| Workspace isolation | "All recordings, wearers, templates, labels, and enrichments are isolated within a workspace and can not exist in another workspace at the same time." | Verified (docs) |

## 3. Capability matrix (the 16 items requested)

Summary first; details per item follow.

| # | Capability | Endpoint (method) | Status | Used in 9C |
| - | ---------- | ----------------- | ------ | ---------- |
| 1 | Base URL and version | `https://api.cloud.pupil-labs.com/v2` | Verified (spec) | Yes (fixed origin) |
| 2 | Authentication header | `api-key` header | Verified (spec) | Yes |
| 3 | Workspace discovery | `GET /workspaces/`, `GET /workspaces/{workspace_id}` | Verified (spec) | `GET /workspaces/{workspace_id}` only |
| 4 | Recording labels and label IDs | `GET /workspaces/{workspace_id}/labels/`, `GET …/labels/{label_id}` | Verified (spec) | No (superseded by project scoping) |
| 5 | Server-side filtering by label | – | Not documented | No |
| – | Project scoping (added by the architecture update) | `GET /workspaces/{workspace_id}/projects/{project_id}`, `GET …/projects/{project_id}/recordings/` | Verified (spec) | Project read only |
| 6 | Recording metadata | `GET /workspaces/{workspace_id}/recordings/{recording_id}` | Verified (spec) | No |
| 7 | Wearer metadata | `GET /workspaces/{workspace_id}/wearers/{wearer_id}` | Verified (spec) | No |
| 8 | Duration and timestamp units | `duration_ns`, `recorded_at`, `offset_s`, `epoch_ns` | Verified (spec) + Verified (docs) | No |
| 9 | Pagination | – | Not documented | – |
| 10 | Rate limiting | – | Not documented | Handled defensively |
| 11 | Enrichment listing | – | Not documented | No |
| 12 | Reference Image Mapper via API | – (markerless endpoints only) | Not documented / Unverified | No |
| 13 | Auto Image Mapper via API | – | Not documented | No |
| 14 | AOI retrieval and creation | AOI **labels** and AOI statistics under a project; AOI geometry only in official code | Verified (spec) for labels and statistics; Official code only for AOI geometry | No |
| 15 | Fixation and gaze data downloads | Recording files, ZIP and raw-data export only | Verified (spec) | No (forbidden in this phase) |
| 16 | Recording events: retrieve and create | Workspace-level and project-level event endpoints | Verified (spec) | No (creation forbidden) |

### 3.1 Base URL and version

- **Endpoint:** `https://api.cloud.pupil-labs.com/v2` (host + `basePath`).
- **Identifiers / parameters:** none.
- **Response:** every JSON endpoint wraps its body in `{code, result, status}`.
- **Source:** `https://api.cloud.pupil-labs.com/v2/swagger.json` (`host`, `basePath`, `info.version`).
- **Status:** Verified (spec). The version is part of the path; no version
  header or deprecation policy is documented.

### 3.2 Authentication header

- **Header:** `api-key: <token>`; `securityDefinitions.api_key = {type: apiKey, in: header, name: "api-key"}`.
- **Alternative scheme:** `workspace_id = {type: apiKey, in: header, name: "workspace-id"}`, listed as an alternative on every operation. Purpose not documented; not used.
- **Observation:** official example code (`aois_module`) sends `api-key` and, on one call, a header spelled `workspace_id` (underscore), which differs from the specification. The project does not copy it.
- **Source:** specification `securityDefinitions` and per-operation `security`.
- **Status:** Verified (spec).

### 3.3 Workspace discovery

| Endpoint | Method | Identifiers | Parameters | Response (`result`) |
| -------- | ------ | ----------- | ---------- | ------------------- |
| `/workspaces/` | GET | – | – | list of workspaces of the token's user |
| `/workspaces/{workspace_id}` | GET | `workspace_id` (UUID) | – | `WorkspaceResponse`: `id`, `name` (required), `status`, `plan_id`, `created_at`, `updated_at`, `deleted_at`, `deleted_by_user_id`, `world_video_mode`, `raw_file_downloads`, … |

- **Documented responses:** 200, 401, 403, 404 for the single workspace.
- **Used:** only `GET /workspaces/{PUPIL_WORKSPACE_ID}`, with the identifier taken from a server-side secret. The list endpoint is never called, so the function never learns about the user's other workspaces.
- **Status:** Verified (spec).

### 3.4 Recording labels and label identifiers

| Endpoint | Method | Identifiers | Response (`result`) |
| -------- | ------ | ----------- | ------------------- |
| `/workspaces/{workspace_id}/labels/` | GET | `workspace_id` | list of `LabelsResponse`: `id`, `name`, `color`, `description`, `recording_ids[]`, `template_ids[]`, `created_at`, `updated_at` |
| `/workspaces/{workspace_id}/labels/{label_id}` | GET | `workspace_id`, `label_id` | one label, including `recording_ids[]` |

A recording carries `label_ids[]`. Recording labels are a different object from
**AOI labels** (3.14) and from **projects** (3.5a). The research team confirmed
that the study is organised as a project, not by a recording label, so labels
are not used. Status: Verified (spec).

### 3.5 Server-side filtering by recording label

`GET /workspaces/{workspace_id}/recordings/` accepts **one** query parameter,
`trashed`. No label, project, date or wearer filter is documented. The only
label-scoped read is the label resource itself (its `recording_ids`).
Status: **Not documented** for the recordings listing.

### 3.5a Project scoping (architecture update)

| Endpoint | Method | Identifiers | Response (`result`) | Roles |
| -------- | ------ | ----------- | ------------------- | ----- |
| `/workspaces/{workspace_id}/projects/{project_id}` | GET | `workspace_id`, `project_id` | `Project`: `id`, `name` (required), `recording_ids[]`, `filter_ids[]`, `created_at`, `created_by_user_id`, `updated_at`, `deleted_by_user_id` | OWNER, ADMIN, EDITOR, VIEWER, DEMO |
| `/workspaces/{workspace_id}/projects/{project_id}/recordings/` | GET | `workspace_id`, `project_id` | list of `ProjectRecording`: `project_id`, `recording_id`, `events[{name, count}]` | same |
| `/workspaces/{workspace_id}/projects/` | GET | `workspace_id` | list of `Project` | same |

Findings that shape the design:

- The `Project` schema has **no `workspace_id` field**. That a project belongs
  to the configured workspace can be established only by reading it through the
  workspace-scoped path (`/workspaces/{ws}/projects/{pid}`); the project read
  is never made through any other path. For individual recordings the
  `Recording` schema does carry `workspace_id`, which a later discovery step
  checks as well (`supabase/functions/_shared/recordingScope.ts`).
- Documented responses for the single project are 200, 401 and 403 only.
- The project recordings listing returns identifiers and event counts only, no
  recording metadata, so metadata would be read per recording (3.6), and only
  for identifiers in the project.
- According to the Projects documentation a recording can be added to more
  than one project. Project membership does not make a recording exclusive to
  the study.
- `POST` / `DELETE /projects/{project_id}/recordings/{recording_id}`, `PATCH` /
  `DELETE /projects/{project_id}` and `DELETE /projects/` exist. They change
  Pupil Cloud and are never called.
- **Status:** Verified (spec). The 9C connection test reads the project
  resource only (not its recordings listing).

### 3.6 Recording metadata

| Endpoint | Method | Identifiers | Parameters | Response (`result`) |
| -------- | ------ | ----------- | ---------- | ------------------- |
| `/workspaces/{workspace_id}/recordings/` | GET | `workspace_id` | `trashed` | list of `Recording` for the **whole workspace** |
| `/workspaces/{workspace_id}/recordings/{recording_id}` | GET | `workspace_id`, `recording_id` | – | `RecordingWithFilesResponse`: `id`, `workspace_id`, `name`, `wearer_id`, `label_ids[]`, `template_id`, `template_data`, `recorded_at`, `duration_ns`, `device_*`, `is_processed`, `is_uploaded`, `trashed_at`, `files[]`, `download_url`, `thumbnail_url`, … (about 50 fields) |

The workspace listing would return recordings of every project in the shared
workspace, so the project must never call it (requirement: never retrieve an
unrelated dataset to filter it later). Fields such as `name`, `template_data`,
`download_url` and `thumbnail_url` can carry participant or media information;
a later discovery step must keep an allowlist of fields. Status: Verified (spec).

### 3.7 Recording wearer metadata

| Endpoint | Method | Identifiers | Response (`result`) |
| -------- | ------ | ----------- | ------------------- |
| `/workspaces/{workspace_id}/wearers/{wearer_id}` | GET | `workspace_id`, `wearer_id` | `Wearer`: `id`, `name` (required), `workspace_id`, `photo_url`, `ied`, `offset_correction*`, `training_*`, `archived_at`, … |
| `/workspaces/{workspace_id}/wearers/` | GET | `workspace_id` | list of wearers of the workspace |

A wearer **name** and **photo** may identify a person. Whether the lab stores
the participant code in the wearer name is not known (open question in
`docs/pupil-cloud-integration.md`). Wearer data is not read in this phase.
Status: Verified (spec).

### 3.8 Duration and timestamp units

| Field | Unit | Source |
| ----- | ---- | ------ |
| `Recording.duration_ns` | integer, nanoseconds | spec |
| `Recording.recorded_at`, `created_at`, `updated_at` | `date-time` string | spec |
| `RecordingEvent.epoch_ns` | integer, nanoseconds | spec |
| `RecordingEvent.offset_s`, `ProjectRecordingEvent.offset_s` | seconds ("time offset within recording (seconds)") | spec |
| Exported CSV `timestamp [ns]` | UTC timestamp in nanoseconds | docs (Data format) |
| Exported fixations/saccades `duration [ms]` | milliseconds | docs (Data format) |

The time zone of `recorded_at` is not stated beyond the `date-time` format.
The application stores duration in seconds (`durationSeconds`); a conversion
`duration_ns / 1e9` will be needed and must keep `null` when the field is
absent. Status: Verified (spec) and Verified (docs).

### 3.9 Pagination

No pagination parameters, cursors or `Link` headers are documented for the
workspace recordings listing, the project listing or the project recordings
listing. The only `limit` / `start` / `end` parameters belong to the markerless
point-cloud and camera-pose endpoints. Status: **Not documented.** A later
discovery step must therefore bound what it reads (one project, a maximum
number of identifiers) rather than rely on pages.

### 3.10 Rate limiting

No rate limit, quota, `429` response or `Retry-After` header is documented.
Status: **Not documented.** The connection test still treats `429` as
"rate limited", reads a numeric `Retry-After` (capped at one hour), does not
retry automatically, and sends at most two requests per test.

### 3.11 Enrichment listing

No endpoint lists enrichments or returns their type, status or results.
`enrichment_id` appears only as a path parameter of AOI statistics and export
(`/projects/{project_id}/enrichments/{enrichment_id}/aois:stats`, `aois:export`)
and as a query parameter (`enrichment_ids`) of `aoi_labels:stats` and
`segmentation_bar_chart:stats`. Enrichment identifiers would have to be copied
from the Pupil Cloud interface. Status: **Not documented.** Official example
code lists enrichments at an address outside the specification (section 7).

### 3.12 Reference Image Mapper

The specification has no endpoint to create, list or read a Reference Image
Mapper enrichment. Two read endpoints may be related, but the specification does
not name the enrichment:

- `GET /workspaces/{workspace_id}/markerless/{markerless_id}/point_cloud.{format}` (`limit`)
- `GET /workspaces/{workspace_id}/markerless/{markerless_id}/recordings/{recording_id}/camera_pose.{format}` (`start`, `end`, `limit`)

Status: **Not documented** (create/list) and **Unverified** (markerless reads).
Results are documented as downloads from the Pupil Cloud interface; official
example code downloads the same export by address (section 7).

### 3.13 Auto Image Mapper

No endpoint in the specification. The documentation page describes the
enrichment in the Pupil Cloud interface only. Status: **Not documented.** Its
export has the same structure as the Reference Image Mapper's (section 7).

### 3.14 AOI retrieval and creation

| Endpoint | Method | Identifiers | Notes | Status |
| -------- | ------ | ----------- | ----- | ------ |
| `/workspaces/{ws}/projects/{pid}/aoi_labels/` | GET, POST | `ws`, `pid` | AOI **labels** (`AoiLabelsResponse`: `id`, `name`, `description`, `aoi_ids[]`, …) – classify AOIs, not recordings | Verified (spec) |
| `/workspaces/{ws}/projects/{pid}/aoi_labels/{aoi_label_id}` | GET, PATCH, POST, DELETE | + `aoi_label_id` | | Verified (spec) |
| `/workspaces/{ws}/projects/{pid}/aoi_labels:stats` | GET, POST | `rids`, `aoi_label_ids`, `classes`, `enrichment_ids` (query) | AOI metrics | Verified (spec) |
| `/workspaces/{ws}/projects/{pid}/enrichments/{eid}/aois:stats` | GET, POST | `rids`, `stream` | AOI metrics per enrichment | Verified (spec) |
| `/workspaces/{ws}/projects/{pid}/enrichments/{eid}/aois:export` | POST | | export | Verified (spec) |
| `/workspaces/{ws}/projects/{pid}/enrichments/{eid}/aois` | GET, POST, DELETE | | AOI geometry. Used by `pupil-labs/aois_module` (`_to_cloud.py`) | **Official code only** – not in the specification |

No AOI geometry endpoint is in the published specification. AOI labels,
recording labels and projects are three different objects. AOI statistics are
aggregates without single fixations. Since Phase 18A the diagnostic counts AOI
labels and the AOIs in the statistics of one enrichment (section 7); no value
is returned.

### 3.15 Fixation and gaze data downloads

There is no JSON endpoint for gaze samples or fixations. Data is available only
as files:

- `GET /workspaces/{ws}/recordings/{rid}/files`, `GET …/files/{filename}` (may answer 302 to a download location)
- `GET /workspaces/{ws}/recordings/{rid}.zip`, `GET|POST /workspaces/{ws}/recordings.zip` (`ids`)
- `GET|POST /workspaces/{ws}/recordings:raw-data-export` (`ids`, `exclude`)

`GET /workspaces/{ws}/recordings/{rid}/scene_camera.{format}`, listed here
until 19 December 2026, returns the scene camera intrinsics, not video or gaze
data ("Get Recording's Scene Camera Intrinsics").

These files hold **raw** data: fixations and gaze in scene camera pixels, not
mapped to a reference image (`docs/pupil-cloud-export-formats.md`, section 6).
They do not replace an enrichment export.

Status: Verified (spec). No application function downloads recordings, video,
gaze or fixations; the Phase 18A diagnostic reads the file list and the first
four bytes of the raw-data export (section 7). Remote scene playback is investigated in
[`phase-10b2-remote-playback.md`](phase-10b2-remote-playback.md). The connection test refuses redirects
(`redirect: 'manual'`) and caps every response at 1 MiB.

Re-verified on 20 December 2026 for Phase 15 (specification SHA-256
`09a8faac55ec58ef40e300516c5b1c19971ec6ad72c571c708e1a364f3eba893`): no
operation documents `Range`, `206`, `Accept-Ranges`, signed or presigned
locations, or a streaming endpoint, and `download_recording_file` declares no
header parameter. Remote playback was therefore not built (design note,
section 8). `scripts/edge-functions.test.mjs` fails if any function except the
Phase 18A diagnostic refers to these file, archive or export operations, to `download_url`, `transcoded_url`,
`thumbnail_url` or `upload_url`, or follows a redirect.

### 3.16 Recording events: retrieval and creation

| Endpoint | Method | Response | Status |
| -------- | ------ | -------- | ------ |
| `/workspaces/{ws}/recordings/{rid}/events` | GET, POST | `RecordingEvent`: `id`, `name`, `epoch_ns`, `offset_s`, `origin` (`recording` / `cloud`), `recording_id`, … | Verified (spec) |
| `/workspaces/{ws}/recordings/{rid}/events/{event_id}` | PATCH, DELETE | | Verified (spec) |
| `/workspaces/{ws}/recordings/{rid}/events:delete` | POST | | Verified (spec) |
| `/workspaces/{ws}/recordings:unique-events` | GET | | Verified (spec) |
| `/workspaces/{ws}/projects/{pid}/recordings/{rid}/events` | GET, POST | `ProjectRecordingEvent`: `id`, `name`, `offset_s`, `origin` (`recording` / `project` / `cloud`), `suppressed`, … ("recording events can not be created/deleted, only suppressed") | Verified (spec) |
| `/workspaces/{ws}/projects/{pid}/recordings/{rid}/events/{event_id}` | PATCH, DELETE | | Verified (spec) |
| `/workspaces/{ws}/projects/{pid}/events/`, `/unique-events/` | GET | events of a project | Verified (spec) |

Event names could later identify the experimental condition of a recording, but
which event names the lab uses is not known. Creating, changing or deleting
events is out of scope; none of these endpoints is called.

## 4. What the connection test sends

Exactly two requests, both `GET`, both with `api-key` and `accept:
application/json`, both to the fixed origin, both built from server-side
secrets only (identifiers validated as UUIDs and lower-cased):

1. `GET https://api.cloud.pupil-labs.com/v2/workspaces/{PUPIL_WORKSPACE_ID}`
2. `GET https://api.cloud.pupil-labs.com/v2/workspaces/{PUPIL_WORKSPACE_ID}/projects/{PUPIL_PROJECT_ID}`

From the answers the function keeps only: whether the workspace identifier
matches and is not deleted; whether the project identifier matches, is not
deleted and is named exactly `daniel test`; and the **number** of
`recording_ids`. Names, user identifiers, dates and the identifiers themselves
are not returned to the browser. Details: `docs/pupil-connection-test.md`.

## 5. Recording discovery and synchronisation (Phase 10A)

Implemented in `pupil-discover-recordings` and `pupil-sync-recordings`
(`supabase/functions/_shared/discovery.ts`, `synchronization.ts`,
`recordingReader.ts`, `recordingMetadata.ts`, `integrationScope.ts`). Every
request uses `GET` on the fixed origin, with the same limits as the connection
test (bounded timeout, 1 MiB response cap, no redirects, no automatic retry).
The workspace recordings listing is never called.

| Step | Endpoint (specification) | What is kept |
| ---- | ------------------------ | ------------ |
| 1. Scope | `GET /workspaces/{ws}/projects/{pid}` | Identifier and name check (`daniel test`), the project's `recording_ids` (at most 2,000) |
| 2. Recording | `GET /workspaces/{ws}/recordings/{rid}`, only for an identifier from step 1 | `id` and `workspace_id` must match; `recorded_at` (RFC 3339 with offset, kept as sent), `duration_ns` (integer, converted to seconds, rounded to milliseconds), `wearer_id`, processing from `gazepipeline_status` (`done`, `processing`/`queued`, `error`) or `is_processed`, availability from `trashed_at` and `is_uploaded` |
| 3. Wearer | `GET /workspaces/{ws}/wearers/{wid}`, once per wearer per request (per-request cache) | `id` must match; `name` is kept only if it is a participant code (below); otherwise it is discarded and never returned |

The recording's `name`, files, URLs, thumbnails, template data, device details,
gaze, fixations and wearer photographs are never read. The project-scoped
listing `GET /workspaces/{ws}/projects/{pid}/recordings/` is checked by a
tested helper (`projectRecordingListing.ts`) but not called: the project's
`recording_ids` give the same scope with one request less.

**Participant code.** The wearer name exactly as entered (no trimming, no case
folding, leading zeros kept), accepted only when it matches
`^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$` – the database rule for participant codes –
and contains at least one digit. The digit rule keeps personal names out of
every response; it is an assumption to confirm with the team.

**Local date and time.** Derived from `recorded_at` in `Asia/Jerusalem`
(`Intl.DateTimeFormat`), so a recording that starts at 00:30 local time belongs
to that local date even when the UTC date is the previous day. The original
`recorded_at` is stored unchanged (`recordings.recorded_at`, migration 0007).

**Discovery.** One batch of 20 recordings per request, at most 4 parallel
Pupil requests, a 30-second budget per request. A batch stopped by `429` or by
the budget is returned as `partial` with the position to resume from and, when
Pupil Cloud sent one, `Retry-After`; recordings not read are reported as
`not_attempted`, never dropped. A fingerprint of the project's identifier list
lets the browser detect a listing that changed between batches. Requests per
batch: 1 (scope) + up to 20 (recordings) + one per distinct wearer.

**Synchronisation.** The browser sends only which recordings go to which
participant and session (`{ studyId, participants, sessions, recordings }`, at
most 25 of each, 16 KiB). The server repeats steps 1–3 for those recordings,
refuses any recording outside the project, whose wearer code differs from the
participant, or whose local date differs from the session, and saves through
`public.save_study_changes` with the caller's JWT (one transaction). A study
not classified `study` is refused before any Pupil request.

Nothing is created, changed or deleted in Pupil Cloud; nothing is downloaded.

## 6. Questions to confirm with Pupil Labs before live use

1. Whether `GET /workspaces/{ws}/projects/{pid}` answers 404 (or 403) for a
   project of another workspace. The specification lists only 200/401/403.
2. Rate limits, quotas and whether `429` with `Retry-After` is returned.
3. Whether the listings are complete without pagination, and any size limit.
4. Token scope (all workspaces of the user or one), lifetime and revocation; and
   whether a read-only token can be issued.
5. The purpose of the `workspace-id` security scheme.
6. Whether the AOI geometry endpoint used by `aois_module` is supported.
7. ~~Where the lab records the participant code and the condition.~~ Decided
   for Phase 10A: the participant code is the wearer name; the condition is not
   recorded in Pupil Cloud and is classified manually in the application.
8. Whether a wearer can be shared across workspaces, and whether wearer names
   are unique within a workspace (the application flags a code that appears
   under several wearers for manual review).

## 7. Data diagnostic and evidence classes (Phase 18A)

Checked on 21 December 2026, without a token. The specification still has
version 2.0 and 47 paths. Findings and recommendation (Hebrew):
[`phase-18a-findings.md`](phase-18a-findings.md).

### 7.1 Evidence classes

| Code | Meaning |
| ---- | ------- |
| `specification` | The address is in the official specification. |
| `official_example` | The address appears in code that Pupil Labs publishes or links from its documentation, **but not in the specification**. It may change without notice. Asked only when the administrator ticks the extended check. |
| `documentation` | The documentation describes the data as part of a download made in the Pupil Cloud interface; no address is documented. |

Addresses found in official example code only:

| Endpoint (`GET`) | Source | Used |
| ---------------- | ------ | ---- |
| `/workspaces/{ws}/projects/{pid}/enrichments/` | Alpha Lab, Multi-measure AOI notebook | Diagnostic, opt-in |
| `/workspaces/{ws}/projects/{pid}/enrichments/{eid}/export` | Alpha Lab, Scanpath on a reference image (linked code) | Diagnostic, opt-in |
| `/workspaces/{ws}/projects/{pid}/enrichments/{eid}/`, `…/aois/` | Alpha Lab, Multi-measure AOI notebook | No |

The enrichment export is a ZIP archive with **mapped** fixation coordinates.
Whether Pupil Labs supports these addresses for external use is an open
question to the vendor. An answer such as 403 or 404 proves nothing about the
recording.

### 7.2 Requests of `pupil-data-diagnostics`

`supabase/functions/_shared/dataDiagnostics.ts`, `diagnosticEndpoints.ts`,
`boundedBinary.ts`, `exportInspection.ts`. At most nine `GET` requests, for one
recording of the verified project:

| # | Address | Evidence | What is kept |
| - | ------- | -------- | ------------ |
| 1 | Project | specification | Scope check (section 5) |
| 2 | Recording | specification | Scope check, `is_processed` |
| 3 | `…/recordings/{rid}/files` | specification | File categories by documented names, counts |
| 4 | `…/recordings/{rid}/events` | specification | Count |
| 5 | `…/projects/{pid}/aoi_labels/` | specification | Count |
| 6 | `…/enrichments/{eid}/aois:stats?rids={rid}` (with an enrichment ID) | specification | Number of AOIs |
| 7 | `…/enrichments/` (opt-in) | official example | Identifiers (at most 100), count |
| 8 | `…/enrichments/{eid}/export` (opt-in, with an enrichment ID) | official example | Column names, units, row counts of the recording, presence of a reference image |
| 9 | `…/recordings:raw-data-export?ids={rid}` | specification | Whether a ZIP archive starts (four bytes, then cancelled) |

Limits: 10 seconds per JSON request, 30 per archive, no new request after 45
seconds, 20 MiB per export, 12 MiB per inflated CSV file, no redirects, no
retries; a 429 answer stops the run (`partial`). Only `fixations.csv`,
`aoi_fixations.csv`, `aoi_metrics.csv` and `sections.csv` are opened, in memory;
nothing is stored or logged. The function returns no name, URL, row, media,
token or upstream body.

### 7.3 Further questions to Pupil Labs

1. Whether the enrichment list and export addresses are supported externally.
2. The origin of `fixation x [px]` / `fixation y [px]` and the handling of EXIF
   orientation.
3. The columns of `sections.csv` and the stability of section identifiers.
4. The accepted values of `exclude` in the raw-data export.

## 8. Research data acquisition (Phase 18D)

Checked on 23 December 2026, without a token. **No address below was called with
credentials.** The specification still has version 2.0 and 47 paths; its
SHA-256 is `9a370c39d4ef063878bf89742f120f55bc118ed0cd90b97778ca55c2a1af9bde`,
which differs from the copy read on 20 December.

### 8.1 Sources added in this phase

| Source | What it shows |
| ------ | ------------- |
| `https://api.cloud.pupil-labs.com/v2/swagger.json` | The primary source. |
| Script `cloud_csv_files.py`, posted by Pupil Labs staff on 23 September 2025 (`https://chat-archive.pupil-labs.com/logs/neon/2025/09/`) | The "Timeseries" CSV files through `recordings:raw-data-export` with `ids` and `exclude=["scene_video"]`. |
| Pupil Labs staff, 20 October 2025 (`https://chat-archive.pupil-labs.com/logs/neon/2025/10/`) | The video can be excluded; downloading one recording at a time is recommended for large projects. |
| Script `example_download_cloud.py`, Pupil Labs staff, August 2024 (`https://chat-archive.pupil-labs.com/static/attachments/12/1271/1271370016310300674/example_download_cloud.py`) | The archive holds one folder per recording. |
| Alpha Lab, *Scanpath on a reference image* and *Multi-measure AOI* (`https://docs.pupil-labs.com/alpha-lab/`), with the code they link | The enrichment list and export addresses. |
| `https://docs.pupil-labs.com/neon/data-collection/data-format/` | The files and columns of the Timeseries download. |
| `https://docs.pupil-labs.com/neon/pupil-cloud/enrichments/reference-image-mapper/` | The files of the mapper export; its coordinates are reference image pixels. |

### 8.2 Capability matrix

Support: **S** in the specification; **S+E** the address is in the specification
and one parameter value comes from official example code only; **E** official
example code only; **N** no documented read.
"Runtime check" means that a mocked test is all there is until the team runs the
acceptance checklist.

| Data | Support | Address and answer | Used by 18D | Limits and open points |
| ---- | ------- | ------------------ | ----------- | ---------------------- |
| Recording file manifest | S | `GET /workspaces/{ws}/recordings/{rid}/files` → `RecordingFile[]` | Yes: categories, counts and sizes | Native formats, not the CSV files. `download_url` and `upload_url` are never read or returned. |
| Recording metadata | S | `GET /workspaces/{ws}/recordings/{rid}` → `Recording` | Yes (since 10A) | `is_processed`, `is_uploaded`, `trashed_at` decide whether a pull is attempted. |
| Raw fixations | S+E | `GET /workspaces/{ws}/recordings:raw-data-export?ids={rid}&exclude=scene_video` → ZIP; 503 while uploading | Yes | Runtime check. **Scene-camera pixels, not the reference image.** The value `scene_video` is not in the specification; if it is ignored the archive includes the video and usually exceeds the 200 MiB cap. |
| Raw gaze | S+E | Same archive, `gaze.csv` | Yes, optional, not preselected | As above. |
| Blinks, saccades | S+E | Same archive, `blinks.csv`, `saccades.csv` | Yes | As above. |
| Recording events | S; S+E | `GET …/recordings/{rid}/events` → `RecordingEvent[]`; `events.csv` in the archive | Count only; the file is pulled | **Event names are free text** and may hold personal details. |
| Recording timestamps | S | `recorded_at`, `duration_ns` of `Recording` | Yes (since 10A) | – |
| Scene camera timestamps | S+E | Same archive, `world_timestamps.csv` | Yes | One row per video frame. |
| Camera calibration | S | `GET …/recordings/{rid}/scene_camera.{format}` → `SceneCameraIntrinsics`; `scene_camera.json` in the archive | No | The accepted values of `format` are not documented, and no feature uses the data. |
| Enrichment discovery | E | `GET …/projects/{pid}/enrichments/` | Yes, behind the experimental switch | Only `id` and `name` are read by the examples. |
| Enrichment type, status, recordings, reference image name | N | – | A type or status in the answer is shown as "reported, unverified"; recordings and image are shown after the export was read | Never shown as absent. |
| Enrichment export (ZIP) | E | `GET …/projects/{pid}/enrichments/{eid}/export` | Yes, behind the experimental switch | Holds **every** recording of the enrichment. A redirect is refused, not followed. |
| Mapped fixation coordinates | E | `fixations.csv` in the export | Yes | Reference image pixels; the origin is still unverified (Phase 18B). |
| Reference image | E | `reference_image.jpeg` or `.png` in the export | Yes | Pupil Cloud may re-encode the image, so an exact hash match is not expected; association is then manual. |
| Mapping sections | E | `sections.csv` in the export | Yes | Columns are not itemised in the documentation. **It may hold recording or wearer names** (Pupil Labs staff, October 2023). |
| AOI fixation assignments, AOI metrics | E | `aoi_fixations.csv`, `aoi_metrics.csv` in the export | Yes, when present | Only if AOIs were drawn in Pupil Cloud. The specification offers `POST` exports only, which are never called. |
| AOI statistics | S | `GET …/enrichments/{eid}/aois:stats` | Diagnostic only (18A) | The answer has no documented schema. |
| Scene video | S | `…/recordings/{rid}.zip`, `…/files/{filename}` (may answer 302) | **No** | Phases 18F and 19B read it from the documented export without `exclude` (sections 9 and 10), when switched on. |
| Creating or running an enrichment | N | – | No | Read-only by rule; Pupil Labs staff stated in October 2023 that it is not possible through the API. |

### 8.3 The functions

| Function | Request | Answer |
| -------- | ------- | ------ |
| `pupil-recording-assets` | `{ studyId, recordingIds }`, 1–5 | JSON: categories, counts, sizes, issue codes |
| `pupil-import-research-data` | `{ studyId, recordingId }` | The archive as a stream, or a JSON refusal code |
| `pupil-enrichment-import` | `{ studyId, action: 'list' }` or `{ studyId, action: 'export', enrichmentId }` | JSON list, the archive as a stream, or a JSON refusal code |

All three require an active administrator or researcher, the authorised study
classified `study`, the project `daniel test`, and `verify_jwt`. The import
functions also require the storage switch of the category to be on, and the
recording to be registered in the study and listed by the project.

**Why the archive is relayed and not opened on the server.** A Supabase Edge
Function has 256 MB of memory and 2 seconds of CPU time per request, with a wall
clock of 150 seconds on the Free plan
(`https://supabase.com/docs/guides/functions/limits`, read on 23 December 2026).
Inflating and hashing an archive can exceed the CPU limit. The function
therefore checks the scope, passes the bytes on as they arrive (at most 200 MiB,
60 seconds to start, 140 seconds in all) and keeps nothing. The browser reads
the archive in memory, and the selected files are stored through the 18C path
under the researcher's own permissions. The token never reaches the browser.
Fallback for an archive beyond these limits: a manual download from Pupil Cloud
and import from the device.

**Enrichment scope.** Pupil Cloud is asked for the enrichment inside the
authorised workspace and project. The server does not read the archive, so the
browser checks its recordings: a file with one recording that the study does not
hold is refused whole and nothing of it is stored.

**Experimental switch.** `PUPIL_ENRICHMENT_EXPERIMENTAL_ENABLED` is an Edge
Function secret; only the exact value `true` opens the enrichment addresses. It
is off by default and independent of `PUPIL_INTEGRATION_ENABLED`.

### 8.4 Questions to Pupil Labs (in addition to 7.3)

1. The supported values of `exclude`, and whether `scene_video` is stable.
2. Whether the enrichment list and export addresses may be used, and with which
   fields and rate limits.
3. Whether the export returns the uploaded reference image unchanged.

## 9. Scene video copy (Phase 18F)

`pupil-copy-scene-video` sends the scope request and one
`GET /workspaces/{ws}/recordings:raw-data-export?ids={rid}` (S), without `exclude`, for a
recording that the verified project lists. No redirect is followed, and no other file address is used.
Not tried on a live account. Unknown: the order and compression of the files in the archive, its
size, and whether a long recording is ready within the time limit. Design:
[`scene-video-storage.md`](scene-video-storage.md).

## 10. Watching without a copy (Phase 19B)

`pupil-view-recording` sends the same requests as section 9 and relays the archive to the browser
unchanged (at most 1 GB, 140 seconds). It returns no upstream header, address or error text.
On 28 December 2026 the project owner reported that the application found no scene video in an export. The
file name rule accepted whole numbers only, while a published export has decimal times
([`phase-10b2-remote-playback.md`](phase-10b2-remote-playback.md), "Scene video format"); the rule was
corrected. The correction has not been confirmed on a live recording.

## 11. Centralised enrichment collection (Phase 22A)

Checked on 2 January 2027, without a token. **No address was called with credentials.** The specification still has
version 2.0 and 47 paths; its SHA-256 is `1d49d30d9114c8503ced7f8281f612a40377270aba13043e6d657a719bd39f30`, which differs
from the copy of 23 December 2026. Its only enrichment paths are `…/enrichments/{eid}/aois:export` (POST) and
`…/enrichments/{eid}/aois:stats` (GET, POST). It documents no enrichment list, no export, no enrichment object and no
processing states.

| Capability | Support | Used by 22A |
| ---------- | ------- | ----------- |
| `GET …/projects/{pid}/enrichments/` | Official example code only; the examples read `id` and `name` | Yes, behind the experimental switch. Type, status and dates are passed on when present and otherwise shown as unavailable. |
| `GET …/projects/{pid}/enrichments/{eid}/export` | Official example code only | Yes, behind the same switch, and only for an enrichment the verified project lists |
| `aois:stats`, `aois:export` | Specification | No |
| Recordings or reference image of an enrichment without its export | Not found | Read from the export |
| Creating, running, changing or deleting an enrichment | Unsupported, and forbidden by the project rules | No |

The example notebooks were not read again in this phase; their description is the one in section 8. Edge Function limits
(256 MB, 2 seconds of CPU, 150 seconds of wall clock on the Free plan) were read again and are unchanged.
