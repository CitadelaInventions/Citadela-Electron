import assert from 'node:assert/strict';
import { DEFAULT_STOCK, designGeometry, planCncDesign } from '../src/cncDesignModel.js';
import { traceArtwork, svgArtworkPaths } from '../src/cncArtwork.js';
import { parseGcode } from '../src/gcodePreview.js';
import { planCncSequence, readCncSequence, retargetCncSequence } from '../src/cncSequence.js';

const profile = { name: 'Board cutout', type: 'rectangle', x: 30, y: 30, width: 20, height: 10,
  rotation: 0, depth: 3, operation: 'outside', tabs: true, tabCount: 2, tabWidth: 3, tabHeight: .6 };
const drill = { ...profile, name: 'Mounting hole', type: 'point', operation: 'drill', tabs: false, x: 14, y: 17 };
const job = planCncDesign(DEFAULT_STOCK, [profile, drill]);
assert.match(planCncDesign({ ...DEFAULT_STOCK, workSystem: 'G55' }, [profile]).text, /G21 G90 G17 G94 G55/);
assert.match(job.text, /Mounting hole\nG0 X14 Y17\nG1 Z-0.5 F80/);
assert.ok(job.text.indexOf('Mounting hole') < job.text.indexOf('Board cutout'));
const multi = planCncSequence(DEFAULT_STOCK, [
  profile, { ...drill, requiredDiameter: .8 }, { ...drill, requiredDiameter: 1.2 },
  { ...profile, name: 'Surface route', type: 'line', operation: 'path', toolDiameter: .5, tabs: false },
]);
assert.deepEqual(multi.stages.map(({ name }) => name), ['Mill', 'Drill', 'Drill', 'Cut outside profile']);
assert.match(multi.stages[1].bit, /0\.8 mm/);
assert.match(multi.stages[2].bit, /1\.2 mm/);
assert.deepEqual(readCncSequence(multi.text).stages, multi.stages);
const g55Job = planCncSequence({ ...DEFAULT_STOCK, workSystem: 'G55' }, [profile, drill]);
assert.equal(readCncSequence(g55Job.text).workSystem, 'G55');
const retargeted = retargetCncSequence(multi, 'G55');
assert.equal(readCncSequence(retargeted.text).workSystem, 'G55');
for (const [index, stage] of retargeted.stages.entries()) {
  const start = { x: 0, y: 0, z: stage.startZ };
  assert.deepEqual(parseGcode(stage.text, { start }).moves, parseGcode(multi.stages[index].text, { start }).moves);
}
const mixedOffsets = JSON.parse(retargeted.text);
mixedOffsets.stages[1].text = mixedOffsets.stages[1].text.replaceAll('G55', 'G54');
assert.throws(() => readCncSequence(JSON.stringify(mixedOffsets)), /same work offset/);
const tampered = JSON.parse(multi.text);
tampered.stages[1].text = tampered.stages[1].text.replace('M5\nM30', 'M30');
assert.throws(() => readCncSequence(JSON.stringify(tampered)), /stop the spindle/);
assert.match(job.text, /G1 Z-2\.4 F80/);
assert.match(job.text, /G1 Z-3 F80/);
assert.ok(parseGcode(job.text, { start: { x: 0, y: 0, z: job.startZ } }).moves.length > 100);
assert.throws(() => planCncDesign(DEFAULT_STOCK, [{ ...profile, tabCount: 100 }]), /Holding tabs overlap/);
assert.throws(() => planCncDesign(DEFAULT_STOCK, [{ ...profile, x: 2 }]), /extends outside/);
assert.throws(() => planCncDesign(DEFAULT_STOCK, [{ ...profile, width: 1, tabs: false, operation: 'pocket' }]),
  /Board cutout \(Mill pocket\).*1\.5 mm cutting width.*around (?:0\.99\d|1) mm/);
assert.throws(() => planCncDesign(DEFAULT_STOCK, [{ ...profile, width: 1, tabs: false, operation: 'inside' }]),
  /Board cutout \(Inside profile\).*1\.5 mm cutting width/);
assert.throws(() => planCncDesign(DEFAULT_STOCK, [{ ...profile, type: 'image', tabs: false, operation: 'pocket',
  art: { layers: [] } }]), /no usable geometry/);
const angled = designGeometry({ ...profile, rotation: 90 })[0].paths[0][0];
assert.ok(Math.abs(angled.x - 35) < 1e-8 && Math.abs(angled.y - 20) < 1e-8);

const width = 8, height = 8;
const data = Uint8ClampedArray.from({ length: width * height * 4 }, (_, index) => {
  const x = Math.floor(index / 4) % width, y = Math.floor(index / (width * 4));
  if (index % 4 === 3) return x === 0 || y === 0 ? 0 : 255;
  if (x >= 2 && x <= 5 && y >= 2 && y <= 5) return x === 2 ? 110 : 255;
  return 0;
});
const layers = traceArtwork({ width, height, data }, { threshold: 150, layers: 2, smooth: 0 });
assert.deepEqual(layers.map(({ paths, fraction }) => [paths.length, fraction]), [[2, .5], [2, 1]]);
assert.ok(svgArtworkPaths({ width, height, layers }).every(({ d }) => (d.match(/Z/g) || []).length === 2));
const art = planCncDesign(DEFAULT_STOCK, [{ ...profile, type: 'image', tabs: false, operation: 'path',
  depth: 2, art: { width, height, layers } }]);
assert.match(art.text, /G1 Z-1 F80/);
assert.match(art.text, /G1 Z-2 F80/);
assert.match(art.text, /G1 Z-0\.5 F80/);
console.log('CNC design tests passed for artwork tracing, drilling, profile compensation, depths and holding tabs.');
