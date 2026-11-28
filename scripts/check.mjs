import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ROOT } from '../src/db.mjs';
for (const dir of ['src', 'public', 'scripts', 'test']) {
  for (const file of fs.readdirSync(path.join(ROOT, dir))) {
    if (/\.(mjs|js|cjs)$/.test(file))
      execFileSync(process.execPath, ['--check', path.join(ROOT, dir, file)], { stdio: 'inherit' });
  }
}
console.log('All JavaScript syntax checks passed.');
