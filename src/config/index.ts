/** The app's display name. */
export const APP_NAME = 'Notit';

/** Public repository – used for "Open as GitHub issue". */
export const REPO_URL = 'https://github.com/maxaussprung/blau-notes';

/**
 * The official sync server, offered first in Settings → Sync account ("Official Notit server (1 GB free)"). Set at build
 * time with EXPO_PUBLIC_SYNC_SERVER; the default is a placeholder until the real server is up.
 */
export const OFFICIAL_SYNC_SERVER = process.env.EXPO_PUBLIC_SYNC_SERVER || 'https://sync.notit.app';
