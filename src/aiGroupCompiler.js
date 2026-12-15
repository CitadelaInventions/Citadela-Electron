import { validateGeneratedCircuit } from './generatedCircuitValidator.js';

const LOAD_TYPES = new Set(['led', 'lamp', 'buzzer', 'dc_motor']);
const SOURCE_TYPES = new Set(['battery', 'vsource']);
const CONTROL_TYPES = new Set(['none', 'switch', 'pushbutton']);
const CONTROL_SCOPES = new Set(['none', 'group', 'each']);
const LED_COLORS = Object.freeze({
  red: '#f56f57', orange: '#ff9239', amber: '#ffae3a',
  yellow: '#ffd24e', green: '#38c77b', lime: '#8bd440',
  cyan: '#45dfed', blue: '#478bff', purple: '#a77aff',
  pink: '#ff74bb', white: '#ffffff',
});

const endpoint = (componentId, pin) => ({ componentId, pin });
const label = (value) => String(value ?? '').replace(/[\x00-\x1f\x7f]/g, ' ')
  .trim().slice(0, 60);

/**
 * Wire a model's component groups into a new editable circuit. The model
 * chooses parts, values, group boundaries, and which groups share controls;
 * this compiler only turns those relationships into electrical branches.
 */
export function compileGroupPlan(plan, prompt = '') {
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) {
    throw new Error('The local group planner did not return a circuit design.');
  }
  if (plan.supported === false) {
    throw new Error(label(plan.reason) || 'The requested circuit cannot be represented here.');
  }
  if (!plan.source || !SOURCE_TYPES.has(plan.source.type) ||
      !Number.isFinite(plan.source.voltage) ||
      plan.source.voltage <= 0 || plan.source.voltage > 1000) {
    throw new Error('The group design needs one valid DC source and voltage.');
  }
  if (!Array.isArray(plan.groups) || !plan.groups.length || plan.groups.length > 20) {
    throw new Error('The group design needs one to twenty load groups.');
  }

  const groups = plan.groups.map((group, index) => {
    if (!group || !LOAD_TYPES.has(group.type) ||
        !Number.isInteger(group.count) || group.count < 1 || group.count > 30 ||
        !Number.isFinite(group.resistorOhms) || group.resistorOhms < 0 ||
        group.resistorOhms > 1e9 || !CONTROL_TYPES.has(group.controlType) ||
        !CONTROL_SCOPES.has(group.controlScope)) {
      throw new Error(`Load group ${index + 1} has invalid parts, quantity, or control.`);
    }
    const color = String(group.color || 'none').toLowerCase();
    if (group.type === 'led' && color !== 'none' &&
        !Object.hasOwn(LED_COLORS, color) && !/^#[0-9a-f]{6}$/.test(color)) {
      throw new Error(`Load group ${index + 1} has an unknown LED color.`);
    }
    if (group.controlType === 'none' ? group.controlScope !== 'none'
      : group.controlScope === 'none') {
      throw new Error(`Load group ${index + 1} has an inconsistent control scope.`);
    }
    return { ...group, color, controlKey: label(group.controlKey) };
  });
  const loadCount = groups.reduce((sum, group) => sum + group.count, 0);
  const resistorCount = groups.reduce((sum, group) => sum +
    (group.type === 'led' || group.resistorOhms > 0 ? group.count : 0), 0);
  const eachControls = groups.reduce((sum, group) => sum +
    (group.controlScope === 'each' ? group.count : 0), 0);
  const groupControls = new Map();
  groups.forEach((group, index) => {
    if (group.controlScope !== 'group') return;
    const key = group.controlKey || `group_${index + 1}`;
    const previous = groupControls.get(key);
    if (previous && previous !== group.controlType) {
      throw new Error(`Control ${key} cannot be both a switch and a pushbutton.`);
    }
    groupControls.set(key, group.controlType);
  });
  if (loadCount + resistorCount + eachControls + groupControls.size + 2 > 40) {
    throw new Error('This group design exceeds the 40-component interactive circuit limit.');
  }

  const components = [
    { id: 'SRC', type: plan.source.type, x: -14, y: 0,
      name: 'Power', params: { voltage: plan.source.voltage } },
    { id: 'GND', type: 'ground', x: 11, y: -(loadCount - 1) * 1.65 - 3,
      name: 'Return', params: {} },
  ];
  const wires = [];
  const wireKeys = new Set();
  const addWire = (from, to) => {
    const a = `${from.componentId}:${from.pin}`;
    const b = `${to.componentId}:${to.pin}`;
    const key = [a, b].sort().join('|');
    if (a === b || wireKeys.has(key)) return;
    wireKeys.add(key);
    wires.push({ from, to });
  };
  const positive = endpoint('SRC', 'p');
  const returnPin = endpoint('GND', 'g');
  addWire(endpoint('SRC', 'n'), returnPin);

  const sharedControls = new Map();
  let branch = 0;
  let controlNumber = 0;
  const createControl = (kind, name, y) => {
    const id = `CTRL${++controlNumber}`;
    components.push({ id, type: kind, x: -8, y,
      name: label(name) || `Control ${controlNumber}`, params: {} });
    addWire(positive, endpoint(id, 'a'));
    return endpoint(id, 'b');
  };

  groups.forEach((group, groupIndex) => {
    const firstBranch = branch;
    const groupCenter = (loadCount - 1) * 1.65 -
      (firstBranch + (group.count - 1) / 2) * 3.3;
    let sharedStart = positive;
    if (group.controlScope === 'group') {
      const key = group.controlKey || `group_${groupIndex + 1}`;
      if (!sharedControls.has(key)) {
        sharedControls.set(key, createControl(group.controlType,
          `${group.color !== 'none' ? group.color : group.type} control`, groupCenter));
      }
      sharedStart = sharedControls.get(key);
    }

    for (let index = 0; index < group.count; index += 1) {
      const y = (loadCount - 1) * 1.65 - branch * 3.3;
      const ordinal = `${groupIndex + 1}_${index + 1}`;
      let start = group.controlScope === 'each'
        ? createControl(group.controlType,
          `${group.color !== 'none' ? group.color : group.type} ${index + 1}`, y)
        : sharedStart;
      const resistorOhms = group.type === 'led' && !group.resistorOhms
        ? Math.max(150, Math.ceil((plan.source.voltage - 2) / 0.015 / 10) * 10)
        : group.resistorOhms;
      if (resistorOhms > 0) {
        const resistorId = `R${ordinal}`;
        components.push({ id: resistorId, type: 'resistor', x: -1, y,
          name: `${group.color !== 'none' ? group.color : group.type} limit ${index + 1}`,
          params: { resistance: resistorOhms } });
        addWire(start, endpoint(resistorId, 'a'));
        start = endpoint(resistorId, 'b');
      }
      const loadId = `LOAD${ordinal}`;
      const params = group.type === 'led' && group.color !== 'none'
        ? { color: LED_COLORS[group.color] || group.color } : {};
      components.push({ id: loadId, type: group.type, x: 5, y,
        name: `${group.color !== 'none' ? group.color : group.type} ${index + 1}`,
        params });
      addWire(start, endpoint(loadId, 'a'));
      addWire(endpoint(loadId, 'b'), returnPin);
      branch += 1;
    }
  });

  const proposal = {
    title: label(plan.title) || 'Generated circuit',
    summary: label(plan.summary) || 'Locally generated circuit.',
    components, wires,
  };
  const checked = validateGeneratedCircuit({ proposal }, prompt);
  return { ...checked, title: checked.document.title };
}
