const fs = require('node:fs/promises');
const { createReadStream } = require('node:fs');
const { createHash } = require('node:crypto');
const path = require('node:path');

async function fileDigest(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

async function checkIntegrity(appRoot, resources, version) {
  let manifest;
  try { manifest = JSON.parse(await fs.readFile(path.join(resources, 'integrity.json'), 'utf8')); }
  catch { return ['Build integrity manifest']; }
  if (manifest.version !== version || !Array.isArray(manifest.files) || manifest.files.length === 0) {
    return ['Build integrity manifest'];
  }
  const problems = [];
  for (const [area, relative, digest] of manifest.files) {
    if (!['app', 'resources'].includes(area) || typeof relative !== 'string' ||
        !/^[\w .@+/-]+$/.test(relative) || relative.split('/').some((part) => !part || part === '.' || part === '..')) {
      return ['Build integrity manifest'];
    }
    try {
      if (await fileDigest(path.join(area === 'app' ? appRoot : resources, relative)) !== digest) problems.push(relative);
    } catch { problems.push(relative); }
  }
  return problems;
}

module.exports = { checkIntegrity, fileDigest };
