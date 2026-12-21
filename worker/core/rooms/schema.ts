export const roomMigrations = [
  {
    version: 1,
    statements: [
      `CREATE TABLE rooms (
        id TEXT PRIMARY KEY NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('ACTIVE','TERMINATING')),
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL CHECK (expires_at > created_at),
        host_participant_id TEXT REFERENCES participants(id)
      )`,
      `CREATE TABLE participants (
        id TEXT PRIMARY KEY NOT NULL,
        room_id TEXT NOT NULL REFERENCES rooms(id),
        display_name TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('CONNECTED','DISCONNECTED','LEFT')),
        joined_at INTEGER NOT NULL,
        disconnected_at INTEGER,
        left_at INTEGER
      )`,
      "CREATE INDEX participants_status_deadline ON participants(status, disconnected_at)",
      `CREATE TABLE chat_messages (
        id TEXT PRIMARY KEY NOT NULL,
        participant_id TEXT NOT NULL REFERENCES participants(id),
        client_message_id TEXT NOT NULL,
        body TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        UNIQUE (participant_id, client_message_id)
      )`,
      "CREATE INDEX chat_messages_chronological ON chat_messages(created_at, id)",
      `CREATE TABLE videos (
        id TEXT PRIMARY KEY NOT NULL,
        room_id TEXT NOT NULL UNIQUE REFERENCES rooms(id),
        filename TEXT NOT NULL,
        file_size_bytes INTEGER NOT NULL CHECK (file_size_bytes > 0),
        duration_seconds REAL NOT NULL CHECK (duration_seconds > 0),
        width INTEGER NOT NULL CHECK (width > 0),
        height INTEGER NOT NULL CHECK (height > 0),
        frame_rate REAL NOT NULL CHECK (frame_rate > 0),
        video_codec TEXT NOT NULL,
        audio_codec TEXT,
        has_subtitles INTEGER NOT NULL CHECK (has_subtitles IN (0,1)),
        availability TEXT NOT NULL CHECK (availability IN ('UNAVAILABLE','PARTIALLY_AVAILABLE','FULLY_AVAILABLE')),
        available_duration_seconds REAL NOT NULL DEFAULT 0 CHECK (available_duration_seconds >= 0),
        created_at INTEGER NOT NULL
      )`,
      `CREATE TABLE uploads (
        id TEXT PRIMARY KEY NOT NULL,
        video_id TEXT NOT NULL UNIQUE REFERENCES videos(id),
        participant_id TEXT NOT NULL REFERENCES participants(id),
        status TEXT NOT NULL CHECK (status IN ('PROCESSING','UPLOADING','INTERRUPTED','COMPLETED','DISCARDING')),
        total_segments INTEGER CHECK (total_segments >= 0),
        uploaded_segments INTEGER NOT NULL DEFAULT 0 CHECK (uploaded_segments >= 0),
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        completed_at INTEGER
      )`,
      `CREATE TABLE room_playback (
        room_id TEXT PRIMARY KEY NOT NULL REFERENCES rooms(id),
        status TEXT NOT NULL CHECK (status IN ('IDLE','PLAYING','PAUSED','ENDED')),
        position_seconds REAL NOT NULL DEFAULT 0 CHECK (position_seconds >= 0),
        updated_at INTEGER NOT NULL
      )`,
      `CREATE TABLE cleanup_tasks (
        id TEXT PRIMARY KEY NOT NULL,
        resource_type TEXT NOT NULL CHECK (resource_type IN ('R2_PREFIX','SFU_SESSION')),
        resource_identifier TEXT NOT NULL,
        attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
        next_retry_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      )`,
    ],
  },
  {
    version: 2,
    statements: [
      `CREATE TABLE voice_sessions (
        participant_id TEXT PRIMARY KEY NOT NULL REFERENCES participants(id),
        sfu_session_id TEXT,
        publication_id TEXT,
        audio_mid TEXT,
        awaiting_answer INTEGER NOT NULL DEFAULT 0 CHECK (awaiting_answer IN (0, 1)),
        status TEXT NOT NULL CHECK (status IN ('CONNECTING','CONNECTED','RECONNECTING','FAILED')),
        mic_status TEXT NOT NULL CHECK (mic_status IN ('UNAVAILABLE','MUTED','UNMUTED')),
        updated_at INTEGER NOT NULL
      )`,
      `CREATE TABLE voice_subscriptions (
        participant_id TEXT NOT NULL REFERENCES voice_sessions(participant_id) ON DELETE CASCADE,
        publication_id TEXT NOT NULL,
        mid TEXT NOT NULL,
        PRIMARY KEY (participant_id, publication_id)
      )`,
    ],
  },
  {
    version: 3,
    statements: ["ALTER TABLE voice_sessions ADD COLUMN pending_track_id TEXT"],
  },
  {
    version: 4,
    statements: [
      "ALTER TABLE uploads ADD COLUMN start_id TEXT",
      "ALTER TABLE uploads ADD COLUMN sweep_at INTEGER",
    ],
  },
  {
    version: 5,
    statements: [
      "DROP TABLE voice_subscriptions",
      "DELETE FROM voice_sessions WHERE sfu_session_id IS NOT NULL",
      "ALTER TABLE voice_sessions DROP COLUMN awaiting_answer",
      `CREATE TABLE voice_subscriptions (
        participant_id TEXT NOT NULL REFERENCES voice_sessions(participant_id),
        publisher_id TEXT NOT NULL REFERENCES participants(id),
        publication_id TEXT NOT NULL,
        subscription_id TEXT NOT NULL,
        sfu_session_id TEXT NOT NULL,
        mid TEXT,
        awaiting_answer INTEGER NOT NULL CHECK (awaiting_answer IN (0,1)),
        PRIMARY KEY (participant_id,publication_id),
        UNIQUE (participant_id,publisher_id)
      )`,
    ],
  },
  {
    version: 6,
    statements: [
      "DROP TABLE voice_subscriptions",
      "DROP TABLE voice_sessions",
      `CREATE TABLE voice_media_sessions (
id TEXT PRIMARY KEY NOT NULL,
participant_id TEXT NOT NULL REFERENCES participants(id),
type TEXT NOT NULL CHECK(type IN ('PUBLISHER','SUBSCRIBER')),
publisher_session_id TEXT REFERENCES voice_media_sessions(id),
sfu_session_id TEXT NOT NULL,
mid TEXT,
status TEXT NOT NULL CHECK(status IN ('SESSION_CREATED','ALLOCATING','AWAITING_ANSWER','ANSWERING','CONNECTING','CONNECTED')),
mic_status TEXT CHECK(mic_status IN ('UNAVAILABLE','MUTED','UNMUTED')),
updated_at INTEGER NOT NULL,
CHECK ((type='PUBLISHER' AND publisher_session_id IS NULL AND mic_status IS NOT NULL) OR
(type='SUBSCRIBER' AND publisher_session_id IS NOT NULL AND mic_status IS NULL)),
UNIQUE (participant_id,publisher_session_id)
)`,
      "CREATE UNIQUE INDEX voice_publisher ON voice_media_sessions(participant_id) WHERE type='PUBLISHER'",
      "CREATE INDEX voice_receivers ON voice_media_sessions(publisher_session_id)",
    ],
  },
  {
    version: 7,
    statements: [
      "ALTER TABLE rooms ADD COLUMN name TEXT NOT NULL DEFAULT 'Watch room'",
    ],
  },
  {
    version: 8,
    // Rebuild the pair together so no foreign key ever points to a dropped parent.
    statements: [
      "ALTER TABLE uploads RENAME TO old_uploads",
      "ALTER TABLE videos RENAME TO old_videos",
      `CREATE TABLE videos (
        id TEXT PRIMARY KEY NOT NULL,
        room_id TEXT NOT NULL REFERENCES rooms(id),
        status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK(status IN ('ACTIVE','DISCARDING')),
        discarded_at INTEGER,
        filename TEXT NOT NULL,
        file_size_bytes INTEGER NOT NULL CHECK (file_size_bytes > 0),
        duration_seconds REAL NOT NULL CHECK (duration_seconds > 0),
        width INTEGER NOT NULL CHECK (width > 0),
        height INTEGER NOT NULL CHECK (height > 0),
        frame_rate REAL NOT NULL CHECK (frame_rate > 0),
        video_codec TEXT NOT NULL,
        audio_codec TEXT,
        has_subtitles INTEGER NOT NULL CHECK (has_subtitles IN (0,1)),
        availability TEXT NOT NULL CHECK (availability IN ('UNAVAILABLE','PARTIALLY_AVAILABLE','FULLY_AVAILABLE')),
        available_duration_seconds REAL NOT NULL DEFAULT 0 CHECK (available_duration_seconds >= 0),
        created_at INTEGER NOT NULL
      )`,
      `CREATE TABLE uploads (
        id TEXT PRIMARY KEY NOT NULL,
        video_id TEXT NOT NULL UNIQUE REFERENCES videos(id),
        participant_id TEXT NOT NULL REFERENCES participants(id),
        status TEXT NOT NULL CHECK (status IN ('PROCESSING','UPLOADING','INTERRUPTED','COMPLETED','DISCARDING')),
        total_segments INTEGER CHECK (total_segments >= 0),
        uploaded_segments INTEGER NOT NULL DEFAULT 0 CHECK (uploaded_segments >= 0),
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        completed_at INTEGER,
        start_id TEXT,
        sweep_at INTEGER
      )`,
      "CREATE UNIQUE INDEX active_video ON videos(room_id) WHERE status='ACTIVE'",
      "CREATE TABLE retired_upload_starts (start_id TEXT PRIMARY KEY NOT NULL)",
      `INSERT INTO videos (
        id,room_id,filename,file_size_bytes,duration_seconds,width,height,frame_rate,
        video_codec,audio_codec,has_subtitles,availability,available_duration_seconds,
        created_at,status,discarded_at
      )
      SELECT v.id,v.room_id,v.filename,v.file_size_bytes,v.duration_seconds,v.width,
        v.height,v.frame_rate,v.video_codec,v.audio_codec,v.has_subtitles,v.availability,
        v.available_duration_seconds,v.created_at,
        CASE WHEN u.status='DISCARDING' THEN 'DISCARDING' ELSE 'ACTIVE' END,
        CASE WHEN u.status='DISCARDING' THEN u.updated_at END
      FROM old_videos v LEFT JOIN old_uploads u ON u.video_id=v.id`,
      `INSERT INTO uploads (
        id,video_id,participant_id,status,total_segments,uploaded_segments,
        created_at,updated_at,completed_at,start_id,sweep_at
      )
      SELECT id,video_id,participant_id,status,total_segments,uploaded_segments,
        created_at,updated_at,completed_at,start_id,sweep_at
      FROM old_uploads`,
      "INSERT INTO retired_upload_starts SELECT start_id FROM uploads WHERE status='DISCARDING' AND start_id IS NOT NULL",
      "DROP TABLE old_uploads",
      "DROP TABLE old_videos",
      "ALTER TABLE room_playback ADD COLUMN video_id TEXT REFERENCES videos(id)",
      "UPDATE room_playback SET video_id=(SELECT id FROM videos WHERE status='ACTIVE')",
      "ALTER TABLE cleanup_tasks ADD COLUMN video_id TEXT REFERENCES videos(id)",
      `UPDATE cleanup_tasks SET video_id=(
        SELECT v.id FROM videos v WHERE v.status='DISCARDING'
          AND cleanup_tasks.resource_identifier='rooms/'||v.room_id||'/videos/'||v.id||'/'
      ) WHERE resource_type='R2_PREFIX'`,
    ],
  },
] as const;

export const currentRoomSchemaVersion =
  roomMigrations[roomMigrations.length - 1].version;
