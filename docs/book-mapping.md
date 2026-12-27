# Experimental mapping of gaze to the book images (Phase 20A)

Requested by the project owner on 27 December 2026, revising the earlier rule against a second mapping
engine. **It is a prototype for display and comparison only.** The measurement still comes from the Pupil
Cloud mapping. Manual acceptance (Hebrew): [`acceptance-phase20a.md`](./acceptance-phase20a.md).

## What it does

The "מיפוי ניסיוני" tab of the explorer (`#/eye-tracking`) needs a scene video of 1600×1200, opened from
Pupil Cloud (Phase 19B) or chosen on the device, and all the images of one edition. No enrichment is needed.

1. The current frame is read from the video in the browser and compared with every image of the edition.
2. An image is recognised only when at least 15 separate places in the frame agree on one position of it.
   Otherwise nothing is recognised. That is not evidence that the child looked away.
3. The raw gaze sample and the fixation of that moment are placed on the image, with the matches near
   the point correcting for a curved page. A point outside the image, or without enough matches near
   it, gets no position. Nothing is filled in or carried over from another frame.
4. "בדיקת מדגם" repeats this for up to 40 fixations along the recording. When a Pupil Cloud mapping of the same
   recording is open, with verified coordinates, the distance between the two is shown as a share of the
   image width. Pupil Cloud is the reference of the comparison, not a proven truth.

Everything runs in the browser, in a worker of the site's own origin. Nothing is sent, saved or
exported, no spread is marked, and no approval, category or total changes. No migration, Edge
Function, backup version or Content-Security-Policy change was needed.

## Code

| Part | File |
| ---- | ---- |
| Image features | `src/services/imageFeatures.ts` |
| Lens model (`scene_camera.json`) | `src/services/cameraModel.ts` |
| Plane-to-plane fit | `src/services/homography.ts` |
| Recognition and positions | `src/services/bookMapping.ts` (`BOOK_MAPPING_ALGORITHM`) |
| Frames, worker, session | `frameSource.ts`, `workers/bookMapping.worker.ts`, `bookMapperClient.ts`, `bookMappingSession.ts` |
| Sample and comparison | `src/services/mappingCheck.ts` |
| Interface | `components/eyeTracking/BookMappingTab.tsx`, `BookMappingPanel.tsx`, `MappingCheck.tsx` |

`scene_camera.json` is documented by Pupil Labs with `camera_matrix` and eight `dist_coefs`
(<https://docs.pupil-labs.com/neon/data-collection/data-format/>, read on 27 December 2026). Any other
structure is refused and the lens is then not corrected, which the tab states.

## Results on synthetic scenes only

Frames were rendered from generated spreads, so the true position is known. **They say nothing about
the accuracy on a real recording.**

| Condition | Error, as a share of the spread width |
| --------- | ------------------------------------- |
| Flat page, several poses, blur and noise, with lens correction | median 0.05–0.11%, 95% below 0.3% |
| Without lens correction | 95% below about 1.1% |
| Slightly curved page | median 0.34%, 95% below 1.05% |
| Strongly curved page | median 0.86%, 95% below 6%, up to 7%; about half the points get no position |
| Whole path in Chromium with a compressed video, 7 frames | about 0.2% at most |

The right spread was found in every tested scene, and another book was not recognised in any. A frame
took about 0.7 seconds on the development machine, so during playback the image follows with a delay; the
time of the frame shown is always stated.

## Assumptions and limits

- The first frame of the video is taken as time zero, as in Phase 18F. **Not verified.**
- Gaze pixels are taken as positions in the recorded, uncorrected frame. The documentation does not
  say so explicitly.
- Hands, glare, motion blur, small pages, pages with little detail and strongly curved pages reduce or
  prevent recognition. Repeated artwork may be marked as ambiguous.
- The error of the eye tracker itself is not included in any figure here.
- The thresholds are provisional.

## Before it could be used for measurement

This needs an explicit decision of the project owner, after: a comparison with Pupil Cloud mappings on
several recordings of every book; an acceptable difference set in advance by the research team; a check
of time zero; and a separate design of how such a source would be approved and recorded.
