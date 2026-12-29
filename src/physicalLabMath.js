export const airDefaults = { ambient: 22, pressure: 101.325 };
export const thermalMaterials = {
  aluminium: { label: 'Aluminium', conductivity: 205, density: 2700, specificHeat: 900, emissivity: .22 },
  copper: { label: 'Copper', conductivity: 385, density: 8960, specificHeat: 385, emissivity: .13 },
  steel: { label: 'Mild steel', conductivity: 50, density: 7850, specificHeat: 470, emissivity: .7 },
  stainless: { label: 'Stainless steel', conductivity: 15, density: 8000, specificHeat: 500, emissivity: .38 },
  ceramic: { label: 'Alumina ceramic', conductivity: 26, density: 3900, specificHeat: 880, emissivity: .82 },
  abs: { label: 'ABS plastic', conductivity: .18, density: 1050, specificHeat: 1300, emissivity: .92 },
  pla: { label: 'PLA plastic', conductivity: .13, density: 1240, specificHeat: 1800, emissivity: .90 },
  fr4: { label: 'FR-4', conductivity: .31, density: 1850, specificHeat: 1050, emissivity: .88 },
};
export const liquids = { water: { label: 'Water', density: 998, viscosity: .001 },
  oil: { label: 'Light oil', density: 850, viscosity: .026 }, glycerin: { label: 'Glycerin', density: 1260, viscosity: .95 } };
const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
const lerp = (a, b, t) => a + (b - a) * t;

export function heightAt(values, nx, nz, x, z) {
  x = clamp(x, 0, nx - 1); z = clamp(z, 0, nz - 1);
  const i = Math.floor(x), j = Math.floor(z), ix = Math.min(nx - 1, i + 1), jz = Math.min(nz - 1, j + 1);
  return lerp(lerp(values[i + j * nx], values[ix + j * nx], x - i),
    lerp(values[i + jz * nx], values[ix + jz * nx], x - i), z - j);
}

export function createWaveTank({ nx, nz, wall }) {
  const total = nx * nz;
  let prev = new Float32Array(total), height = new Float32Array(total), next = new Float32Array(total);
  const wet = total - wall.reduce((count, cell) => count + Number(Boolean(cell)), 0);
  let seconds = 0;
  function push(x, z, amount = .076, radius = 5) {
    const footprint = radius * 2.65, splash = [];
    let basin = 0, rim = 0;
    for (let j = Math.max(0, Math.floor(z - footprint)); j <= Math.min(nz - 1, Math.ceil(z + footprint)); j++) {
      for (let i = Math.max(0, Math.floor(x - footprint)); i <= Math.min(nx - 1, Math.ceil(x + footprint)); i++) {
        const index = i + nx * j, r = Math.hypot(i - x, j - z) / radius;
        if (wall[index] || r >= 2.65) continue;
        const trough = Math.max(0, 1 - r * r) ** 3;
        const crest = Math.max(0, 1 - ((r - 1.42) / 1.23) ** 2) ** 3;
        basin += trough; rim += crest;
        splash.push({ index, trough, crest });
      }
    }
    if (!basin || !rim) return;
    for (const { index, trough, crest } of splash) {
      const shift = amount * (crest * basin / rim - trough);
      height[index] += shift;
      prev[index] += shift;
    }
  }
  function step({ metrePerUnit = .06, depth = 1, damping = .017, dx = .025, dz = .03, impulse } = {}) {
    if (impulse) push(impulse[0], impulse[1], impulse[2]);
    const cellX = dx * metrePerUnit, cellZ = dz * metrePerUnit;
    const c = Math.sqrt(9.81 * Math.max(.002, depth * metrePerUnit));
    const dt = .46 * Math.min(cellX, cellZ) / c;
    const px = (c * dt / cellX) ** 2, pz = (c * dt / cellZ) ** 2;
    for (let pass = 0; pass < 6; pass++) {
      let displacement = 0;
      for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
        const k = i + nx * j;
        if (wall[k]) { next[k] = 0; continue; }
        const center = height[k];
        const left = i && !wall[k - 1] ? height[k - 1] : center;
        const right = i + 1 < nx && !wall[k + 1] ? height[k + 1] : center;
        const near = j && !wall[k - nx] ? height[k - nx] : center;
        const far = j + 1 < nz && !wall[k + nx] ? height[k + nx] : center;
        next[k] = center + (center - prev[k]) * (1 - damping) +
          px * (left + right - 2 * center) + pz * (near + far - 2 * center);
        displacement += next[k];
      }
      const drift = wet ? displacement / wet : 0;
      if (drift) for (let k = 0; k < total; k++) if (!wall[k]) next[k] -= drift;
      [prev, height, next] = [height, next, prev]; seconds += dt;
    }
    return { data: height, seconds };
  }
  return { push, step };
}

