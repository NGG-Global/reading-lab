# Pupil Cloud API – capability matrix (Phase 9C)

This document records what the official Pupil Cloud API documents, as checked on
**18 December 2026**, and what the project uses. It is the basis for the
connection test (`docs/pupil-connection-test.md`) and for any later recording
discovery. Nothing here was tested against a live Pupil Cloud account: no
request was sent with a token, and no workspace, project or recording was read.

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
from the Pupil Cloud interface. Status: **Not documented.**

### 3.12 Reference Image Mapper

The specification has no endpoint to create, list or read a Reference Image
Mapper enrichment. Two read endpoints may be related, but the specification does
not name the enrichment:

- `GET /workspaces/{workspace_id}/markerless/{markerless_id}/point_cloud.{format}` (`limit`)
- `GET /workspaces/{workspace_id}/markerless/{markerless_id}/recordings/{recording_id}/camera_pose.{format}` (`start`, `end`, `limit`)

Status: **Not documented** (create/list) and **Unverified** (markerless reads).
Results are documented as downloads from the Pupil Cloud interface.

### 3.13 Auto Image Mapper

No endpoint in the specification. The documentation page describes the
enrichment in the Pupil Cloud interface only. Status: **Not documented.**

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
attention metrics, which the application must not show (CLAUDE.md), so none of
these endpoints is planned.

### 3.15 Fixation and gaze data downloads

There is no JSON endpoint for gaze samples or fixations. Data is available only
as files:

- `GET /workspaces/{ws}/recordings/{rid}/files`, `GET …/files/{filename}` (may answer 302 to a download location)
- `GET /workspaces/{ws}/recordings/{rid}.zip`, `GET|POST /workspaces/{ws}/recordings.zip` (`ids`)
- `GET|POST /workspaces/{ws}/recordings:raw-data-export` (`ids`, `exclude`)
- `GET /workspaces/{ws}/recordings/{rid}/scene_camera.{format}`

Status: Verified (spec). Not used; downloading recordings, video, gaze or
fixations is forbidden in this phase. The connection test refuses redirects
(`redirect: 'manual'`) and caps every response at 1 MiB.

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

## 5. Design for later recording discovery (not implemented)

Recording discovery and synchronisation stay disabled in 9C. When they are
designed, the documented endpoints allow a project-scoped path that never reads
unrelated recordings:

1. Read the project through `/workspaces/{ws}/projects/{pid}` (as the
   connection test does) and keep its `recording_ids`.
2. Optionally read `/workspaces/{ws}/projects/{pid}/recordings/`; every item
   must carry `project_id = {pid}` and a `recording_id` that is in the project's
   `recording_ids`, otherwise the whole listing is rejected
   (`selectProjectRecordingIds`).
3. Read each recording individually through
   `/workspaces/{ws}/recordings/{rid}` **only for identifiers from step 1**, and
   reject it unless `id` and `workspace_id` match (`checkRecordingDetail`).
4. Return an allowlisted subset of fields (identifier, `recorded_at`,
   `duration_ns`, and the participant code and condition once their source is
   agreed), never names, files, URLs or thumbnails.

These checks exist as tested helpers in
`supabase/functions/_shared/recordingScope.ts`. They are deliberately **not**
part of the deployed function.

## 6. Questions to confirm with Pupil Labs before live use

1. Whether `GET /workspaces/{ws}/projects/{pid}` answers 404 (or 403) for a
   project of another workspace. The specification lists only 200/401/403.
2. Rate limits, quotas and whether `429` with `Retry-After` is returned.
3. Whether the listings are complete without pagination, and any size limit.
4. Token scope (all workspaces of the user or one), lifetime and revocation; and
   whether a read-only token can be issued.
5. The purpose of the `workspace-id` security scheme.
6. Whether the AOI geometry endpoint used by `aois_module` is supported.
7. Where the lab records the participant code and the condition for a
   recording (wearer, recording name, template, events).
