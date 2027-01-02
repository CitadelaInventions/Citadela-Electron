import { getComponentDefinition } from './componentCatalog.js';
import { getPcbFootprints } from './pcbLayout.js';
import { normalizePcbRouting } from './pcbRouting.js';
import { gearHeight } from './gearTrain.js';
import { restoreFloorHeights } from './gearFloors.js';
import { thermalMaterials, liquids } from './physicalLabMath.js';
import { readBuilderFile as read } from './projectBuilderSession.js';
import { fileText } from './documentationSources.js';
import { normalizeUnoFirmware } from './arduinoUno.js';
import { sketchSignature } from './assemblyModel.js';
import { exerciseCurtain } from './projectBuilderCurtain.js';

async function routeBoard(circuit, compact, signal) {
  const { default: RouteWorker } = await import('./pcbRouteWorker.js?worker&inline');
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const worker = new RouteWorker();
    const cancel = () => finish(signal.reason);
    function finish(error, result) {
      worker.terminate();
      signal.removeEventListener('abort', cancel);
      if (error) reject(error); else resolve(result);
    }
    worker.onmessage = ({ data }) => {
      if (data.type === 'result') finish(null, data);
      if (data.type === 'error') finish(new Error(data.message));
    };
    worker.onerror = () => finish(new Error('The board routing worker stopped.'));
    signal.addEventListener('abort', cancel, { once: true });
    worker.postMessage({ document: circuit, compact });
  });
}

async function buildShapes(code, signal) {
  const { default: Worker } = await import('./shapePreviewClient.js');
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const worker = new Worker(), results = [];
    const deadline = setTimeout(() => finish(new Error('The shape preview exceeded the geometry budget. Split it into smaller operations.')), 20000);
    const cancel = () => finish(signal.reason);
    function finish(error) {
      clearTimeout(deadline);
      signal.removeEventListener('abort', cancel);
      worker.terminate();
      if (error) reject(error); else resolve(results);
    }
    worker.onmessage = ({ data }) => {
      if (data.type === 'body') results.push(data);
      if (data.type === 'done') finish();
      if (data.type === 'error') finish(new Error(data.message));
    };
    worker.onerror = () => finish(new Error('The shape worker could not build the draft.'));
    signal.addEventListener('abort', cancel, { once: true });
    worker.postMessage({ code });
  });
}

export const builderSimulationControls = {
  aero: { speed: [0, 100], temperature: [-20, 50], humidity: [0, 100], pressure: [60, 110],
    yaw: [-180, 180], pitch: [-90, 90], cd: [.01, 3], tracers: [80, 6000], particleRay: [true, false] },
  liquidity: { mode: ['tank', 'flow'], fluid: Object.keys(liquids), level: [24, 86], immersion: [-50, 50],
    inlet: [.05, 2.5], particles: [1000, 500000], yaw: [-180, 180], pitch: [-180, 180], roll: [-180, 180] },
  heat: { material: Object.keys(thermalMaterials), ambient: [-60, 140], pressure: [0, 150],
    power: [1, 250], spot: [3, 35], speed: [1, 18] },
};

function scenario(workspace, current, selection, changes) {
  const fields = builderSimulationControls[workspace], values = {};
  for (const [name, value] of Object.entries(changes ?? {})) {
    const valid = Object.hasOwn(fields, name) && fields[name];
    if (!valid || !(typeof valid[0] === 'number' ? Number.isFinite(value) && value >= valid[0] && value <= valid[1] : valid.includes(value))) {
      throw new Error('Invalid simulation setting ' + name + '. Allowed settings and values: ' + JSON.stringify(fields));
    }
    values[name] = workspace === 'aero' ? value : String(value);
  }
  if (workspace === 'aero') {
    if (selection) throw new Error('Aerodynamics uses the staged 3D Modeling scene. Set modelId only for Liquidity or Heat.');
    return { ...current, ...values };
  }
  return { ...current, ...(selection && { selection }), controls: { ...current.controls, ...values } };
}