export function fieldAt(field, nx, ny, nz, x, y, z) {
  x = clamp(x, 0, nx - 1); y = clamp(y, 0, ny - 1); z = clamp(z, 0, nz - 1);
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z), ix = Math.min(i + 1, nx - 1);
  const jy = Math.min(j + 1, ny - 1), kz = Math.min(k + 1, nz - 1), slab = nx * ny;
  const base = k * slab, next = kz * slab;
  return lerp(lerp(lerp(field[base + j * nx + i], field[base + j * nx + ix], x - i),
    lerp(field[base + jy * nx + i], field[base + jy * nx + ix], x - i), y - j),
  lerp(lerp(field[next + j * nx + i], field[next + j * nx + ix], x - i),
    lerp(field[next + jy * nx + i], field[next + jy * nx + ix], x - i), y - j), z - k);
}

export function createLiquidFlow({ nx, ny, nz, solid }) {
  const stride = nx * ny, size = stride * nz;
  const u = new Float32Array(size), v = new Float32Array(size), w = new Float32Array(size);
  const adv = [new Float32Array(size), new Float32Array(size), new Float32Array(size)];
  const div = new Float32Array(size);
  let pressure = new Float32Array(size), next = new Float32Array(size), seconds = 0;
  const neighbours = [-1, 1, -nx, nx, -stride, stride];
  const axes = [[1, u], [nx, v], [stride, w]];
  const inside = (i) => !solid[i];
  const at = (i, j, k) => i + j * nx + k * stride;
  function constraints(speed) {
    for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) {
      const left = at(0, j, k), right = at(nx - 1, j, k);
      u[left] = inside(left) ? speed : 0; v[left] = w[left] = 0;
      u[right] = inside(right) ? Math.max(0, u[right - 1]) : 0;
      v[right] = inside(right) ? v[right - 1] : 0; w[right] = inside(right) ? w[right - 1] : 0;
    }
    for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) {
      v[at(i, 0, k)] = 0; v[at(i, ny - 1, k)] = 0;
    }
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      w[at(i, j, 0)] = 0; w[at(i, j, nz - 1)] = 0;
    }
  }
  function step({ inlet = .45, density = 998, viscosity = .001, cellMetres = .005 } = {}) {
    const h = Math.max(.00005, cellMetres);
    const dt = Math.min(.022, h * 1.6 / Math.max(.12, inlet));
    const a = clamp((viscosity / density) * dt / h ** 2, 0, .22);
    const aFields = [u, v, w];
    if (!seconds) for (let p = 0; p < size; p++) {
      if (inside(p)) u[p] = inlet;
    }
    constraints(inlet);
    for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
      const p = at(i, j, k);
      if (!inside(p)) { adv[0][p] = adv[1][p] = adv[2][p] = 0; div[p] = 0; continue; }
      const backX = i - u[p] * dt / h, backY = j - v[p] * dt / h, backZ = k - w[p] * dt / h;
      for (let axis = 0; axis < 3; axis++) {
        const field = aFields[axis];
        const sample = fieldAt(field, nx, ny, nz, backX, backY, backZ);
        const neighbours = field[p - 1] + field[p + 1] + field[p - nx] + field[p + nx] + field[p - stride] + field[p + stride];
        adv[axis][p] = (sample + a * neighbours) / (1 + 6 * a);
      }
      if (!inside(p - 1) && adv[0][p] < 0 || !inside(p + 1) && adv[0][p] > 0) adv[0][p] = 0;
      if (!inside(p - nx) && adv[1][p] < 0 || !inside(p + nx) && adv[1][p] > 0) adv[1][p] = 0;
      if (!inside(p - stride) && adv[2][p] < 0 || !inside(p + stride) && adv[2][p] > 0) adv[2][p] = 0;
    }
    for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) {
      const start = at(0, j, k);
      adv[0][start] = u[start]; adv[0][start + nx - 1] = adv[0][start + nx - 2];
    }
    for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
      const p = at(i, j, k);
      if (inside(p)) div[p] = (adv[0][p + 1] - adv[0][p - 1] + adv[1][p + nx] - adv[1][p - nx] +
        adv[2][p + stride] - adv[2][p - stride]) * .5 * h;
    }
    for (let pass = 0; pass < 12; pass++) {
      for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
        const p = at(i, j, k);
        if (!inside(p)) { next[p] = 0; continue; }
        let sum = 0, count = 0;
        for (const offset of neighbours) {
          if (inside(p + offset)) { sum += pressure[p + offset]; ++count; }
        }
        next[p] = count ? (sum - div[p]) / count : 0;
      }
      [pressure, next] = [next, pressure];
    }
    const cap = Math.max(.2, inlet * 3);
    for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
      const p = at(i, j, k);
      if (!inside(p)) { u[p] = v[p] = w[p] = 0; continue; }
      for (let axis = 0; axis < axes.length; axis++) {
        const [offset, field] = axes[axis];
        const before = inside(p - offset), after = inside(p + offset);
        const a = before ? pressure[p - offset] : pressure[p], b = after ? pressure[p + offset] : pressure[p];
        const velocity = clamp(adv[axis][p] - (b - a) * .5 / h, -cap, cap);
        field[p] = velocity < 0 && !before || velocity > 0 && !after ? 0 : velocity;
      }
    }
    constraints(inlet); seconds += dt;
    return { u, v, w, seconds };
  }
  return { step };
}

