// Mutation testing (stryker.config.mjs): the backup-folder part of npm run test:backup. One platform is enough
// here – only backupFileName() comes from src/data.
import { run } from './tap-wrap.mjs';

await run('scripts/check-backup-folder.ts', ['native']);
