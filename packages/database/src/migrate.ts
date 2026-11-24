import {openSqliteStorage, resolveDatabasePath} from './index.ts';

const filename = resolveDatabasePath(process.env.REPOATLAS_DATABASE_PATH);

try {
  const storage = openSqliteStorage(filename);
  storage.close();
  console.info(
    JSON.stringify({level: 'info', event: 'sqlite.migrated', filename}),
  );
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(
    JSON.stringify({level: 'error', event: 'sqlite.migration_failed', message}),
  );
  process.exitCode = 1;
}