export function createThermalSolid({ nx, ny, nz, solid, cellMetres, initial = 22 }) {
  const slab = nx * ny, total = slab * nz, cells = [];
  const offsets = [1, -1, nx, -nx, slab, -slab];
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const index = i + j * nx + k * slab;
    if (!solid[index]) continue;
    const neighbours = offsets.map((o) => index + o).filter((other) => solid[other]);
    cells.push({ index, i, j, k, neighbours, exposed: 6 - neighbours.length });
  }
  let temperature = new Float32Array(total).fill(initial), next = new Float32Array(total).fill(initial), seconds = 0;
  function step({ ambient = 22, pressure = 101.325, material = 'aluminium', power = 0, source, radius = 3, speed = 5 } = {}) {
    const { conductivity, density, specificHeat, emissivity } = thermalMaterials[material] ?? thermalMaterials.aluminium;
    const h = Math.max(.000025, cellMetres), alpha = conductivity / (density * specificHeat);
    const stable = Math.min(.12, .148 * h ** 2 / alpha);
    const count = clamp(Math.ceil(.034 * speed / stable), 1, 26), dt = Math.min(stable, .034 * speed / count);
    const coefficient = dt * alpha / h ** 2, shell = dt / (density * specificHeat * h);
    const convection = 9.5 * Math.sqrt(Math.max(0, pressure / 101.325));
    const radiation = 5.670374419e-8 * emissivity, room = (ambient + 273.15) ** 4;
    const weight = new Map();
    let totalWeight = 0, peak = ambient, lowest = Infinity;
    if (source && power > 0) for (const { index, i, j, k, exposed } of cells) {
      if (!exposed) continue;
      const d = ((i - source[0]) ** 2 + (j - source[1]) ** 2 + (k - source[2]) ** 2) / Math.max(.8, radius ** 2);
      if (d < 3.2) { const w = Math.exp(-1.6 * d); weight.set(index, w); totalWeight += w; }
    }
    const heat = totalWeight ? dt * power / (totalWeight * density * specificHeat * h ** 3) : 0;
    for (let pass = 0; pass < count; pass++) {
      if (pass + 1 === count) { peak = -Infinity; lowest = Infinity; }
      for (const { index, neighbours, exposed } of cells) {
        const value = temperature[index];
        let diff = 0;
        for (const q of neighbours) diff += temperature[q] - value;
        const boundary = exposed ? exposed * shell * (convection * (value - ambient) +
          radiation * ((value + 273.15) ** 4 - room)) : 0;
        const result = clamp(value + coefficient * diff - boundary + (weight.get(index) || 0) * heat, -100, 1100);
        next[index] = result;
        if (pass + 1 === count) { peak = Math.max(peak, result); lowest = Math.min(lowest, result); }
      }
      [temperature, next] = [next, temperature]; seconds += dt;
    }
    return { data: temperature, seconds, peak: Number.isFinite(peak) ? peak : ambient,
      lowest: Number.isFinite(lowest) ? lowest : ambient };
  }
  return { step };
}
