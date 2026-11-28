import { openDatabase } from '../src/db.mjs';
import { autoUpdate, createJob, runJob } from '../src/update.mjs';
const db = openDatabase();
try {
  if (process.argv.includes('--scheduled')) await autoUpdate(db);
  else {
    const job = createJob(db, {});
    if (job.existing) console.log('已有更新任务运行中');
    else console.log(JSON.stringify(await runJob(db, job.id, {})));
  }
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  db.close();
}