export function projectBuilderWorkbench({ compile, exact }) {
  let latestExact, latestEngineering;
  async function buildEngineering(document, action = 'build') {
    if (!exact) throw new Error('The exact CAD kernel is unavailable.');
    if (action !== 'build') return exact(document, action);
    const key = JSON.stringify(document);
    if (latestEngineering === key) return latestExact;
    const built = await exact(document);
    latestEngineering = key; latestExact = built;
    return built;
  }
  async function assets(source, circuit, files) {
    const named = (ref, name, position, options) => ({ id: source + '/' + ref, ref, name, source, position, ...options });
    const componentName = (part) => part.name || getComponentDefinition(part.type)?.label || part.id;
    if (source === 'preview') return circuit.components.map((part) => named(part.id, componentName(part), [part.x * 10, 0, -part.y * 10],
      { rotation: [0, part.rotation || 0, 0], anchored: true }));
    if (source === 'pcb') {
      if (!circuit.components.length && !circuit.pcb?.native) return [];
      const pcb = normalizePcbRouting(circuit);
      const { width, height, x = 0, y = 0 } = pcb.board;
      const outputs = [named('board', 'PCB assembly', [x + width / 2, -pcb.options.boardThickness / 2, -y - height / 2], { anchored: true })];
      for (const pad of getPcbFootprints(circuit, pcb)) {
        const part = circuit.components.find(({ id }) => id === pad.componentId);
        const type = part && (getComponentDefinition(part.type)?.visualModel ?? part.type);
        if (type === 'servo' || type === 'dc_motor') outputs.push(named(part.id, componentName(part), [pad.x, 0, -pad.y],
          { rotation: [0, pad.rotation, 0] }));
      }
      return outputs;
    }
    if (source === 'model') {
      return read(files, 'modeling/solids.json', []).map((body) => named(body.id, body.name || body.shape, body.position, { rotation: body.angles }));
    }
    if (source === 'mechanical') {
      const data = read(files, 'mechanical/gear-train.json');
      const heights = restoreFloorHeights(data?.floorHeights);
      return (data?.gears ?? []).map((gear) => named(gear.id, gear.name || 'Gear · ' + gear.id,
        [gear.x, gearHeight(gear, heights), gear.y]));
    }
    if (source === 'engineering') {
      const data = read(files, 'engineering/model.cieng');
      if (!data) return [];
      const { parts } = await buildEngineering(data);
      return parts.map((part) => {
        const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
        for (let index = 0; index < part.vertices.length; index += 3) for (let axis = 0; axis < 3; axis++) {
          low[axis] = Math.min(low[axis], part.vertices[index + axis]);
          high[axis] = Math.max(high[axis], part.vertices[index + axis]);
        }
        const [x, y, z] = low.map((value, axis) => (value + high[axis]) / 2);
        return named(part.id, part.name, [x, z, -y], { height: high[1] - low[1] });
      });
    }
    return [];
  }
  async function boardDatum(circuit) {
    const { pcbAssemblyAssets, disposeAssemblyAssets } = await import('./assemblyAssets.js');
    const assets = pcbAssemblyAssets(circuit);
    try { return assets.find(({ ref }) => ref === 'board').position; }
    finally { disposeAssemblyAssets(assets); }
  }
  async function checkAssembly(machine, circuit, files, signal, exercise, controlExercise) {
    const [{ collectAssemblyAssets, disposeAssemblyAssets }, { initializeAssemblyPhysics, createAssemblySimulation },
      { Box3, Vector3 }, { Evaluator }, { evaluateSolid }, { restoreMesh }] = await Promise.all([
      import('./assemblyAssets.js'), import('./assemblyPhysics.js'), import('three'), import('three-bvh-csg'),
      import('./solidEvaluation.js'), import('./solidArchive.js'),
    ]);
    const mechanics = read(files, 'mechanical/gear-train.json');
    const models = read(files, 'modeling/solids.json', []);
    const evaluator = new Evaluator();
    evaluator.useGroups = false; evaluator.attributes = ['position', 'normal'];
    const unpack = (body) => ({ ...body, ...(body.mesh && { mesh: restoreMesh(body.mesh) }),
      ...(body.parts && { parts: body.parts.map(unpack) }) });
    const providers = { circuit: () => circuit, mechanical: () => mechanics, exact: buildEngineering,
      engineering: () => read(files, 'engineering/model.cieng'),
      model: () => ({
        simulationModels: () => ({ bodies: models }),
        simulationMesh(id) {
          const body = unpack(models.find((item) => item.id === id));
          return evaluateSolid(body, evaluator, true, false, 150000).scale(...body.size);
        },
      }),
    };
    const found = [];
    let runtime, firmware;
    try {
      if (machine.sources.includes('ide')) {
        const code = fileText(files['ide/Sketch.ino']), settings = read(files, 'ide/settings.json');
        const board = circuit.components.find(({ id }) => id === machine.controller);
        if (!board || !settings?.board || !compile) throw new Error('Choose a matching Arduino controller for the assembly test.');
        const signature = sketchSignature(code), cached = machine.firmware;
        const hex = cached?.signature === signature && cached.board === settings.board && cached.target === board.id
          ? cached.hex : board.firmware?.source === code ? board.firmware.hex : (await compile(settings.board, code)).hex;
        const verified = normalizeUnoFirmware({ hex });
        if (!verified) throw new Error('The compiled sketch cannot run in the Assembly AVR simulator.');
        board.firmware = verified;
        firmware = { hex: verified.hex, board: settings.board, target: board.id, signature };
      }
      for (const source of new Set(machine.parts.map(({ source }) => source))) {
        found.push(...await collectAssemblyAssets(source, providers));
        signal.throwIfAborted();
      }
      const byId = new Map(found.map((asset) => [asset.key, asset]));
      const entries = new Map(machine.parts.map((part) => {
        const asset = byId.get(part.source + '/' + part.ref);
        if (!asset) throw new Error('Assembly part ' + part.name + ' is missing geometry.');
        const bounds = new Box3().setFromObject(asset.object);
        if (bounds.isEmpty()) throw new Error('Assembly part ' + part.name + ' has empty geometry.');
        return [part.id, { asset, bounds: { center: bounds.getCenter(new Vector3()).toArray(), size: bounds.getSize(new Vector3()).toArray() } }];
      }));
      await initializeAssemblyPhysics();
      runtime = createAssemblySimulation(machine, entries, circuit, new Map(mechanics ? [['mechanical', mechanics]] : []));
      let travel, controls;
      if (exercise) {
        const limit = machine.travelLimits?.find(({ part }) => part === exercise.part);
        if (!limit) throw new Error('The test slider has no linked limit-switch positions.');
        travel = await exerciseCurtain(runtime, exercise, limit, signal);
      } else if (controlExercise || machine.fan) {
        const { exerciseAssemblyInputs } = await import('./projectBuilderFanAssembly.js');
        controls = await exerciseAssemblyInputs(runtime, controlExercise ?? { control: machine.fan.control, track: machine.fan.rotor }, signal);
        if (!controlExercise && !(controls[0].rpm < 1 && controls[1].rpm > 50 && controls[2].rpm > controls[1].rpm &&
            controls[3].rpm > controls[2].rpm && controls[4].rpm < controls[3].rpm * .35)) {
          throw new Error('The compiled controller did not drive the rotor through the expected speed changes. Readings: ' +
            controls.map(({ rpm }) => rpm).join(', ') + ' RPM.');
        }
      } else for (let frame = 0; frame < 60; frame++) {
        if (frame % 12 === 0) { await new Promise((resolve) => setTimeout(resolve, 0)); signal.throwIfAborted(); }
        runtime.step();
      }
      return { firmware, evidence: { time: runtime.time, contacts: runtime.contacts, warnings: runtime.warnings.slice(0, 12), travel, controls,
        moving: machine.parts.map(({ id }) => ({ id, rpm: Number(runtime.rpm(id).toFixed(2)), jam: runtime.jam(id)?.name }))
          .filter(({ rpm, jam }) => rpm || jam).slice(0, 20) } };
    } finally { runtime?.destroy(); disposeAssemblyAssets(found); }
  }
  return { exact: buildEngineering, compile, assets, boardDatum, scenario, shape: buildShapes, checkAssembly, route: routeBoard };
}
