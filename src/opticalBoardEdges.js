// Fit a rectangle to the convex boundary using each hull edge as a candidate axis.
export function boardRectangle(points) {
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  const turn = (a, b, p) => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
  const chain = (values) => {
    const side = [];
    for (const point of values) {
      while (side.length > 1 && turn(side.at(-2), side.at(-1), point) <= 0) side.pop();
      side.push(point);
    }
    return side.slice(0, -1);
  };
  const hull = [...chain(sorted), ...chain(sorted.reverse())];
  if (hull.length < 3) throw new Error('The board outline needs four visible edges.');
  let best;
  for (const [index, a] of hull.entries()) {
    const b = hull[(index + 1) % hull.length];
    const angle = Math.atan2(b.y - a.y, b.x - a.x);
    const c = Math.cos(angle), s = Math.sin(angle);
    const u = hull.map(({ x, y }) => c * x + s * y);
    const v = hull.map(({ x, y }) => -s * x + c * y);
    const left = Math.min(...u), right = Math.max(...u), bottom = Math.min(...v), top = Math.max(...v);
    const width = right - left, height = top - bottom, area = width * height;
    if (best && area >= best.area) continue;
    const point = (x, y) => ({ x: c * x - s * y, y: s * x + c * y });
    best = { width, height, area, angle, center: point((left + right) / 2, (bottom + top) / 2),
      corners: [point(left, bottom), point(right, bottom), point(right, top), point(left, top)] };
  }
  return best;
}

export function detectBoardEdges({ data, width, height }, { mosaic = false } = {}) {
  const stride = Math.max(1, Math.ceil(Math.max(width, height) / (mosaic ? 900 : 480)));
  const minimumFraction = mosaic ? .001 : .035;
  const w = Math.floor(width / stride), h = Math.floor(height / stride);
  if (w < 20 || h < 20) throw new Error('Wait for a live camera frame.');
  const light = new Uint8Array(w * h), histogram = new Uint32Array(256);
  let total = 0;
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const i = (y * stride * width + x * stride) * 4;
    const n = Math.round(data[i] * .2126 + data[i + 1] * .7152 + data[i + 2] * .0722);
    light[y * w + x] = n;
    histogram[n] += 1;
    total += n;
  }
  let low = 0, sum = 0, score = 0, threshold = 0, contrast = 0;
  for (let n = 0; n < 255; n += 1) {
    low += histogram[n];
    sum += n * histogram[n];
    const high = light.length - low;
    if (!low || !high) continue;
    const difference = (total - sum) / high - sum / low;
    const quality = low * high * difference ** 2;
    if (quality > score) { score = quality; threshold = n; contrast = difference; }
  }
  if (contrast < 24) throw new Error('Board edges have low contrast. Add a plain contrasting backing or adjust the lighting.');
  let best;
  for (const bright of [true, false]) {
    const visited = new Uint8Array(light.length);
    for (let i = 0; i < light.length; i += 1) {
      if (visited[i] || (light[i] > threshold) !== bright) continue;
      const queue = [i], points = [];
      let touchesBoundary = false;
      visited[i] = 1;
      for (let cursor = 0; cursor < queue.length; cursor += 1) {
        const index = queue[cursor], x = index % w, y = Math.floor(index / w);
        if (x <= 1 || x >= w - 2 || y <= 1 || y >= h - 2) touchesBoundary = true;
        const neighbors = [x > 0 ? index - 1 : -1, x < w - 1 ? index + 1 : -1, index - w, index + w];
        let edge = false;
        for (const next of neighbors) {
          if (next < 0 || next >= light.length || (light[next] > threshold) !== bright) { edge = true; continue; }
          if (!visited[next]) { visited[next] = 1; queue.push(next); }
        }
        if (edge) points.push({ x: (x + .5) * stride, y: (y + .5) * stride });
      }
      if (touchesBoundary || queue.length < light.length * minimumFraction || points.length < 12) continue;
      const fit = boardRectangle(points);
      if (Math.min(fit.width, fit.height) < 14 || queue.length * stride ** 2 / fit.area < .78) continue;
      if (!best || fit.area > best.area) best = fit;
    }
  }
  if (!best) throw new Error('Board edges were not resolved. Fit the entire rectangular board inside the image.');
  return best;
}

export function matchBoardEdges(stock, observed, orientation, adjustment) {
  // The chosen physical corner fixes the ambiguity of an unmarked rectangle.
  const anchor = observed.corners[orientation];
  const next = observed.corners[(orientation + 1) % 4];
  const previous = observed.corners[(orientation + 3) % 4];
  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const width = distance(anchor, next), height = distance(anchor, previous);
  const error = Math.max(Math.abs(stock.width - width), Math.abs(stock.height - height));
  if (error > Math.max(.45, Math.max(stock.width, stock.height) * .012)) {
    throw new Error('Detected size differs from the programmed board. Verify the board dimensions, camera calibration and orientation.');
  }
  const angle = Math.atan2(next.y - anchor.y, next.x - anchor.x) - stock.angle + adjustment.angle;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  return { cos, sin, angle: Math.atan2(sin, cos), error,
    x: observed.center.x + adjustment.x - cos * stock.center.x + sin * stock.center.y,
    y: observed.center.y + adjustment.y - sin * stock.center.x - cos * stock.center.y };
}
