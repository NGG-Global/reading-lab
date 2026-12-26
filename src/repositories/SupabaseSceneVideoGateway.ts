import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import type { Recording, SceneVideo, SceneVideoFailure, SceneVideoSnapshot, SceneVideoStatus } from '../models';
import { AccessError, type DataApiErrorLike } from './AccessError';
import type { SceneVideoCopier } from './sceneVideoCopy';
import type { RecordingViewer } from './recordingView';
import { SceneVideoError, type CopyOptions, type RecordingView, type SceneVideoGateway, type ViewOptions } from './SceneVideoGateway';
import { classifyRegistryError } from './SupabaseResearchFileGateway';
import { fetchAllRows, SAVE_FUNCTION, type StudyAccessScope } from './SupabaseStudyRepository';
import { COLUMNS, parseRows, studyMemberRow, vocabulary } from './supabaseRows';

const VIDEO_COLUMNS =
  'id, recording_id, upload_status, byte_size, crc32, copied_by_member_id, reserved_at, stored_at, archived_at, version';
const BUCKET = 'study-recordings';
/** חצי שעה: די לצפייה בהקלטה. כתובת שפגה באמצע מתחדשת בנגן. */
export const PLAYBACK_URL_SECONDS = 1800;

const text = z.string().min(1);
const videoRow = z.object({
  id: text,
  recording_id: text,
  upload_status: vocabulary<SceneVideoStatus>({ reserved: true, stored: true, failed: true, missing: true }),
  byte_size: z.number().nullable(),
  crc32: text.nullable(),
  copied_by_member_id: text,
  reserved_at: text,
  stored_at: text.nullable(),
  archived_at: text.nullable(),
  version: z.number(),
});

function failureOf(error: DataApiErrorLike, status: number): SceneVideoFailure {
  const failure = classifyRegistryError(error, status);
  switch (failure) {
    case 'session_expired':
    case 'not_ready':
    case 'conflict':
    case 'network':
      return failure;
    case 'forbidden':
      return 'not_permitted';
    default:
      return 'failed';
  }
}

/** העותקים הפרטיים מעל Supabase, עם ההתחברות של המשתמש/ת ותחת Row Level Security. */
export class SupabaseSceneVideoGateway implements SceneVideoGateway {
  private readonly client: SupabaseClient;
  private readonly scope: StudyAccessScope;
  private readonly copier: SceneVideoCopier;
  private readonly viewer: RecordingViewer;

  constructor(client: SupabaseClient, scope: StudyAccessScope, copier: SceneVideoCopier, viewer: RecordingViewer) {
    this.client = client;
    this.scope = scope;
    this.copier = copier;
    this.viewer = viewer;
  }

  async load(): Promise<SceneVideoSnapshot> {
    const { studyId } = this.scope;
    const table = (name: string, columns: string) =>
      fetchAllRows(name, async (afterId, pageSize) => {
        const query = this.client.from(name).select(columns).eq('study_id', studyId);
        const result = await (afterId === null ? query : query.gt('id', afterId))
          .order('id', { ascending: true })
          .limit(pageSize);
        if (result.error) throw new SceneVideoError(failureOf(result.error, result.status));
        return result;
      });
    try {
      const study = await this.client.from('studies').select('video_storage_enabled').eq('id', studyId).maybeSingle();
      if (study.error) throw new SceneVideoError(failureOf(study.error, study.status));
      const enabled = z.object({ video_storage_enabled: z.boolean() }).safeParse(study.data);
      if (!enabled.success) throw new SceneVideoError('failed');
      const [memberRows, videoRows] = await Promise.all([
        table('study_members', COLUMNS.studyMembers),
        table('scene_videos', VIDEO_COLUMNS),
      ]);
      const codes = new Map(
        parseRows(studyMemberRow, memberRows, 'study_members').map((member) => [member.id, member.researcher_code]),
      );
      return {
        enabled: enabled.data.video_storage_enabled,
        videos: parseRows(videoRow, videoRows, 'scene_videos').map((row) => ({
          id: row.id,
          recordingId: row.recording_id,
          status: row.upload_status,
          byteSize: row.byte_size,
          crc32: row.crc32,
          copiedBy: codes.get(row.copied_by_member_id) ?? null,
          reservedAt: row.reserved_at,
          storedAt: row.stored_at,
          archivedAt: row.archived_at,
          version: row.version,
        })),
      };
    } catch (error) {
      if (error instanceof AccessError) {
        throw new SceneVideoError(error.code === 'session_expired' || error.code === 'network' ? error.code : 'failed');
      }
      throw error;
    }
  }

  async copy(recording: Recording, options: CopyOptions): Promise<void> {
    if (recording.pupilCloudId === null) throw new SceneVideoError('recording_not_in_study');
    await this.copier({ studyId: this.scope.studyId, recordingId: recording.pupilCloudId }, options);
  }

  async view(recording: Recording, options: ViewOptions): Promise<RecordingView> {
    if (recording.pupilCloudId === null) throw new SceneVideoError('recording_not_in_study');
    return this.viewer({ studyId: this.scope.studyId, recordingId: recording.pupilCloudId }, options);
  }

  async playbackUrl(video: SceneVideo): Promise<string> {
    const { data, error } = await this.client.storage
      .from(BUCKET)
      .createSignedUrl(`${this.scope.studyId}/${video.id}`, PLAYBACK_URL_SECONDS);
    // הסירוב נראה זהה לקובץ חסר: המדיניות של המאגר אינה מבחינה ביניהם.
    if (error !== null) throw new SceneVideoError('not_permitted');
    return data.signedUrl;
  }

  async archive(video: SceneVideo): Promise<void> {
    const { error, status } = await this.client.rpc(SAVE_FUNCTION, {
      p_study_id: this.scope.studyId,
      p_operations: [
        {
          entity: 'scene_video',
          kind: 'update',
          id: video.id,
          version: video.version,
          values: { upload_status: video.status, byte_size: video.byteSize, crc32: video.crc32, archived: true },
        },
      ],
    });
    if (error) throw new SceneVideoError(failureOf(error, status));
  }
}
