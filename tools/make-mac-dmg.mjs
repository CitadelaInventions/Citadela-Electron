import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const root = path.resolve(import.meta.dirname, '..');
const packageFile = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
const appName = packageFile.build.productName;
const staged = path.join(root, 'release', 'mac-arm64');
const app = path.join(staged, `${appName}.app`);
const image = path.join(root, 'release', `${appName}-${packageFile.version}-arm64.dmg`);

if (!(await fs.stat(app)).isDirectory()) throw new Error('The arm64 app bundle is missing.');
try { await fs.symlink('/Applications', path.join(staged, 'Applications')); }
catch (error) { if (error.code !== 'EEXIST') throw error; }
await fs.rm(image, { force: true });
await run('hdiutil', ['create', '-volname', appName, '-srcfolder', staged,
  '-format', 'UDZO', '-o', image], { timeout: 600_000 });
await run('hdiutil', ['verify', image], { timeout: 600_000 });
console.log(`Verified ${path.relative(root, image)}`);
