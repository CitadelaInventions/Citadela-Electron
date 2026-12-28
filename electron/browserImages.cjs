const imageTypes = new Map([
  ['image/png', 'png'], ['image/jpeg', 'jpg'], ['image/webp', 'webp'], ['image/gif', 'gif'],
  ['image/svg+xml', 'svg'], ['image/bmp', 'bmp'], ['image/avif', 'avif'],
  ['image/x-icon', 'ico'], ['image/vnd.microsoft.icon', 'ico'], ['image/apng', 'png'],
]);
const imageLimit = 20_000_000;

function isWebsite(address) {
  try { return ['http:', 'https:'].includes(new URL(address).protocol); }
  catch { return false; }
}

async function readImage(response, limit) {
  const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  if (!response.ok || !response.body || !imageTypes.has(type)) {
    await response.body?.cancel();
    throw new Error('The website did not provide a supported image.');
  }
  const chunks = [];
  let total = 0;
  for await (const chunk of response.body) {
    total += chunk.byteLength;
    if (total > limit) throw new Error(limit === imageLimit ? 'Choose an image up to 20 MB.' : 'The site icon is too large.');
    chunks.push(chunk);
  }
  if (!total) throw new Error('The image is empty.');
  return { type, bytes: Buffer.concat(chunks, total) };
}

async function fetchImage(browser, address, limit, referrer) {
  if (address.startsWith('data:image/')) {
    if (address.length > 4 * limit + 100) throw new Error('The image is too large.');
    return readImage(await fetch(address), limit);
  }
  if (!isWebsite(address)) throw new Error('This image address is unavailable.');
  const signal = AbortSignal.timeout(10000);
  for (let redirects = 0; redirects < 5; redirects++) {
    const url = new URL(address);
    if (url.username || url.password) throw new Error('This image address is unavailable.');
    const options = { signal, credentials: 'include', redirect: 'manual' };
    if (referrer && new URL(referrer).origin === url.origin) options.headers = { Referer: referrer };
    const response = await browser.fetch(url.href, options);
    if (![301, 302, 303, 307, 308].includes(response.status)) return readImage(response, limit);
    const location = response.headers.get('location');
    await response.body?.cancel();
    if (!location) break;
    address = new URL(location, url).href;
    if (!isWebsite(address)) break;
  }
  throw new Error('The image redirected to an unavailable address.');
}

async function takeBrowserImage(contents, { srcURL, pageURL }) {
  let address = srcURL;
  if (address.startsWith('blob:') && address.length < 4096) {
    const result = await contents.executeJavaScriptInIsolatedWorld(1002, [{ code: `(async () => {
      const response = await fetch(${JSON.stringify(address)});
      const blob = await response.blob();
      if (blob.size > ${imageLimit}) return '';
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(blob);
      });
    })()` }]);
    if (typeof result !== 'string' || !result) throw new Error('This image is unavailable or is over 20 MB.');
    address = result;
  }
  const { type, bytes } = await fetchImage(contents.session, address, imageLimit, isWebsite(pageURL) ? pageURL : undefined);
  let base = 'Web image';
  if (isWebsite(srcURL)) {
    const name = new URL(srcURL).pathname.split('/').at(-1);
    if (name) {
      try { base = decodeURIComponent(name).replace(/\.[^.]{1,6}$/, '').replace(/[^\p{L}\p{N} ._()@+-]/gu, '_').slice(0, 60) || base; }
      catch { /* use the default image name */ }
    }
  }
  return { bytes: new Uint8Array(bytes), type, name: `${base}.${imageTypes.get(type)}` };
}

function browserIcons() {
  const cache = new Map();
  return (browser, address) => {
    if (typeof address !== 'string' || address.length > 100_000) return Promise.resolve('');
    if (cache.has(address)) return cache.get(address);
    if (cache.size >= 64) cache.delete(cache.keys().next().value);
    const request = fetchImage(browser, address, 64_000)
      .then(({ type, bytes }) => `data:${type};base64,${bytes.toString('base64')}`)
      .catch(() => { cache.delete(address); return ''; });
    cache.set(address, request);
    return request;
  };
}

module.exports = { browserIcons, isWebsite, takeBrowserImage };
