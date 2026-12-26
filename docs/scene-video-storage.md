# Watching scene videos in the application

Two independent routes. **Watching without a copy (Phase 19B)** needs no storage and fits the Free
plan. **Private copies (Phase 18F)** keep a video in Supabase Storage and stay unused.

## Watching without a copy (Phase 19B)

```
Pupil Cloud ──GET──► pupil-view-recording ──the same bytes──► browser memory
                     scope checks, nothing kept               video, gaze.csv, fixations.csv,
                                                              world_timestamps.csv, info.json
```

- One recording per explicit, confirmed action of a researcher or administrator. The server checks
  the user, the study, the project, that the recording is registered and not archived, and that the
  child has not withdrawn, then relays one documented export (`recordings:raw-data-export?ids=…`).
  `GET` only, no redirect, at most 1 GB and 140 seconds.
- Off until the Edge Function secret `PUPIL_VIDEO_VIEW_ENABLED` is exactly `true`. It does not depend
  on `studies.video_storage_enabled`, `PUPIL_VIDEO_COPY_ENABLED` or migration 0018.
- The browser reads the ZIP while it arrives (`repositories/recordingView.ts`). Nothing is shown before
  the whole archive was read and is intact: one `info.json` with the identifier of the recording, one
  scene video in the same folder, matching CRC-32 values. Eye video and every other file are skipped.
- The view stays in memory for the visit (`RecordingViewsProvider`, about 1.5 GB in all, the oldest
  dropped first), so the drawer, the classification queue and the explorer share it without another
  transfer. It is gone on closing, sign-out, study switch and reload. Nothing is written to storage,
  the database or the browser's storage. No Content-Security-Policy change was needed (`blob:`).
- The gaze and fixations over the video come from the same export and need **no enrichment**. The rules
  of the gaze layer below apply.
- Every viewing sends the whole export again and counts towards the egress quota of the Supabase
  project: 5 GB a month on Free (Supabase documentation, 26 December 2026). The wall clock on Free is
  150 seconds. **The size of a real recording and the time Pupil Cloud needs to prepare it were not
  measured**; a long recording may not fit.

### Next to the book

The tab "וידאו וספר" (`#/eye-tracking`) shows the video beside the reference image, with the fixation of
the moment, the few before it and, on request, the gaze sample (`services/spreadReplay.ts`).

- Positions on the book image are only those Pupil Cloud mapped to the reference image, in an opened
  export with verified coordinates. Scene-camera positions are never converted to the book image.
- The two clocks are joined through `world_timestamps.csv`, assuming the first frame is time zero
  (**unverified**). Without that file, without a video whose association is verified or confirmed, or when
  the lengths differ by more than 500 ms, the book runs on a clock of its own.
- The image shown is the one the last fixation was mapped to; a moment mapped in two exports is marked and
  the reader may choose. This marks no spread and saves nothing. A moment without a mapped fixation is
  stated as such, never as looking away. Gaze samples farther than 25 ms are not shown.

# Private copies of scene videos (Phase 18F)

The team wants to watch a recording, with its gaze and fixations, in the application and
without downloading the video to a computer. Pupil Cloud documents no secure way to play a
video remotely (`phase-10b2-remote-playback.md`, section 8), so the server makes one private
copy. **Pupil Cloud stays the source and is only read.**

Status: built on synthetic data, mocked answers, a local PostgreSQL and a synthetic video in
Chromium. Nothing was tried on a live account or project, and everything is off by default.
Deployment (Hebrew): [`phase-18f-deployment.md`](phase-18f-deployment.md). Acceptance:
[`acceptance-phase18f.md`](acceptance-phase18f.md).

```
Pupil Cloud ──GET──► pupil-copy-scene-video ──stream──► study-recordings (private)
                     scope checks, ZIP reader            │
browser  ──two identifiers──►  ◄──counts and codes──     │ temporary address, user's own rights
browser  ◄───────────────────── video ───────────────────┘
```

## What is off, and who turns it on

