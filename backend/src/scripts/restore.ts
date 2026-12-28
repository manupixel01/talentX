import 'dotenv/config';
import { restoreDatabaseBackup, verifyBackupIntegrity, closeDB } from '../db/database';

async function main() {
  const sourcePath = process.argv[2];
  if (!sourcePath) {
    console.error('Usage: ts-node src/scripts/restore.ts <path-to-backup.dump|backup.sql> [--verify-only|--confirm-restore] [--clean]');
    process.exitCode = 1;
    return;
  }

  const verifyOnly = process.argv.includes('--verify-only');
  const check = await verifyBackupIntegrity(sourcePath);
  console.log(`Backup integrity verified (${check.entryCount} entries): ${sourcePath}`);

  if (!verifyOnly) {
    if (!process.argv.includes('--confirm-restore')) throw new Error('Restore requires --confirm-restore');
    await restoreDatabaseBackup(sourcePath, { clean: process.argv.includes('--clean') });
    console.log(`PostgreSQL database restored from: ${sourcePath}`);
  }
}

main()
  .catch((err) => {
    console.error('Restore failed:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDB();
  });