| Switch | Where | Effect while off |
| ------ | ----- | ---------------- |
| `studies.video_storage_enabled` | SQL Editor only; refused through the API | No copy **and no viewing**, also of videos already copied |
| `PUPIL_VIDEO_COPY_ENABLED` (exactly `true`) | Edge Function secret | The function refuses every request |

No code turns either on.

## Copying

- One recording per request, by an explicit, confirmed action of a researcher or
  administrator. The recording must be listed by the verified project **and** registered in
  the study, the study must be classified `study`, and the child must not have withdrawn.
- The function requests one documented archive (`recordings:raw-data-export?ids=…`), reads it
  as a stream and uploads only the scene video. Eye video, audio and everything else in the
  archive are skipped and never stored. `info.json` must carry the same recording identifier;
  several scene videos, a mismatch, a damaged archive or a wrong CRC-32 store nothing usable.
- The upload uses the caller's own JWT, so Row Level Security decides. No service-role key.
- The answer is a stream of byte counts and one final result. Only an explicit result is a
  success; a cut answer is "unknown", and the registry decides.
- Limits: 380 seconds, 2.5 GB archive, 2 GB video. The plan of the Supabase project limits it
  further: 50 MB per file and 150 seconds on Free (Supabase documentation, 25 December 2026).
  The limit of 2 seconds of CPU time per request was estimated in Node only (about 2.5 ms per
  MB), **not measured on Supabase**; a long recording may exceed it.

## Watching

- Administrators and researchers only. Viewers see neither the videos nor the registry, and
  no request is sent for them.
- The browser asks for a temporary address of one object (30 minutes) with the user's own
  rights. It is held by the player only: never shown, logged, stored or put in the page
  address. When it expires during viewing the player asks for a new one and continues from the same
  moment.
- **A temporary address can not be revoked one by one** (Supabase documentation). Someone who
  copied it can watch that one video until it expires, also after signing out or losing
  access. This is a deliberate exception to the "no signed URL" rule of Phase 18C, approved by the
  project owner on 25 December 2026, because a
  `<video>` element can not send an authorization header.
- `media-src` allows `<project>/storage/v1/object/sign/study-recordings/` in a configured
  build, and nothing else was relaxed.
- Supabase does not document HTTP ranges for private objects. Without them, moving to a later
  moment may be slow or impossible in a long video. To be checked live.

## Gaze and fixations over the video

A button shows the gaze point (cross) and the current fixation (circle). It reads the stored
`gaze.csv`, `fixations.csv` and `world_timestamps.csv` of the recording (Phases 18C and 18D) after
their hash check (`services/sceneGaze.ts`).

- Positions are pixels of the scene camera, the frame of the video itself. Nothing is
  drawn on a book image, converted, or added to a measurement, and nothing is saved.
- Player time zero is taken to be the first timestamp in `world_timestamps.csv`. **This is an assumption that was not
  verified on a genuine recording.**
- The layer is refused when a file names another recording, the rows are not in order, the
  frame is not 1600×1200, or the video and the frame times differ by more than 500 ms.
- No sample within 25 ms, a missing position or glasses taken off: nothing is drawn. Gaps are
  never filled.

## Archiving, withdrawal and deletion

- An administrator can block a copy (archive). It can not be watched any more, and the
  recording can be copied again. **The file itself remains.**
- The application deletes nothing. Withdrawal of a child blocks new copies but does not remove an
  existing one: the team must decide on it and act by hand.
- Manual deletion is done in the Supabase Dashboard (**Storage**), never with SQL on
  `storage.objects`, after an authorised decision and after the row was archived.
- A copy whose confirmation failed can leave a file with no usable row. Such rows have
  `upload_status` other than `stored`; the object path is `<study id>/<row id>`.
- A reservation older than 15 minutes belongs to an interrupted copy and is released by the
  next attempt.

## To decide before real use

1. Whether the ethics approval and parental consent cover a second copy of the video. On
   25 December 2026 the project owner reported that the lab gave its approval; the repository holds
   no copy of it.
2. Who may watch, how long a copy is kept, and what happens when a family withdraws (not reported
   yet).
3. Which Supabase plan, after measuring the size and length of one recording. No subscription
   is upgraded by the application.
