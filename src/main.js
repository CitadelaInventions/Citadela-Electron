import { workflowGuest, authorizeWorkflowAI } from './workflowWeb.js';
import './sculptCatalog.css';
import './mechanicalDrive.css';
import { installWorkflow } from './workflowStudio.js';
import { COMPONENT_LIST, createComponent, getComponentDefinition } from './componentCatalog.js';
import { installNumericKeyboard } from './cncFormControls.js';
import { componentBehavior, componentBehaviorReadings } from './componentBehavior.js';
import { terminalName } from './terminalNames.js';
import { installTutorials } from './tutorials.js';
import { MAX_CUSTOM_PART_TEMPLATES, normalizeCustomPartTemplate,
  normalizeCustomPartTemplates, createTemplateFromComponent,
  createComponentFromTemplate } from './customParts.js';
import { createLibraryDatabase, importLibraryDatabase } from './libraryDatabase.js';
import { applyMosfetPreset, getMosfetModel, isMosfetType, mosfetBaseType,
  mosfetRatings } from './mosfetCatalog.js';
import { createCatalogPicker, createMosfetPicker } from './mosfetPicker.js';
import { applyBjtPreset, bjtBadge, bjtBaseType, bjtModels, bjtRatings,
  getBjtModel, isBjtType } from './bjtCatalog.js';
import { applyElectricalPreset, electricalModels, electricalRatings, electricalInstructions,
  electricalCatalogGroup, getElectricalModel, hasElectricalCatalog } from './electricalPartsCatalog.js';
import { normalizeUnoFirmware, UNO_PWM_PINS } from './arduinoUno.js';
import { createUnoEditor } from './unoEditor.js';
import { createUnoFleet } from './unoRuntime.js';
import { createCitadelaIde } from './citadelaIde.js';
import { createEspSketchRuntime, parseEspSketch } from './espSketch.js';
import { createEspFirmwareBench } from './espFirmwareBench.js';
import { createPlotterStudio } from './plotterStudio.js';
import { plotterStorage } from './plotterModel.js';
import { engineeringExample, engineeringStorage, normalizeEngineering } from './engineeringModel.js';
import { assemblyFile, assemblyStorage } from './assemblyModel.js';
import { createMechanicalStudio } from './mechanicalStudio.js';
import { createProjectStudio, downloadFile, writeProject } from './projectStudio.js';
import { installProjectHome } from './projectHome.js';
import { createBrowserStudio } from './browserStudio.js';
import { installBrowserDownloadPrompt } from './browserDownloadPrompt.js';
import { createDocumentationStudio } from './documentationStudio.js';
import { collectWorkspace, docSources } from './documentationSources.js';
import { draftProjectDocumentation } from './documentationAi.js';
import { grabCanvas } from './workspaceMedia.js';
import { mediaData, normalizeDocumentation } from './documentationModel.js';
import { installWorkbenchPhone } from './workbenchPhone.js';
import { readSolidWorkspace, solidWorkspaceStorage, writeSolidWorkspace } from './solidArchive.js';
import { autosaveMinutes, autosaveSetting } from './projectAutosave.js';
import { createPlanningStudio } from './planningStudio.js';
import { normalizePlanning, planningStorage } from './planningModel.js';
import { createAccountsStudio } from './accountsStudio.js';
import { installWorkspaceMotion } from './workspaceMotion.js';
import { installFileManager } from './fileManager.js';
import { installNumericSliders } from './numericSliders.js';
import { installGlowMotion } from './glowMotion.js';
import { installInterfaceMotion } from './interfaceMotion.js';
import './workspaceOptions.css';
import { installViewNavigation } from './viewNavigation.js';
import { createContextToolbar } from './contextToolbar.js';
import { strFromU8 } from 'fflate';
import { installUpdatePanel } from './updatePanel.js';
import { analyzeCircuit, createDefaultCircuit } from './circuitModel.js';
import { createSimulationControls } from './simulationControls.js';
import { createEditorScene, getPinWorldPosition, getWireConductorLengthSceneUnits,
  getWireWorldPolyline } from './editorScene.js';
import { createSchematicView } from './schematicView.js';
import { createSchemeAiActivity } from './schemeAiActivity.js';
import { aiComponentLibrary, applyAiPartReferences } from './aiComponentLibrary.js';
import { needsCircuitDesign, prepareUnoFirmware, requestsUno, runCircuitChecks } from './aiCircuitChecks.js';
import { compileGroupPlan } from './aiGroupCompiler.js';
import { createPcbView } from './pcbView.js';
import { createPcb3DView } from './pcb3DView.js';
import { getPcbFootprints, getPcbNets, movePcbComponent, validateNativePcbData,
  rotatePcbComponent, assignPcbFootprint } from './pcbLayout.js';
import { updatePcbFeature, removePcbFeature } from './pcbFeatures.js';
import { normalizePcbRouting, updatePcbTrace, removePcbTrace,
  getRemainingPcbAirwires, newPcbTraceConflict } from './pcbRouting.js';
import { exportKiCadProject } from './cadExport.js';
import { exportPcbSvg } from './pcbIsolation.js';
import { createCncWorkspace } from './cncWorkspace.js';
import { createOpticalMill } from './opticalMill.js';
import { createCncDesigner } from './cncDesigner.js';
import { createPcbCncDesign } from './pcbCncDesign.js';
import { effectiveCutDiameter } from './pcbMilling.js';
import { installAppearance } from './appearance.js';
import { catalogLabOptions, createExampleCircuit } from './examples.js';
import { buildPromptScheme, missingSchemeRequirements } from './aiSchemePipeline.js';
import { isEditRequest } from './aiEditRouter.js';
import { applyCircuitEdit } from './aiCircuitEditor.js';
import { advanceThermal, createThermalState } from './thermalModel.js';
import { copperResistanceOhms, electronDriftMetersPerSecond,
  electronInventory, electronThroughputPerSecond, formatDriftDistance,
  formatDriftSpeed, formatElectronCount } from './electronPhysics.js';
import { DEFAULT_PARTICLE_SIZE_SCALE, MIN_PARTICLE_SIZE_SCALE,
  MAX_PARTICLE_SIZE_SCALE, formatParticleSizeScale } from './particleSize.js';
import { SIGNAL_VISIBLE_CURRENT_A } from './signalFlow.js';
import { MIN_BOARD_SIZE, MAX_BOARD_SIZE, boardExtentForDocument, minimumBoardSizeForDocument,
  normalizeBoardSize, snapEditorCoordinate } from './editorBoardBounds.js';
import {
  DEFAULT_EFFECTIVE_PERMITTIVITY, createModelClock,
  estimateSignalTransitSeconds, formatModelTime,
  formatTimeScale, formatTransitTime, sliderFromTimeScale, timeScaleFromSlider,
  TIME_SCALE_MIN, TIME_SCALE_MAX,
  LIVE_MAX_STEP_SECONDS, MIN_SOLVER_STEP_SECONDS, liveStepLimitSeconds, signalSpeedMetersPerSecond,
} from './timePhysics.js';

const $ = (id) => document.getElementById(id);
const viewport = $('viewport');
installNumericKeyboard(document);
const catalogExamples = document.createElement('optgroup');
catalogExamples.label = 'Catalog labs';
for (const { key, title } of catalogLabOptions) catalogExamples.append(new Option(title, key));
$('exampleCircuit').append(catalogExamples);
const openMosfetPicker = createMosfetPicker($('mosfetPicker'));
const openBjtPicker = createCatalogPicker($('bjtPicker'), { models: bjtModels, getModel: getBjtModel,
  baseType: bjtBaseType, ratings: bjtRatings, titleFor: (type) =>
    type === 'npn' ? 'Choose an NPN transistor' : 'Choose a PNP transistor',
  badgeFor: bjtBadge, searchExtra: (part) => `${part.complement} ${part.category}`,
});
const openElectricalPicker = createCatalogPicker($('electricalPartsPicker'), {
  models: electricalModels, getModel: getElectricalModel, baseType: (part) => electricalCatalogGroup(part.type),
  keyFor: (part) => part.id, ratings: electricalRatings, badgeFor: (part) => part.subtype,
  titleFor: (type) => `Choose a ${getComponentDefinition(type).label.toLowerCase()}`,
  searchExtra: (part) => `${part.subtype} ${part.id}`,
});
const unoFleet = createUnoFleet();
const espRuntimes = new Map();
let ide, espFirmwareBench;
const unoEditor = createUnoEditor($('unoEditor'), {
  getRuntime: (id) => unoFleet.get(id),
  upload(id, program) {
    const part = doc.components.find((component) => component.id === id && component.type === 'arduino_uno');
    if (!part) throw new Error('This Uno is no longer in the circuit.');
    const firmware = normalizeUnoFirmware(program);
    if (!firmware) throw new Error('The compiler did not return valid Uno firmware.');
    commit(() => { part.firmware = firmware; });
    unoFleet.get(id)?.boot();
  },
});
const previewOnly = new URLSearchParams(location.search).get('preview') === '1';
const CUSTOM_PART_STORAGE_KEY = 'citadela-custom-parts-v1';
function readCustomPartTemplates() {
  try { return normalizeCustomPartTemplates(localStorage.getItem(CUSTOM_PART_STORAGE_KEY) || '[]'); }
  catch { return []; }
}
let customPartTemplates = readCustomPartTemplates();
function saveCustomPartTemplates(next) {
  const valid = normalizeCustomPartTemplates(next);
  if (valid.length !== next.length) {
    status('The custom part library is full or contains invalid entries.', true);
    return false;
  }
  try { localStorage.setItem(CUSTOM_PART_STORAGE_KEY, JSON.stringify(valid)); }
  catch {
    status('Could not save your part library on this Mac.', true);
    return false;
  }
  customPartTemplates = valid;
  palette();
  return true;
}
const units = {
  voltage: 'V', highVoltage: 'V', thresholdVoltage: 'V', forwardVoltage: 'V',
  breakdownVoltage: 'V', current: 'A', lightCurrent: 'A', pullInCurrent: 'A',
  rating: 'A', currentLimit: 'A', resistance: 'Ω', internalResistance: 'Ω',
  onResistance: 'Ω', offResistance: 'Ω',
  leakageResistance: 'Ω', baseResistance: 'Ω', saturationResistance: 'Ω',
  inputResistance: 'Ω', shuntResistance: 'Ω', coilResistance: 'Ω',
  contactResistance: 'Ω', outputResistance: 'Ω', capacitance: 'F', inductance: 'H',
  frequency: 'Hz', frequencyMHz: 'MHz', transmitDbm: 'dBm', sensitivityDbm: 'dBm',
  pwmFrequency: 'Hz', gateLeakage: 'S', thermalResistance: '°C/W',
  thermalCapacity: 'J/°C', ambientTemperature: '°C', capacityAh: 'Ah',
  resistanceAt25: 'Ω', sensedTemperature: '°C', darkResistance: 'Ω',
  lightResistance: 'Ω', windingResistance: 'Ω', backEmfConstant: 'V·s/rad',
  windingInductance: 'H',
  torqueConstant: 'N·m/A', inertia: 'kg·m²',
  viscousFriction: 'N·m·s/rad', loadTorque: 'N·m',
  idleCurrent: 'A', stallCurrent: 'A', responseTime: 's',
  minimumSupplyVoltage: 'V', redForwardVoltage: 'V',
  greenForwardVoltage: 'V', blueForwardVoltage: 'V',
  resistanceAt0: 'Ω', temperatureCoefficient: '1/°C',
  strain: '', gaugeFactor: '', clampVoltage: 'V',
  hotTemperature: '°C', coldTemperature: '°C',
  seebeckCoefficient: 'V/°C',
};
const paramLabels = {
  currentLimit: 'Current limit', thermalResistance: 'Thermal resistance',
  thermalCapacity: 'Thermal capacity', internalResistance: 'Internal resistance',
  leakageResistance: 'Leakage resistance', gateLeakage: 'Gate leakage',
  resistanceAt0: 'Resistance at 0 °C', resistanceAt25: 'Resistance at 25 °C',
  temperatureCoefficient: 'Temperature coefficient', gaugeFactor: 'Gauge factor',
  clampVoltage: 'Clamping voltage', hotTemperature: 'Hot junction',
  coldTemperature: 'Cold junction', seebeckCoefficient: 'Seebeck coefficient',
  toB: 'Connect common to B', photocurrent: 'Generated current',
  usbPower: 'Virtual USB power',
  rectifiedCurrent: 'Rectified current',
};
const paramHelp = {
  voltage: 'Target voltage across the source terminals (+ to −).',
  amplitude: 'Peak AC output voltage before the current limit is applied.',
  currentLimit: 'Maximum source output current. The load determines the actual current below this limit.',
  current: 'Current driven from terminal A toward terminal B.',
  pwmFrequency: 'Arduino PWM cycles per second.',
  pwmDutyCycle: 'Fraction of each PWM cycle spent high, from 0 to 1.',
  d2High: 'Digital output level on Arduino D2.',
  d3High: 'Digital output level on Arduino D3 when PWM is off.',
  d3Pwm: 'Use PWM on Arduino D3 instead of a constant high or low level.',
  usbPower: 'Enable a virtual 5 V USB supply. On a connector, wire your circuit to VBUS and GND.',
  capacityAh: 'Nominal battery capacity at full charge.',
  stateOfCharge: 'Initial fraction of battery capacity remaining, from 0 to 1.',
  sensedTemperature: 'Temperature sensed by the thermistor; can differ from its estimated self-heating temperature.',
  lightLevel: 'Light intensity fraction from 0 (dark) to 1 (bright).',
  windingResistance: 'Electrical resistance of the motor winding.',
  windingInductance: 'Coil inductance: larger values slow the rise and fall of motor current.',
  backEmfConstant: 'Voltage generated per radian per second of motor speed.',
  torqueConstant: 'Motor torque produced per ampere.',
  inertia: 'Rotational inertia of the motor and load.',
  viscousFriction: 'Speed-dependent mechanical drag.',
  loadTorque: 'Torque applied by the mechanical load.',
  idleCurrent: 'Supply current consumed while the board or device is idle.',
  stallCurrent: 'Approximate peak current when the servo cannot move.',
  minimumSupplyVoltage: 'The component needs at least this supply voltage to operate.',
  resistance: 'Electrical resistance; a higher value reduces current at the same voltage.',
  internalResistance: 'Effective resistance inside the source.',
  capacitance: 'Stored charge per volt across the two plates.',
  inductance: 'Opposes changes in current through the winding.',
  frequency: 'Cycles per second.',
  thermalResistance: 'Steady temperature rise per watt above ambient (°C/W).',
  thermalCapacity: 'Heat required for a 1 °C temperature change (J/°C).',
  resistanceAt0: 'RTD resistance at 0 °C.',
  temperatureCoefficient: 'Fractional resistance rise per degree Celsius.',
  gaugeFactor: 'Fractional resistance change per unit strain.',
  strain: 'Relative length change in the gauge.',
  clampVoltage: 'Approximate voltage where the varistor starts conducting.',
  hotTemperature: 'Temperature at the sensing junction.',
  coldTemperature: 'Temperature at the reference junction.',
  seebeckCoefficient: 'Voltage generated per degree of junction temperature difference.',
  toB: 'Connect the common terminal to B instead of A.',
};
const positiveParams = new Set([
  'resistance', 'onResistance', 'offResistance', 'leakageResistance',
  'baseResistance', 'saturationResistance', 'inputResistance',
  'shuntResistance', 'coilResistance', 'contactResistance',
  'outputResistance', 'capacitance', 'inductance', 'rating', 'beta', 'gain',
  'currentLimit', 'thermalResistance', 'thermalCapacity',
  'capacityAh', 'resistanceAt25', 'darkResistance', 'lightResistance',
  'resistanceAt0', 'clampVoltage',
  'windingResistance', 'windingInductance', 'backEmfConstant', 'torqueConstant', 'inertia',
  'viscousFriction', 'responseTime',
]);
const nonnegativeParams = new Set([
  'amplitude', 'frequency', 'pwmFrequency', 'forwardVoltage', 'breakdownVoltage',
  'highVoltage', 'thresholdVoltage', 'pullInCurrent', 'lightCurrent',
  'gateLeakage', 'loadTorque', 'idleCurrent', 'stallCurrent',
  'minimumSupplyVoltage', 'redForwardVoltage', 'greenForwardVoltage',
  'blueForwardVoltage',
  'temperatureCoefficient',
]);
const copy = (value) => structuredClone(value);
const numberText = (value) => {
  const n = Number(value) || 0;
  return Math.abs(n) >= 10000 || Math.abs(n) < 0.0001 && n !== 0
    ? n.toExponential(2) : n.toFixed(Math.abs(n) < 0.1 ? 4 : 2);
};
const titleCase = (key) => key.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase());
const clamp = (value, low, high, fallback) =>
  Number.isFinite(Number(value)) ? Math.max(low, Math.min(high, Number(value))) : fallback;
function readVisualSettings() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem('electron-field-visual-settings') || '{}'); }
  catch { /* Local storage is optional for a standalone file origin. */ }
  return normalizeVisualSettings(saved);
}
function normalizeVisualSettings(input = {}) {
  const values = input && typeof input === 'object' ? input : {};
  return {
    timeScale: clamp(values.timeScale, TIME_SCALE_MIN, TIME_SCALE_MAX, 1),
    wirePermittivity: clamp(values.wirePermittivity, 1, 20,
      DEFAULT_EFFECTIVE_PERMITTIVITY),
    wireAreaMm2: clamp(values.wireAreaMm2, 0.05, 20, 1),
    electronDensityLayer: values.electronDensityLayer !== false,
    electronFlowLayer: values.electronFlowLayer !== false,
    flowView: values.flowView === 'carrier' ? 'carrier' : 'signal',
    electronChargeColorLayer: values.electronChargeColorLayer !== false,
    particleSizeScale: clamp(values.particleSizeScale,
      MIN_PARTICLE_SIZE_SCALE, MAX_PARTICLE_SIZE_SCALE, DEFAULT_PARTICLE_SIZE_SCALE),
    componentExteriors: values.componentExteriors !== false,
    magneticField: values.magneticField !== false,
    temperatureLayer: Boolean(values.temperatureLayer),
    ambientC: clamp(values.ambientC, -40, 100, 22),
  };
}

let doc = createDefaultCircuit();
doc.title = 'Starter circuit';
let visualSettings = readVisualSettings();
let thermalState = createThermalState(visualSettings.ambientC);
let scene, schematic, pcbView, pcb3DView, cnc, cncDesigner, optical, analysis, engineState = null;
let activeTab = 'preview';
const contextToolbar = createContextToolbar($('contextToolbar'), $('circuitToolbar'));
const additionalViews = { planning: 'Project planning', documentation: 'Documentation', plotter: 'Plotter Scribble', mechanical: 'Mechanical simulation', engineering: 'Engineering CAD',
  model: '3D Modeling', assembly: '3D Assembly Core', aero: 'Aerodynamics', liquidity: 'Liquidity', heat: 'Heat dissipation', project: 'Project files', chat: 'Project Chat', browser: 'Browser' };
let plotterStudio;
let mechanicalStudio, modelStudio, loadingModel, projectStudio, planningStudio, accountStudio, engineeringStudio, loadingEngineering, engineeringDraft, browserStudio;
let documentationStudio, documentationDraft, captureRequest;
let phoneAccess, workflow;
let modelDraft;
let assemblyStudio, loadingAssembly, assemblyDraft;
const physicsLabs = new Map(), labLoads = new Map();
let labDrafts = {};
let pcbSelectedId = null;
let pcb3DNeedsUpdate = false;
let pcbSelectedTraceId = null;
let pcbSelectedFeature = null;
let pcbViewMode = '2d';
const pcbPresentation = { bareBoard: false, showIsolation: false };
let unsubscribePreview = null;
let unsubscribeSimulation = null, unsubscribeObserving = null;
const remotePreview = previewOnly && Boolean(window.previewSync?.onSimulation);
let previewObserving = false, previewRevision = 0, lastPreviewFrame = -Infinity;
let placing = null, selection = null, wireStart = null, drag = null;
let placementPreview = null;
let microscopeTargetWireId = null;
let running = true, lastFrame = performance.now(), frameId = 0;
const modelClock = createModelClock({ targetWallStepsPerSecond: 120,
  maxStepSeconds: LIVE_MAX_STEP_SECONDS, maxStepsPerFrame: 400, maxWallDeltaSeconds: 0.25 });
let solverStepLimit = LIVE_MAX_STEP_SECONDS;
let lastCircuitChangeTime = 0;
let wireResistance = new Map();
let idCounter = 1;
const undoStack = [], redoStack = [];
const freshId = (prefix) => `${prefix}-${Date.now().toString(36)}-${idCounter++}`;
let simulationControl;
const liveControls = createSimulationControls($('simulationControl'), {
  preview(id, key, value) {
    if (value === undefined && simulationControl?.id !== id) return;
    simulationControl = value === undefined ? null : { id, key, value };
    analyzeSnapshot();
  },
  commit(id, key, value) {
    const part = doc.components.find((component) => component.id === id);
    if (!part) return;
    if (simulationControl?.id === id) simulationControl = null;
    if (part.params[key] === value) { analyzeSnapshot(); return; }
    commit(() => { part.params[key] = value; }, { resetState: false });
  },
});

function simulationDocument() {
  if (!simulationControl) return doc;
  const { id, key, value } = simulationControl;
  return { ...doc, components: doc.components.map((part) =>
    part.id === id ? { ...part, params: { ...part.params, [key]: value } } : part) };
}

function syncVisualControls() {
  $('timeScale').value = String(Math.round(sliderFromTimeScale(visualSettings.timeScale)));
  $('timeScaleValue').textContent = formatTimeScale(visualSettings.timeScale);
  $('wirePermittivity').value = visualSettings.wirePermittivity.toFixed(2);
  $('wireArea').value = String(visualSettings.wireAreaMm2);
  $('electronDensityLayer').checked = visualSettings.electronDensityLayer;
  $('electronFlowLayer').checked = visualSettings.electronFlowLayer;
  $('flowView').value = visualSettings.flowView;
  $('electronChargeColorLayer').checked = visualSettings.electronChargeColorLayer;
  $('particleSizeScale').value = String(visualSettings.particleSizeScale);
  $('particleSizeScaleValue').textContent = formatParticleSizeScale(visualSettings.particleSizeScale);
  $('componentExteriors').checked = visualSettings.componentExteriors;
  $('magneticField').checked = visualSettings.magneticField;
  $('temperatureLayer').checked = visualSettings.temperatureLayer;
  $('stageModeLabel').textContent = visualSettings.magneticField
    ? visualSettings.temperatureLayer ? '3D FIELD + TEMPERATURE' : '3D MAGNETIC FIELD'
    : visualSettings.temperatureLayer ? '3D TEMPERATURE PREVIEW' : '3D PHYSICS PREVIEW';
  $('ambientTemp').value = String(visualSettings.ambientC);
  document.querySelector('.thermal-legend span').textContent = `${visualSettings.ambientC} °C`;
}

const boardSizeText = (value) => `${Number(value.toFixed(1))} cm`;
function syncBoardControls() {
  const minimum = minimumBoardSizeForDocument(doc);
  const extent = boardExtentForDocument(doc);
  for (const [dimension, actual, standardMax] of [
    ['Width', extent.maxX - extent.minX, 80],
    ['Height', extent.maxY - extent.minY, 50],
  ]) {
    const key = dimension.toLowerCase();
    const input = $(`board${dimension}`);
    input.min = String(Math.max(MIN_BOARD_SIZE[key], minimum[key]));
    input.max = String(Math.max(standardMax, actual));
    input.value = String(actual);
    $(`board${dimension}Value`).textContent = boardSizeText(actual);
  }
}

function commitBoardSize() {
  const minimum = minimumBoardSizeForDocument(doc);
  const requested = normalizeBoardSize({
    width: Number($('boardWidth').value),
    height: Number($('boardHeight').value),
  });
  const boardSize = {
    width: Math.min(MAX_BOARD_SIZE.width, Math.max(minimum.width, requested.width)),
    height: Math.min(MAX_BOARD_SIZE.height, Math.max(minimum.height, requested.height)),
  };
  commit(() => { doc.boardSize = boardSize; }, { resetState: false });
  syncBoardControls();
  status(`Workspace ${boardSize.width} × ${boardSize.height} cm`);
}

function publishPreview() {
  if (previewOnly) return;
  window.previewSync?.publish({ ...copy(doc), previewSettings: { ...visualSettings },
    previewRevision: ++previewRevision });
  publishSimulationFrame(true);
}

function publishSimulationFrame(force = false) {
  const now = performance.now();
  if (!previewObserving || !analysis || (!force && now - lastPreviewFrame < 33)) return;
  lastPreviewFrame = now;
  const { state, ...measurements } = analysis;
  window.previewSync?.publishSimulation({
    revision: previewRevision,
    analysis: { ...measurements, state: { time: state.time, capacitorVoltages: state.capacitorVoltages } },
    motion: scene.getMotionSnapshot(),
    thermal: thermalState,
  });
}

function updateTemperatureReadouts() {
  const temperatures = Object.values(thermalState?.components || {})
    .map((value) => Number(value.temperatureC)).filter(Number.isFinite);
  const hottest = Math.max(visualSettings.ambientC, ...temperatures);
  $('hottestValue').textContent = `${hottest.toFixed(1)} °C`;
  const selected = selectedPart();
  const selectedValue = $('selectedTemperature');
  if (selectedValue) {
    const temperature = thermalState?.components?.[selected?.id]?.temperatureC;
    selectedValue.textContent = `${(Number.isFinite(temperature)
      ? temperature : visualSettings.ambientC).toFixed(1)} °C`;
  }
}

function magneticFieldText(tesla) {
  if (!Number.isFinite(tesla)) return '—';
  const value = Math.abs(tesla);
  if (value < 1e-12) return '0 µT';
  if (value >= 1) return `${value.toFixed(2)} T`;
  if (value >= 1e-3) return `${(value * 1e3).toFixed(2)} mT`;
  if (value >= 1e-6) return `${(value * 1e6).toFixed(2)} µT`;
  return `${(value * 1e9).toFixed(2)} nT`;
}

function updateMagneticReadouts() {
  const summary = scene?.getMagneticFieldSummary?.();
  const sourceCount = summary?.activeSources ?? 0;
  const omitted = summary?.truncatedSources ?? 0;
  $('magneticSourcesValue').textContent = `${sourceCount}${omitted ? '+' : ''}`;
  $('magneticSourcesValue').title = omitted
    ? `${omitted} additional conductor segments omitted from the field estimate` : '';
  $('magneticStrengthValue').textContent = visualSettings.magneticField
    ? magneticFieldText(summary?.peakTesla) : 'OFF';
}

function applyVisualSettings(next, { publish = true } = {}) {
  const previous = visualSettings;
  visualSettings = normalizeVisualSettings({ ...previous, ...next });
  if (previous.ambientC !== visualSettings.ambientC) {
    thermalState = { ...thermalState, ambientC: visualSettings.ambientC };
  }
  if (scene) {
    scene.setWireCrossSectionMm2?.(visualSettings.wireAreaMm2);
    scene.setElectronDensityEnabled?.(visualSettings.electronDensityLayer);
    scene.setElectronFlowEnabled?.(visualSettings.electronFlowLayer);
    scene.setFlowView(visualSettings.flowView, visualSettings.wirePermittivity);
    scene.setElectronChargeColorEnabled?.(visualSettings.electronChargeColorLayer);
    scene.setParticleSizeScale?.(visualSettings.particleSizeScale);
    scene.setThermal?.(thermalState, visualSettings.temperatureLayer);
    scene.setRealisticComponentsEnabled?.(visualSettings.componentExteriors);
    scene.setMagneticFieldEnabled?.(visualSettings.magneticField);
  }
  syncVisualControls();
  if (previous.wireAreaMm2 !== visualSettings.wireAreaMm2 && scene) {
    updateWireResistance();
    analyzeSnapshot();
  }
  updateElectronFlowReadout();
  if (previous.wirePermittivity !== visualSettings.wirePermittivity ||
    previous.wireAreaMm2 !== visualSettings.wireAreaMm2) {
    updateSignalDelayReadout();
    updateElectronReadouts();
    if (selection?.kind === 'wire') inspector();
  }
  updateMagneticReadouts();
  updateTemperatureReadouts();
  try { localStorage.setItem('electron-field-visual-settings', JSON.stringify(visualSettings)); }
  catch { /* Session settings still work without storage. */ }
  if (publish) publishPreview();
}

function status(message, error = false) {
  $('statusText').textContent = message;
  document.querySelector('.statusbar').classList.toggle('is-error', error);
}
window.citadelaStartup?.onMaintenance?.((message) => status(message));

function hint(message) { $('hintText').textContent = message; }

function activeEditor() { return activeTab === 'schematic' && schematic ? schematic : scene; }
function forEachView(callback) {
  if (scene) callback(scene);
  if (schematic) callback(schematic);
}
function sharedSelection(value) { forEachView((view) => view.setSelection(value)); }
function sharedWirePreview(from, to) { forEachView((view) => view.setWirePreview(from, to)); }

function selectPcb(value, fromView = false) {
  pcbSelectedId = value?.kind === 'component' ? value.componentId : null;
  pcbSelectedTraceId = value?.kind === 'trace' ? value.traceId : null;
  pcbSelectedFeature = value?.kind === 'feature' ? {
    featureKind: value.featureKind, featureId: value.featureId } : null;
  if (!fromView) pcbView?.setSelection?.(value);
  inspector();
  updateButtons();
}

function setPcbViewMode(mode) {
  pcbViewMode = mode === '3d' ? '3d' : '2d';
  document.querySelector('.stage').dataset.pcbView = pcbViewMode;
  for (const [id, value] of [['pcbView2d', '2d'], ['pcbView3d', '3d']]) {
    $(id)?.classList.toggle('is-active', pcbViewMode === value);
    $(id)?.setAttribute('aria-pressed', String(pcbViewMode === value));
  }
  if (pcbViewMode === '3d') {
    if (pcb3DNeedsUpdate) { pcb3DView?.update(); pcb3DNeedsUpdate = false; }
    pcb3DView?.resize();
    pcb3DView?.render();
  } else pcbView?.update();
}

function togglePcbPresentation(button, key) {
  const enabled = !pcbPresentation[key];
  pcbPresentation[key] = enabled;
  button.setAttribute('aria-pressed', String(enabled));
  pcbView?.setPresentation(pcbPresentation);
  pcb3DView?.setPresentation(pcbPresentation);
}

function updateSelectedTraceIsolation() {
  const trace = doc.pcb?.traces?.find((item) => item.id === pcbSelectedTraceId);
  const fixed = doc.pcb?.options?.fixedTraceIsolation;
  const input = $('pcbSelectedIsolation');
  $('pcbSelectedIsolationField').hidden = !trace || fixed;
  $('pcbIsolationHint').hidden = Boolean(trace) && !fixed;
  $('pcbIsolationHint').textContent = fixed ? 'Applies to all traces on both copper layers.' : 'Select a trace to set its isolation.';
  $('pcbIsolationWidthLabel').textContent = fixed ? 'Fixed trace isolation' : 'Default trace isolation';
  input.disabled = !trace || fixed;
  input.value = trace?.isolation ?? '';
  $('pcbSelectedIsolationLabel').textContent = trace ? `Trace ${trace.id} isolation` : 'Trace isolation';
}

const ideSimulationVisible = () => activeTab === 'ide' && document.querySelector('.stage').dataset.ideView === 'simulation';
function switchView(next) {
  if (workflow && !workflow.allows(next)) { status('The host has blocked access to this tab.', true); return; }
  if (previewOnly || !['preview', 'schematic', 'pcb', 'ide', 'designer', 'cnc', 'optical', ...Object.keys(additionalViews)].includes(next)) return;
  if (captureRequest && next !== captureRequest.view) finishDocumentCapture(false, false);
  if (!['preview', 'schematic'].includes(next)) cancelPendingAction();
  activeTab = next;
  workflow?.viewChanged();
  forEachView((view) => view.setPlacementPreview?.(null));
  $('inspectElectrons').setAttribute('aria-expanded', String(next === 'preview' &&
    !$('electronMicroscopePanel').hidden));
  workspaceMotion.changeView(next);
  document.querySelector('.stage').dataset.view = next;
  for (const [id, name] of [['previewTab', 'preview'], ['schematicTab', 'schematic'],
    ['pcbTab', 'pcb'], ['ideTab', 'ide'], ['cncDesignerTab', 'designer'], ['cncTab', 'cnc'], ['opticalTab', 'optical'],
    ...Object.keys(additionalViews).map((name) => [`${name}Tab`, name])]) {
    if (name === 'browser') continue;
    const active = next === name;
    $(id).classList.toggle('is-active', active);
    $(id).setAttribute('aria-selected', String(active));
  }
  $('pcbToolbar').hidden = next !== 'pcb';
  $('cncDesignerToolbar').hidden = next !== 'designer';
  if (next !== 'pcb' && next !== 'cnc') pcbView?.showSidebar('properties');
  cnc?.setVisible(next === 'cnc');
  cncDesigner?.setVisible(next === 'designer');
  optical?.setVisible(next === 'optical');
  ide?.setVisible(next === 'ide');
  for (const name of Object.keys(additionalViews)) $(`${name}Viewport`).hidden = next !== name;
  document.querySelector('.topbar').dataset.workspace = next;
  if (next !== 'model' && next !== 'aero') modelStudio?.hide();
  if (next !== 'assembly') assemblyStudio?.hide();
  if (next !== 'engineering') engineeringStudio?.hide();
  if (next !== 'browser') browserStudio?.hide();
  for (const [view, lab] of physicsLabs) if (view !== next) lab.hide();
  if (Object.hasOwn(additionalViews, next)) showStudio(next);
  contextToolbar.show(next);
  document.querySelector('.toolbar-hint').textContent = next === 'pcb'
    ? 'Drag footprints · draw or resize the board' : next === 'optical' ? 'Camera and aligned G54 workspace' : next === 'cnc'
      ? 'Drag to orbit · scroll to zoom' : next === 'designer' ? 'Stock origin at lower left' : 'Drag to move · click pins to wire';
  $('resetView').setAttribute('aria-label', next === 'pcb' ? 'Fit PCB board'
    : next === 'schematic' ? 'Reset schematic view' : next === 'cnc' ? 'Fit toolpath'
    : next === 'designer' ? 'Fit design stock' : next === 'optical' ? 'Fit inspection workspace' : 'Reset 3D camera');
  $('resetView').title = $('resetView').getAttribute('aria-label');
  if (next === 'preview') scene.resize();
  if (next === 'pcb') {
    pcbView?.update();
    if (pcbViewMode === '3d') {
      if (pcb3DNeedsUpdate) { pcb3DView?.update(); pcb3DNeedsUpdate = false; }
      pcb3DView?.resize();
    }
  }
  inspector();
  updateButtons();
  status(next === 'preview' ? '3D physics preview' : next === 'schematic'
    ? 'Schematic editor' : next === 'cnc' ? 'CNC simulation' : next === 'designer' ? 'CNC Designer'
      : next === 'optical' ? 'Optical mill inspection' : next === 'ide' ? 'Citadela IDE' : additionalViews[next] ?? 'PCB placement');
  phoneAccess?.sync(true);
}

const modelStorageKey = solidWorkspaceStorage;
function storedStudio(key) {
  try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
}

function getProjectStudio() {
  if (projectStudio) return projectStudio;
  const json = (value) => JSON.stringify(value ?? null, null, 2);
  const keys = { plan: 'planning/board.json', documentation: 'documentation/document.json', circuit: 'circuits/schematic.json', board: 'pcb/board.json', simulation: 'simulation/3d-view.json',
    ide: 'ide/settings.json', cpp: 'ide/Sketch.ino', py: 'ide/main.py', gears: 'mechanical/gear-train.json',
    plotter: 'plotter/paper.json', engineering: 'engineering/model.cieng', model: 'modeling/solids.json', aero: 'aerodynamics/wind-tunnel.json', design: 'cnc/design.json',
    assembly: assemblyFile, liquidity: 'liquidity/settings.json', heat: 'thermal/settings.json', job: 'cnc/program.json', gcode: 'cnc/program.nc' };
  projectStudio = createProjectStudio($('projectViewport'), {
    accounts: getAccounts(),
    beforeReplace() {
      if (workflowGuest) throw new Error('Open other projects in a separate Citadela window.');
      return workflow?.stop();
    },
    title: () => doc.title || 'Citadela Project',
    preview: collectDocumentationSource,
    openWorkspace: switchView,
    async sendToDocument(source) {
      try {
        const items = await collectDocumentationSource(source, { preview: true });
        if (!items.length) throw new Error('There is nothing to add from this workspace yet.');
        switchView('documentation'); documentationStudio.append(items);
      } catch (error) { status(error.message, true); }
    },
    capture() {
      const { pcb, ...circuit } = doc;
      const { source, pythonSource, ...ideData } = ide?.snapshot() ?? {};
      const { bodies, air } = modelStudio?.portable() ?? modelDraft ?? storedStudio(modelStorageKey) ?? {};
      const job = cnc?.snapshot();
      return { [keys.plan]: json(planningStudio?.snapshot() ?? storedStudio(planningStorage)),
        [keys.documentation]: json(documentationStudio?.snapshot() ?? normalizeDocumentation(documentationDraft)),
        [keys.circuit]: json(circuit), [keys.board]: json(pcb), [keys.simulation]: json(visualSettings),
        [keys.ide]: json(ideData), [keys.cpp]: source ?? '', [keys.py]: pythonSource ?? '',
        [keys.gears]: json(mechanicalStudio?.snapshot() ?? storedStudio('citadela-mechanical-v1')),
        [keys.plotter]: json(plotterStudio?.snapshot() ?? storedStudio(plotterStorage)),
        [keys.engineering]: json(engineeringStudio?.snapshot() ?? engineeringDraft ?? storedStudio(engineeringStorage)),
        [keys.model]: json(bodies ?? []), [keys.aero]: json(air), [keys.design]: json(cncDesigner?.snapshot()),
        [keys.assembly]: json(assemblyStudio?.snapshot() ?? (assemblyDraft === undefined ? storedStudio(assemblyStorage) : assemblyDraft)),
        [keys.liquidity]: json(physicsLabs.get('liquidity')?.snapshot() ?? labDrafts.liquidity),
        [keys.heat]: json(physicsLabs.get('heat')?.snapshot() ?? labDrafts.heat),
        ...(job && { [keys.job]: json({ file: job.file, start: job.start }), [keys.gcode]: job.text }) };
    },
    restore({ title, files }, changed) {
      const parse = (key) => files[key] ? JSON.parse(strFromU8(files[key])) : null;
      const needs = (...fields) => !changed || fields.some((field) => changed.has(keys[field]));
      const job = needs('job', 'gcode') ? cnc?.prepareProject(files[keys.gcode] ? { ...parse(keys.job), text: strFromU8(files[keys.gcode]) } : null) : undefined;
      if (needs('circuit', 'board')) {
        if (!files[keys.circuit]) throw new Error('Project is missing its schematic.');
        const circuit = validate({ ...parse(keys.circuit), pcb: parse(keys.board) ?? undefined });
        circuit.title ||= title;
        if (needs('circuit')) {
          for (const part of doc.components) espFirmwareBench?.stop(part.id);
          unoFleet.clear(); undoStack.length = 0; redoStack.length = 0;
          cancelPendingAction(); restore(circuit);
        } else { doc.pcb = circuit.pcb; pcbView?.update(); pcb3DView?.update(); }
      }
      if (needs('simulation')) applyVisualSettings(normalizeVisualSettings(parse(keys.simulation)));
      if (needs('documentation')) {
        documentationDraft = parse(keys.documentation);
        documentationStudio?.load(documentationDraft);
      }
      if (needs('plan')) {
        const plan = normalizePlanning(parse(keys.plan));
        if (planningStudio) planningStudio.load(plan);
        else try { localStorage.setItem(planningStorage, json(plan)); } catch {}
      }
      if (needs('design')) cncDesigner?.loadProject(parse(keys.design));
      if (needs('job', 'gcode')) cnc?.loadProject(job);
      if (needs('ide', 'cpp', 'py')) ide?.loadSketches({ ...parse(keys.ide),
        ...(files[keys.cpp] && { source: strFromU8(files[keys.cpp]) }),
        ...(files[keys.py] && { pythonSource: strFromU8(files[keys.py]) }) });
      if (needs('gears')) getMechanicalStudio().load(parse(keys.gears));
      if (needs('plotter')) {
        const plotter = parse(keys.plotter);
        if (plotterStudio) plotterStudio.load(plotter);
        else try { localStorage.setItem(plotterStorage, json(plotter)); } catch {}
      }
      if (needs('engineering')) {
        const raw = parse(keys.engineering);
        engineeringDraft = raw ? normalizeEngineering(raw) : null;
        if (engineeringStudio) engineeringStudio.load(engineeringDraft);
        else try { localStorage.setItem(engineeringStorage, json(engineeringDraft)); } catch {}
      }
      if (needs('model', 'aero')) {
        modelDraft = { bodies: parse(keys.model), air: parse(keys.aero) };
        if (modelStudio) modelStudio.load(modelDraft);
        else void writeSolidWorkspace(modelDraft).catch(() => {});
        if (needs('model')) physicsLabs.get(activeTab)?.refreshModel();
      }
      if (needs('assembly')) {
        assemblyDraft = parse(keys.assembly);
        assemblyStudio?.load(assemblyDraft);
      }
      if (needs('liquidity')) { labDrafts.liquidity = parse(keys.liquidity); physicsLabs.get('liquidity')?.load(labDrafts.liquidity); }
      if (needs('heat')) { labDrafts.heat = parse(keys.heat); physicsLabs.get('heat')?.load(labDrafts.heat); }
      return Object.values(keys);
    },
  });
  return projectStudio;
}

function getAccounts() {
  return accountStudio ??= createAccountsStudio($('accountsDialog'), $('accountsButton'));
}
function getMechanicalStudio() {
  return mechanicalStudio ??= createMechanicalStudio($('mechanicalViewport'), (gears) => {
    if (!cncDesigner) throw new Error('Open the desktop CNC Designer before transferring gears.');
    cncDesigner.importGears(gears);
    switchView('designer');
  }, async (gears) => {
    const modeling = await getModelStudio();
    modeling.addAssets(gears);
    switchView('model');
    status(`${gears.length} ${gears.length === 1 ? 'gear' : 'gears'} added to 3D Modeling`);
  });
}
function getModelStudio() {
  if (modelStudio) return Promise.resolve(modelStudio);
  loadingModel ??= Promise.all([import('./modelStudio.js'), readSolidWorkspace().catch(() => null)]).then(([{ createModelStudio }, saved]) => {
    modelStudio = createModelStudio($('modelViewport'), $('aeroViewport'), downloadFile, registerGlow, modelDraft ?? saved, async () => {
      const machine = assemblyStudio?.snapshot() ?? (assemblyDraft === undefined ? storedStudio(assemblyStorage) : assemblyDraft);
      const cad = engineeringStudio?.snapshot() ?? engineeringDraft ?? storedStudio(engineeringStorage);
      if (!machine?.fan || !cad || !window.engineeringCAD) throw new Error('Open a project with an assembled fan and an Engineering casing.');
      const { assembledFanTunnel } = await import('./fanTunnel.js');
      return assembledFanTunnel(machine, await window.engineeringCAD.run(cad, 'build'));
    });
    return modelStudio;
  }).catch((error) => { loadingModel = null; throw error; });
  return loadingModel;
}
function getPhysicalLab(view) {
  if (physicsLabs.has(view)) return Promise.resolve(physicsLabs.get(view));
  if (!labLoads.has(view)) labLoads.set(view, import('./physicalLabStudio.js').then(({ createPhysicalLab }) => {
    const lab = createPhysicalLab($(`${view}Viewport`), view, {
      list: async () => (await getModelStudio()).simulationModels(),
      geometry: async (id) => (await getModelStudio()).simulationMesh(id),
      open: () => switchView('model'),
    });
    physicsLabs.set(view, lab); lab.load(labDrafts[view]); return lab;
  }).catch((error) => { labLoads.delete(view); throw error; }));
  return labLoads.get(view);
}

function getEngineeringStudio() {
  if (engineeringStudio) return Promise.resolve(engineeringStudio);
  loadingEngineering ??= import('./engineeringStudio.js').then(({ createEngineeringStudio }) => {
    engineeringStudio = createEngineeringStudio($('engineeringViewport'), engineeringDraft, (profile, name) => {
      if (!cncDesigner) throw new Error('Open the desktop CNC Designer before transferring a profile.');
      cncDesigner.importEngineeringProfile(profile, name);
      switchView('designer');
    }, () => doc);
    return engineeringStudio;
  }).catch((error) => { loadingEngineering = null; throw error; });
  return loadingEngineering;
}

function getAssemblyStudio() {
  if (assemblyStudio) return Promise.resolve(assemblyStudio);
  loadingAssembly ??= import('./assemblyStudio.js').then(({ createAssemblyStudio }) => {
    assemblyStudio = createAssemblyStudio($('assemblyViewport'), {
      circuit: () => doc,
      mechanical: () => getMechanicalStudio().snapshot(),
      model: getModelStudio,
      engineering: () => engineeringStudio?.snapshot() ?? engineeringDraft ?? storedStudio(engineeringStorage) ?? engineeringExample(),
      exact: window.engineeringCAD ? (model) => window.engineeringCAD.run(model, 'build') : null,
      sketch: () => ide?.snapshot(),
      compile: window.citadelaIde?.command ? (fqbn, source) => window.citadelaIde.command('compile', { fqbn, source }) : null,
      openFanFlow: async (rpm) => {
        const studio = await getModelStudio();
        await studio.setFanFlow(rpm);
        switchView('aero');
      },
    });
    assemblyStudio.load(assemblyDraft === undefined ? storedStudio(assemblyStorage) : assemblyDraft);
    return assemblyStudio;
  }).catch((error) => { loadingAssembly = null; throw error; });
  return loadingAssembly;
}

async function documentationMediaFor(view, preview) {
  if (view === 'liquidity' || view === 'heat') return physicsLabs.get(view)?.capture() ?? null;
  if (view === 'assembly') {
    const saved = assemblyStudio?.snapshot() ?? (assemblyDraft === undefined ? storedStudio(assemblyStorage) : assemblyDraft);
    return saved?.parts?.length ? (await getAssemblyStudio()).capture() : null;
  }
  if (view === 'model' || view === 'aero') {
    const saved = modelStudio?.snapshot() ?? modelDraft ?? await readSolidWorkspace().catch(() => null);
    if (preview && !saved?.bodies?.length) return null;
    const studio = await getModelStudio();
    return studio.capture(view);
  }
  if (view === 'engineering') {
    if (preview && !engineeringStudio && !engineeringDraft && !storedStudio(engineeringStorage)) return null;
    const studio = await getEngineeringStudio();
    return studio.capture();
  }
  if (view === 'preview' && scene && doc.components.length) {
    const { renderer, canvas, camera, scene: world } = scene;
    if (canvas.width > 40 && canvas.height > 40 && activeTab === 'preview') {
      renderer.render(world, camera);
      return grabCanvas(canvas);
    }
    // Hidden viewports can have a 1px drawing buffer. Frame the circuit independently
    // so the Project preview works before its 3D workspace has been opened.
    const x = doc.components.map((part) => part.x), y = doc.components.map((part) => part.y);
    const left = Math.min(...x), right = Math.max(...x), bottom = Math.min(...y), top = Math.max(...y);
    const centerX = (left + right) / 2, centerY = (bottom + top) / 2;
    const distance = Math.max(10, (top - bottom) * 1.65 + 6, (right - left) * 1.12 + 6);
    const frame = camera.clone(), ratio = renderer.getPixelRatio();
    const old = [canvas.width / ratio, canvas.height / ratio];
    frame.aspect = 840 / 525;
    frame.position.set(centerX + distance * .25, centerY - distance * .36, distance);
    frame.lookAt(centerX, centerY, 0); frame.updateProjectionMatrix();
    try {
      renderer.setSize(840, 525, false);
      renderer.render(world, frame);
      return grabCanvas(canvas);
    } finally { renderer.setSize(...old, false); }
  }
  return null;
}

function collectDocumentationSource(source, options) {
  return collectWorkspace(source, {
    circuit: doc, schematic, files: options?.files ?? getProjectStudio().contents(), browser: browserStudio?.links() ?? [],
    capture3d: documentationMediaFor,
  }, options);
}

function finishDocumentCapture(capture, returnToDocument = true) {
  const request = captureRequest;
  if (!request) return;
  captureRequest = undefined;
  $('docCaptureBar').hidden = true;
  if (!capture) {
    request.resolve([]);
    if (returnToDocument) switchView('documentation');
    return;
  }
  void collectDocumentationSource(request.view).then((items) => {
    if (!items.length) throw new Error('There is no image to capture from this workspace.');
    request.resolve(items);
  }).catch(request.reject).finally(() => { if (activeTab === request.view) switchView('documentation'); });
}

async function importDocumentationSource(source) {
  const origin = docSources[source];
  if (!origin?.view) {
    const items = await collectDocumentationSource(source);
    if (!items.length) throw new Error('There is nothing to import from ' + (origin?.label || source) + '.');
    return items;
  }
  switchView(source);
  if (source === 'engineering') (await getEngineeringStudio()).openCaptureView();
  else if (source === 'assembly') await getAssemblyStudio();
  else await getModelStudio();
  if (activeTab !== source) return [];
  $('docCaptureBar').hidden = false;
  return new Promise((resolve, reject) => { captureRequest = { view: source, resolve, reject }; });
}

function showStudio(view) {
  if (view === 'assembly') void getAssemblyStudio().then((studio) => {
    if (activeTab === view) { studio.show(); contextToolbar.show(view); phoneAccess?.sync(true); }
  }).catch((error) => status(error.message, true));
  if (view === 'liquidity' || view === 'heat') void getPhysicalLab(view).then((lab) => {
    if (activeTab === view) { lab.show(); contextToolbar.show(view); phoneAccess?.sync(true); }
  }).catch((error) => status(error.message, true));
  if (view === 'browser') {
    browserStudio.show();
  }
  if (view === 'planning') {
    planningStudio ??= createPlanningStudio($('planningViewport'), storedStudio(planningStorage), switchView, window.planningReminders?.sync);
    planningStudio.show();
  }
  if (view === 'documentation') {
    if (!documentationStudio) {
      documentationStudio = createDocumentationStudio($('documentationViewport'), {
        projectTitle: () => doc.title, pickSource: importDocumentationSource, registerGlow,
        async generate(prompt, report) {
          if (workflowGuest) { report('Waiting for host approval…'); await authorizeWorkflowAI('documentation', prompt); }
          return draftProjectDocumentation(window.documentationAI, getProjectStudio().contents(), prompt, report);
        },
      });
      documentationStudio.load(documentationDraft);
    }
    documentationStudio.show();
  }
  if (view === 'plotter') plotterStudio ??= createPlotterStudio($('plotterViewport'), {
    circuit: () => doc, validate, workSystem: () => cnc?.activeWorkSystem(),
    preview: (job) => {
      if (!cnc) throw new Error('The CNC workspace is available in the desktop app.');
      cnc.previewDesign(job);
    },
  });
  if (view === 'project') getProjectStudio().show();
  if (view === 'mechanical') getMechanicalStudio().refresh();
  if (view === 'engineering') {
    if (engineeringStudio) engineeringStudio.show();
    else void getEngineeringStudio().then((studio) => {
      if (activeTab === 'engineering') { studio.show(); contextToolbar.show(activeTab); }
    }).catch((error) => status(error.message, true));
  }
  if (view === 'model' || view === 'aero') {
    if (modelStudio) modelStudio.show();
    else void getModelStudio().then((studio) => {
      if (activeTab === 'model' || activeTab === 'aero') { studio.show(); contextToolbar.show(activeTab); }
    }).catch((error) => status(error.message, true));
  }
}

async function receiveBrowserContent({ kind, destination, bytes, type, name, text, title }) {
  try {
    if (kind === 'image') {
      const image = new File([bytes], name, { type });
      switch (destination) {
        case 'planning': switchView('planning'); await planningStudio.importImage(image); break;
        case 'designer': switchView('designer'); await cncDesigner.importImage(image); break;
        case 'plotter': switchView('plotter'); await plotterStudio.importImage(image); break;
        case 'documentation': {
          const data = await mediaData(image);
          switchView('documentation'); documentationStudio.append({ kind: 'image', data, title: name, source: 'Browser' }); break;
        }
        case 'project': {
          const file = new File([image], `${crypto.randomUUID().slice(0, 8)}-${name}`, { type });
          await getProjectStudio().addSourceFiles('attachments/browser', [file]); switchView('project'); break;
        }
      }
      return;
    }
    if (kind !== 'text' || !text?.trim()) return;
    switch (destination) {
      case 'ide': switchView('ide'); ide.insertText(text); break;
      case 'planning': switchView('planning'); planningStudio.addText(text, title); break;
      case 'plotter': switchView('plotter'); plotterStudio.placeText(text); break;
      case 'designer': switchView('designer'); cncDesigner.placeText(text); break;
      case 'pcb': switchView('pcb'); pcbView.placeText(text); break;
      case 'documentation':
        switchView('documentation'); documentationStudio.append({ kind: 'text', title, text, source: 'Browser' }); break;
      case 'project': {
        const file = new File([text], `Web selection-${crypto.randomUUID().slice(0, 8)}.txt`, { type: 'text/plain' });
        await getProjectStudio().addSourceFiles('attachments/browser', [file]); switchView('project'); break;
      }
    }
  } catch (error) { status(error.message, true); }
}

async function openDownloadedModel(file, destination) {
  try {
    const step = /\.(?:step|stp)$/i.test(file.name);
    if (destination === 'engineering' && step) {
      const studio = await getEngineeringStudio();
      await studio.importStep(file); switchView('engineering'); return;
    }
    if (destination === 'engineering' && /\.cieng$/i.test(file.name)) {
      const data = normalizeEngineering(JSON.parse(await file.text()));
      if (!window.confirm('Open this file in Engineering and replace the current Engineering model?')) return;
      (await getEngineeringStudio()).load(data); switchView('engineering'); return;
    }
    const { readSolidFiles, readStepMeshes } = await import('./solidImport.js');
    if (step) {
      const assets = await readStepMeshes(file, window.engineeringCAD);
      (await getModelStudio()).addAssets(assets); switchView('model'); return;
    }
    const asset = await readSolidFiles([file]);
    if (destination === 'engineering') {
      (await getEngineeringStudio()).addReference(asset); switchView('engineering'); return;
    }
    (await getModelStudio()).importAsset(asset); switchView('model');
  } catch (error) { status(error.message, true); }
}

function rendererStatus() {
  const gl = scene.renderer.getContext();
  const debug = gl.getExtension('WEBGL_debug_renderer_info');
  const name = debug ? String(gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) || '') : '';
  const status = $('densityStatus');
  status.dataset.renderer = name;
  status.title = name || 'WebGL 2 renderer';
  const adapter = name.match(/(?:NVIDIA |AMD )?(?:GeForce |Radeon )[^,()]*?(?= Direct3D| D3D|,|\)|$)/i)?.[0];
  status.textContent = /swiftshader|llvmpipe|software|microsoft basic render/i.test(name)
    ? 'SOFTWARE WEBGL RENDERER' : adapter || 'GPU ELECTRON SCATTERING';
}

function updateInteractionState() {
  document.querySelectorAll('.palette-item').forEach((button) => {
    const active = palettePartIsActive(button.dataset.type);
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-pressed', String(active));
  });
  for (const surface of [viewport, $('schematicViewport')]) {
    surface.classList.toggle('is-placing', Boolean(placing));
    surface.classList.toggle('is-wiring', Boolean(wireStart));
    surface.classList.remove('is-moving', 'is-dragging');
  }
  if (placing) hint(`Click canvas to place ${placementLabel(placing)} · Esc to cancel`);
  else if (wireStart) hint('Click the destination pin · Esc to cancel');
  else hint('Drag to move · click pins to connect');
}

function cancelPendingAction() {
  placing = null;
  placementPreview = null;
  forEachView((view) => view.setPlacementPreview?.(null));
  wireStart = null;
  sharedWirePreview(null, null);
  sharedSelection(selection);
  updateInteractionState();
}

function templateForPlacement(key) {
  if (typeof key !== 'string' || !key.startsWith('template:')) return null;
  return customPartTemplates.find((item) => item.id === key.slice(9)) ?? null;
}

function placementLabel(key) {
  return placementPreset(key)?.part.model || templateForPlacement(key)?.name ||
    getComponentDefinition(key)?.label || key;
}

function placementPreset(key) {
  const mosfet = key?.startsWith('mosfet:') && getMosfetModel(key.slice(7));
  if (mosfet) return { part: mosfet, type: mosfetBaseType(mosfet), apply: applyMosfetPreset };
  const bjt = key?.startsWith('bjt:') && getBjtModel(key.slice(4));
  if (bjt) return { part: bjt, type: bjtBaseType(bjt), apply: applyBjtPreset };
  const electrical = key?.startsWith('catalog:') && getElectricalModel(key.slice(8));
  return electrical ? { part: electrical, type: electrical.type, apply: applyElectricalPreset } : null;
}

function palettePartIsActive(type) {
  const preset = placementPreset(placing);
  return placing === type || Boolean(preset && electricalCatalogGroup(preset.type) === type);
}

function pickCatalogPart(type, callback) {
  if (isMosfetType(type)) openMosfetPicker(type, (part) => callback(part ? `mosfet:${part.model}` : type));
  else if (isBjtType(type)) openBjtPicker(type, (part) => callback(part ? `bjt:${part.model}` : type));
  else if (hasElectricalCatalog(type)) {
    openElectricalPicker(electricalCatalogGroup(type), (part) => callback(part ? `catalog:${part.id}` : type));
  }
  else return false;
  return true;
}

function preparePart(type) {
  cancelPendingAction();
  placing = type;
  placementPreview = placementComponent(type, { x: 0, y: 0 }, 'placement-preview');
  updateInteractionState();
}

function choosePart(type) {
  if (activeTab === 'pcb') switchView('schematic');
  if (palettePartIsActive(type)) {
    cancelPendingAction();
  } else if (!pickCatalogPart(type, preparePart)) preparePart(type);
}

function updateCursor(view, hit) {
  const surface = view === scene ? viewport : $('schematicViewport');
  surface.classList.toggle('is-placing', Boolean(placing && !hit));
  surface.classList.toggle('is-wiring', Boolean(wireStart || hit?.kind === 'pin'));
  surface.classList.toggle('is-moving', hit?.kind === 'component' || hit?.kind === 'wire');
}

function palette() {
  const query = $('paletteSearch').value.trim().toLowerCase();
  const groups = new Map();
  const customMatches = customPartTemplates.filter((item) => {
    const base = getComponentDefinition(item.baseType);
    return !query || `${item.name} ${item.partNumber} ${base?.label || ''} ${item.baseType}`
      .toLowerCase().includes(query);
  });
  for (const item of COMPONENT_LIST) {
    if (item.catalogGroup && item.catalogGroup !== item.type) continue;
    if (query && !`${item.label} ${item.type} ${item.category}`.toLowerCase().includes(query) &&
        !electricalModels.some((part) => electricalCatalogGroup(part.type) === item.type &&
          `${part.model} ${part.package} ${part.subtype}`.toLowerCase().includes(query))) continue;
    if (!groups.has(item.category)) groups.set(item.category, []);
    groups.get(item.category).push(item);
  }
  $('componentLibraryCount').textContent = `${COMPONENT_LIST.length} built-in · ${customPartTemplates.length} yours`;
  $('paletteList').replaceChildren();
  if (!groups.size && !customMatches.length) {
    const empty = document.createElement('p');
    empty.className = 'palette-loading';
    empty.textContent = 'No matching components.';
    $('paletteList').append(empty);
  }
  if (customMatches.length) {
    const group = document.createElement('div');
    group.className = 'palette-group custom-palette-group';
    const heading = document.createElement('div');
    heading.className = 'palette-group-title';
    heading.textContent = 'MY PARTS';
    const count = document.createElement('small');
    count.textContent = `${customMatches.length}`;
    heading.append(count);
    group.append(heading);
    for (const item of customMatches.slice(0, 150)) {
      const base = getComponentDefinition(item.baseType);
      if (!base) continue;
      const key = `template:${item.id}`;
      const row = document.createElement('div');
      row.className = 'custom-palette-row';
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'palette-item custom-palette-item';
      button.dataset.type = key;
      button.draggable = true;
      button.setAttribute('aria-pressed', String(placing === key));
      if (placing === key) button.classList.add('is-active');
      const icon = document.createElement('span');
      icon.className = 'palette-item-icon';
      icon.textContent = base.symbol;
      const copy = document.createElement('span');
      copy.className = 'palette-item-copy';
      const name = document.createElement('span');
      name.className = 'palette-item-name';
      name.textContent = item.name;
      const detail = document.createElement('span');
      detail.className = 'palette-item-desc';
      detail.textContent = item.partNumber || base.label;
      copy.append(name, detail);
      button.append(icon, copy);
      button.addEventListener('click', () => choosePart(key));
      button.addEventListener('dragstart', (event) => {
        event.dataTransfer.setData('text/x-electron-field-type', key);
        event.dataTransfer.effectAllowed = 'copy';
      });
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'custom-part-edit';
      edit.setAttribute('aria-label', `Edit ${item.name} in your library`);
      edit.title = 'Edit this library part';
      edit.textContent = '✎';
      edit.addEventListener('click', () => openCustomPartEditor(item));
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'custom-part-remove';
      remove.setAttribute('aria-label', `Remove ${item.name} from your library`);
      remove.title = 'Remove from your library';
      remove.textContent = '×';
      remove.addEventListener('click', () => {
        if (placing === key) cancelPendingAction();
        if (saveCustomPartTemplates(customPartTemplates.filter((entry) => entry.id !== item.id))) {
          status(`${item.name} removed from your library`);
        }
      });
      row.append(button, edit, remove);
      group.append(row);
    }
    if (customMatches.length > 150) {
      const note = document.createElement('p');
      note.className = 'palette-loading';
      note.textContent = `Showing 150 of ${customMatches.length}. Search to find the rest.`;
      group.append(note);
    }
    $('paletteList').append(group);
  }
  for (const [category, items] of groups) {
    const group = document.createElement('div');
    group.className = 'palette-group';
    const heading = document.createElement('div');
    heading.className = 'palette-group-title';
    heading.textContent = category.toUpperCase();
    group.append(heading);
    for (const item of items) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'palette-item';
      button.dataset.type = item.type;
      button.draggable = true;
      button.setAttribute('aria-pressed', String(palettePartIsActive(item.type)));
      if (palettePartIsActive(item.type)) button.classList.add('is-active');
      if (isMosfetType(item.type) || isBjtType(item.type)) button.setAttribute('aria-haspopup', 'dialog');
      const icon = document.createElement('span');
      icon.className = 'palette-item-icon';
      icon.textContent = item.symbol;
      const text = document.createElement('span');
      text.className = 'palette-item-copy';
      const name = document.createElement('span');
      name.className = 'palette-item-name';
      name.textContent = item.label;
      const pins = document.createElement('span');
      pins.className = 'palette-item-desc';
      pins.textContent = item.pins.map((pin) => pin.label).join(' · ');
      text.append(name, pins);
      button.append(icon, text);
      button.addEventListener('click', () => choosePart(item.type));
      button.addEventListener('dragstart', (event) => {
        event.dataTransfer.setData('text/x-electron-field-type', item.type);
        event.dataTransfer.effectAllowed = 'copy';
      });
      group.append(button);
    }
    $('paletteList').append(group);
  }
}

function updateButtons() {
  $('undoButton').disabled = !undoStack.length;
  $('redoButton').disabled = !redoStack.length;
  $('rotateButton').disabled = activeTab === 'pcb'
    ? !pcbSelectedId : selection?.kind !== 'component';
}

function selectedPart() {
  return selection?.kind === 'component'
    ? doc.components.find((part) => part.id === selection.componentId) : null;
}

function updateElectronMicroscopePanel() {
  const summary = scene?.getElectronMicroscopeSummary?.();
  const visible = Boolean(microscopeTargetWireId && summary?.wireId === microscopeTargetWireId);
  $('electronMicroscopePanel').hidden = !visible;
  $('inspectElectrons').setAttribute('aria-expanded', String(visible && activeTab === 'preview'));
  document.querySelector('.stage').classList.toggle('has-electron-microscope', visible);
  if (visible) {
    $('electronMicroscopeCount').textContent = `${summary.sideNm} nm copper sample · ${summary.renderedElectrons.toLocaleString()} modeled electrons`;
    const meanFemtoseconds = Math.round(summary.meanScatteringSeconds / 1e-15);
    $('electronScatteringDetail').textContent = `${summary.displayedTrajectories} trails · ~${meanFemtoseconds} fs mean collision interval, shown in slow motion`;
  }
  updateElectronFlowReadout();
}

function updateElectronFlowReadout() {
  const readout = $('electronFlowReadout');
  const summary = scene?.getElectronFlowSummary?.();
  const count = Number(summary?.visibleMarkers) || 0;
  const weight = Number(summary?.representedElectronsPerMarker) || 0;
  const activeWires = (summary?.wireMotion ?? [])
    .filter(({ currentA }) => Math.abs(currentA) > SIGNAL_VISIBLE_CURRENT_A).length;
  readout.dataset.glyphCount = String(count);
  readout.dataset.electronsPerGlyph = String(weight);
  readout.dataset.markerSize = String(Number(summary?.markerSize) || 0);
  readout.dataset.absolutePhysicalTravelMeters =
    String(Number(summary?.absoluteCarrierTravelMeters) || 0);
  readout.dataset.signalPaths = String(
    visualSettings.electronFlowLayer && visualSettings.flowView === 'signal' ? activeWires : 0);
  if (!visualSettings.electronFlowLayer) {
    readout.textContent = 'Wire flow off';
  } else if (visualSettings.flowView === 'signal') {
    const message = activeWires ? `Signal pulses · ${activeWires} active ${activeWires === 1 ? 'wire' : 'wires'}`
      : 'Signal pulses · no active wires';
    readout.title = 'Pulses follow solved current paths. Estimated signal transit is expanded so motion is visible.';
    if (readout.textContent !== message) readout.textContent = message;
  } else if (count > 0 && weight > 0) {
    const message = 'Continuous wire and component paths · physical drift';
    readout.title = 'Grouped markers follow the solved current through connected terminals.';
    if (readout.textContent !== message) readout.textContent = message;
  } else {
    readout.textContent = 'Waiting for copper wires';
  }
  const lens = summary?.lens?.wireId === microscopeTargetWireId
    ? summary.lens : null;
  readout.dataset.lensPhase = String(Number(lens?.phase) || 0);
  readout.dataset.lensAbsoluteTravelMeters = String(Number(lens?.absoluteTravelMeters) || 0);
  readout.dataset.lensDriftMetersPerModelSecond =
    String(Number(lens?.driftMetersPerModelSecond) || 0);
  readout.dataset.lensGlyphs = String(Number(lens?.visibleGlyphs) || 0);
  readout.dataset.lensElectronsPerGlyph =
    String(Number(lens?.representedElectronsPerGlyph) || 0);
  $('electronFlowLensCount').hidden = !lens;
  $('electronFlowLensDetail').hidden = !lens;
  if (lens) {
    $('electronFlowLensCount').textContent = `${lens.lengthMicrometers} µm × ${lens.filamentAreaNm2} nm² flow filament · ${lens.visibleGlyphs.toLocaleString()} grouped markers`;
    $('electronFlowLensDetail').textContent = `Mean drift ${formatDriftSpeed(Math.abs(lens.driftMetersPerModelSecond))}. The filament is enlarged in space. Each marker represents about ${formatElectronCount(lens.representedElectronsPerGlyph)} mobile electrons.`;
  }
  updateComponentFlowReadout(summary?.componentFlow);
  $('componentFlowReadout').dataset.capacitorSurfaceMarkers = String(summary?.capacitorSurfaceMarkers ?? 0);
  $('componentFlowReadout').dataset.capacitorNegativePlate = summary?.capacitorNegativePlate ?? '';
  $('componentFlowReadout').dataset.connectedMarkerCount = String(summary?.connectedMarkerCount ?? 0);
  $('componentFlowReadout').dataset.terminalHandoffs = String(summary?.terminalHandoffs ?? 0);
  updateElectronChargeReadout(summary?.chargeColor);
}

function updateComponentFlowReadout(componentFlow) {
  const readout = $('componentFlowReadout');
  const components = Array.isArray(componentFlow?.components) ? componentFlow.components : [];
  const selected = selection?.kind === 'component'
    ? components.find((component) => component.componentId === selection.componentId) : null;
  const enabled = Boolean(visualSettings.electronFlowLayer && componentFlow?.enabled);
  const count = enabled ? Number(componentFlow?.visibleMarkers) || 0 : 0;
  readout.dataset.enabled = String(enabled);
  readout.dataset.glyphCount = String(count);
  readout.dataset.markerSize = String(Number(componentFlow?.markerSize) || 0);
  readout.dataset.activeGlyphCount = String(enabled ? Number(componentFlow?.activeMarkers) || 0 : 0);
  readout.dataset.activePaths = String(enabled ? Number(componentFlow?.activePaths) || 0 : 0);
  readout.dataset.capacitorPlatePaths = String(Number(componentFlow?.capacitorPlatePaths) || 0);
  readout.dataset.openContactPaths = String(Number(componentFlow?.openContactPaths) || 0);
  readout.dataset.selectedComponentId = String(selected?.componentId || '');
  readout.dataset.selectedComponentMarkers = String(enabled ? Number(selected?.markerCount) || 0 : 0);
  readout.dataset.selectedComponentActiveMarkers = String(enabled ? Number(selected?.activeMarkerCount) || 0 : 0);
  readout.dataset.selectedComponentActivePaths = String(enabled ? Number(selected?.activePaths) || 0 : 0);
  const resistorFocus = componentFlow?.focusedResistor;
  updateComponentBehaviorPanel(selectedPart(), selected);
  document.querySelector('.stage').classList.toggle('has-resistor-focus',
    Boolean(enabled && resistorFocus?.componentId));
  readout.dataset.focusedResistorId = String(enabled ? resistorFocus?.componentId || '' : '');
  readout.dataset.focusedMarkerCount = String(enabled ? Number(resistorFocus?.markerCount) || 0 : 0);
  readout.dataset.focusedMarkerSize = String(enabled ? Number(resistorFocus?.markerSize) || 0 : 0);
  readout.dataset.absolutePhysicalTravelMeters =
    String(Number(componentFlow?.absoluteCarrierTravelMeters) || 0);
  const message = !enabled ? 'Component interior flow off'
    : visualSettings.flowView === 'signal'
      ? `${Number(componentFlow?.activePaths) || 0} active component paths`
    : resistorFocus?.componentId && enabled
      ? `${resistorFocus.componentId} · enlarged groups on the spiral`
    : selected && count > 0
      ? `${selected.componentId} · ${selected.activePaths} moving ${selected.activePaths === 1 ? 'path' : 'paths'}`
      : count > 0
        ? `${Number(componentFlow?.activePaths) || 0} active component paths`
        : 'Waiting for component paths';
  readout.title = `Grouped markers follow ${Number(componentFlow?.activePaths) || 0} active modeled paths inside components.`;
  if (readout.textContent !== message) readout.textContent = message;
}

function updateComponentBehaviorPanel(part, flow) {
  const panel = $('componentBehaviorPanel');
  panel.hidden = !part || activeTab !== 'preview';
  document.querySelector('.stage').classList.toggle('has-component-behavior', !panel.hidden);
  if (panel.hidden) return;
  const definition = getComponentDefinition(part.type);
  const { effect, explanation } = componentBehavior(part.type);
  const partName = part.name || definition.label;
  const readings = componentBehaviorReadings(part, analysis?.componentReadouts?.[part.id], {
    pinVoltage: (pin) => analysis?.state?.pinVoltages?.[`${part.id}:${pin}`],
    returnCurrent: analysis?.pinCurrents?.[`${part.id}:g`],
    capacitorVoltage: analysis?.state?.capacitorVoltages?.[part.id],
    chargingState: flow?.paths.find((path) => path.kind === 'capacitor-plate')?.chargingState,
  }).join(' · ');
  panel.dataset.effect = effect;
  for (const [id, value] of [
    ['componentBehaviorName', partName], ['componentBehaviorDescription', explanation],
    ['componentBehaviorReadings', readings],
  ]) {
    if ($(id).textContent !== value) $(id).textContent = value;
  }
}

function updateElectronChargeReadout(chargeColor) {
  const readout = $('electronChargeReadout');
  const states = Array.isArray(chargeColor?.wires) ? chargeColor.wires : [];
  const capacitorId = selection?.kind === 'component' && selectedPart()?.type === 'capacitor'
    ? selection.componentId : null;
  const adjacent = capacitorId ? new Set(doc.wires.filter((wire) =>
    wire.from?.componentId === capacitorId || wire.to?.componentId === capacitorId)
    .map((wire) => wire.id)) : null;
  let focus = selection?.kind === 'wire'
    ? states.find((wire) => wire.wireId === selection.wireId) : null;
  if (!focus) {
    const candidates = states.filter((wire) => adjacent
      ? adjacent.has(wire.wireId) : wire.capacitorAdjacent);
    for (const wire of candidates) {
      if (!focus || Math.abs(Number(wire.voltageV) || 0) >
        Math.abs(Number(focus.voltageV) || 0)) focus = wire;
    }
  }
  if (!focus) focus = states.find((wire) => Math.abs(Number(wire.voltageV) || 0) > 0) || states[0];
  const enabled = Boolean(visualSettings.electronChargeColorLayer && chargeColor?.enabled);
  readout.dataset.enabled = String(enabled);
  readout.dataset.coloredMarkers = String(Number(chargeColor?.coloredMarkers) || 0);
  readout.dataset.activeState = String(chargeColor?.activeState || 'neutral');
  readout.dataset.selectedWireId = String(focus?.wireId || '');
  readout.dataset.selectedWireVoltageV = String(Number(focus?.voltageV) || 0);
  readout.dataset.selectedWireColor = String(focus?.colorHex || '');
  readout.dataset.selectedWireChargingState = String(focus?.chargingState || 'steady');
  const microscopeState = $('electronMicroscopeChargeState');
  const showMicroscopeState = Boolean(enabled && focus?.wireId === microscopeTargetWireId);
  microscopeState.hidden = !showMicroscopeState;
  if (showMicroscopeState) {
    const voltage = Number(focus.voltageV) || 0;
    microscopeState.textContent = `${voltage > 0 ? '+' : ''}${voltage.toFixed(2)} V conductor${focus.chargingState && focus.chargingState !== 'steady' ? ` · capacitor ${focus.chargingState}` : ''}`;
    microscopeState.style.borderLeftColor = focus.colorHex || '';
  }
  if (!visualSettings.electronChargeColorLayer) {
    readout.textContent = 'Charging colors off';
  } else if (focus) {
    const voltage = Number(focus.voltageV) || 0;
    const value = `${voltage > 0 ? '+' : ''}${voltage.toFixed(2)} V`;
    const state = focus.chargingState && focus.chargingState !== 'steady'
      ? ` · ${focus.chargingState}` : '';
    const message = `${focus.wireId} · ${value}${state}`;
    readout.title = focus.capacitorAdjacent
      ? 'Color reflects conductor potential and the adjacent capacitor phase.'
      : 'Color reflects conductor potential relative to the circuit reference.';
    if (readout.textContent !== message) readout.textContent = message;
  } else {
    readout.textContent = 'Waiting for conductor voltage…';
  }
}

function closeElectronMicroscope() {
  microscopeTargetWireId = null;
  scene?.setElectronMicroscopeTarget?.(null);
  scene?.setElectronFlowTarget?.(null);
  updateElectronMicroscopePanel();
}

function openElectronMicroscope(wireId) {
  if (!doc.wires.some((wire) => wire.id === wireId)) return;
  microscopeTargetWireId = wireId;
  scene?.setElectronMicroscopeEnabled?.(true);
  scene?.setElectronMicroscopeTarget?.(wireId);
  scene?.setElectronFlowTarget?.(wireId);
  switchView('preview');
  scene?.focusWire?.(wireId);
  updateElectronMicroscopePanel();
  status('Inspecting electron drift in the selected wire');
}

function inspectElectrons() {
  const selected = selection?.kind === 'wire' && doc.wires.find((wire) => wire.id === selection.wireId);
  const strongest = doc.wires.reduce((best, wire) => {
    const current = Math.abs(analysis?.wireCurrents?.[wire.id] || 0);
    return !best || current > Math.abs(analysis?.wireCurrents?.[best.id] || 0) ? wire : best;
  }, null);
  const wire = selected || strongest;
  if (!wire) {
    switchView('schematic');
    status('Connect two pins to create a wire to inspect');
    return;
  }
  cancelPendingAction();
  select({ kind: 'wire', wireId: wire.id });
  openElectronMicroscope(wire.id);
}

function select(hit) {
  selection = hit?.kind === 'pin' ? { kind: 'component', componentId: hit.componentId } : hit;
  sharedSelection(wireStart ? { kind: 'pin', componentId: wireStart.componentId, pin: wireStart.pin } : selection);
  inspector();
  updateButtons();
}

let propertyFieldCounter = 0;
function property(labelText, value, changed, type = 'number', unit = '', help = '') {
  const field = document.createElement('div');
  field.className = 'property-field';
  const label = document.createElement('label');
  label.textContent = `${labelText}${unit ? ` (${unit})` : ''}`;
  const input = document.createElement('input');
  input.id = `property-${++propertyFieldCounter}`;
  label.htmlFor = input.id;
  input.type = type;
  if (type === 'checkbox') input.checked = Boolean(value);
  else input.value = String(value);
  if (type === 'number') input.step = 'any';
  input.addEventListener('change', () => changed(type === 'checkbox' ? input.checked : input.value));
  field.append(label, input);
  if (help) {
    input.title = help;
    const disclosure = document.createElement('details');
    disclosure.className = 'field-help';
    const toggle = document.createElement('summary');
    toggle.textContent = '?';
    toggle.setAttribute('aria-label', `About ${labelText}`);
    const description = document.createElement('p');
    description.className = 'property-help';
    description.textContent = help;
    disclosure.append(toggle, description);
    field.append(disclosure);
  }
  return field;
}

function sectionHeading(title) {
  const heading = document.createElement('h3');
  heading.className = 'property-section-title';
  heading.textContent = title;
  return heading;
}

function inspectorDisclosure(title, open = false) {
  const details = document.createElement('details');
  details.className = 'inspector-disclosure';
  details.open = open;
  const summary = document.createElement('summary');
  summary.textContent = title;
  details.append(summary);
  return details;
}

function partDatasheet(title, part, values, instruction, badge = '') {
  const specs = inspectorDisclosure(title, true);
  const note = (text) => {
    const element = document.createElement('p');
    element.className = 'property-help';
    element.textContent = text;
    return element;
  };
  const ratings = document.createElement('dl');
  ratings.className = 'mosfet-specs';
  for (const [label, value] of values) {
    const term = document.createElement('dt');
    term.textContent = label;
    const description = document.createElement('dd');
    description.textContent = value;
    const item = document.createElement('div');
    item.append(term, description);
    ratings.append(item);
  }
  const identity = [part.model, part.manufacturer, part.package, badge].filter(Boolean).join(' · ');
  specs.append(note(identity), ratings, note(instruction));
  if (part.applications) specs.append(note(part.applications));
  if (part.source?.startsWith('https://')) {
    const link = document.createElement('a');
    link.href = part.source;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = 'Open datasheet';
    const source = note('');
    source.append(link);
    specs.append(source);
  } else if (part.source) specs.append(note(part.source));
  return specs;
}

function terminalRole(part, pin) {
  const id = pin.id.toLowerCase();
  if (part.type === 'arduino_uno') {
    if (/^a[0-5]$/.test(id)) return 'Analog input or digital I/O';
    if (/^d\d+$/.test(id)) return UNO_PWM_PINS.has(id) ? 'Digital I/O or PWM' : 'Digital I/O';
    return ({ vcc: '5 V rail', gnd: 'Ground', gnd2: 'Ground', gnd3: 'Ground',
      vin: 'Regulator input', v3v3: '3.3 V output', ioref: 'I/O reference',
      reset: 'Active-low reset', aref: 'ADC reference', sda: 'A4 / SDA', scl: 'A5 / SCL',
      nc: 'Unconnected' })[id] || pin.label;
  }
  const modelType = getComponentDefinition(part.type)?.electricalModel ?? part.type;
  if (['connector', 'aux_switched', 'segment_display', 'peltier', 'rf_antenna'].includes(modelType)) return pin.label;
  const roles = {
    p: 'Positive supply', n: 'Negative return', vcc: 'Positive power input',
    gnd: 'Ground reference', g: 'Gate control', d: 'Drain', s: 'Source',
    b: 'Terminal B', a: 'Terminal A', c: 'Collector', e: 'Emitter',
    w: 'Adjustable wiper', out: 'Signal output', in: 'Signal input',
    in1: 'First signal input', in2: 'Second signal input',
    a0: 'Analog input', d2: 'Digital output D2', d3: 'Digital or PWM output D3',
    signal: 'Control signal', k: 'Common cathode',
    coila: 'Relay coil start', coilb: 'Relay coil return',
    contacta: 'Relay contact', contactb: 'Relay contact',
    plus: 'Noninverting input', minus: 'Inverting input',
    com: 'Switch common', ac1: 'First AC input', ac2: 'Second AC input',
  };
  if (modelType === 'npn' || modelType === 'pnp') {
    if (id === 'b') return 'Base control';
  }
  if (part.type === 'rgb_led') {
    if (id === 'r') return 'Red LED anode';
    if (id === 'g') return 'Green LED anode';
    if (id === 'b') return 'Blue LED anode';
  }
  if (modelType === 'capacitor') return id === 'a' ? 'First capacitor plate' : 'Second capacitor plate';
  if (['led', 'diode', 'zener', 'schottky', 'photodiode'].includes(modelType)) {
    return id === 'a' ? 'Anode' : 'Cathode';
  }
  return roles[id] || pin.label || id.toUpperCase();
}

function connectedTerminals(part, pin) {
  const matches = doc.wires.filter((wire) =>
    wire.from.componentId === part.id && wire.from.pin === pin.id ||
    wire.to.componentId === part.id && wire.to.pin === pin.id);
  return matches.map((wire) => {
    const other = wire.from.componentId === part.id && wire.from.pin === pin.id
      ? wire.to : wire.from;
    const component = doc.components.find((item) => item.id === other.componentId);
    const terminal = getComponentDefinition(component?.type)?.pins.find((item) => item.id === other.pin);
    return `${component?.name || component?.id || other.componentId}:${terminal?.label || other.pin}`;
  });
}

const liveUnits = {
  voltage: 'V', current: 'A', power: 'W', storedEnergy: 'J',
  resistance: 'Ω', setpoint: 'V', photocurrent: 'A', rectifiedCurrent: 'A',
  baseCurrent: 'A', coilCurrent: 'A', gateDrive: 'V',
  wiperVoltage: 'V', targetVoltage: 'V', backEmf: 'V', coilVoltage: 'V',
  rpm: 'rpm', torque: 'N·m', angleDegrees: '°', targetAngle: '°',
  signalVoltage: 'V',
  heatPumpedAtZeroDelta: 'W',
};
function renderSelectedLiveState() {
  const container = $('selectedLiveState');
  const part = selectedPart();
  if (!container || !part) return;
  const wasExpanded = Boolean(container.querySelector('.live-details')?.open);
  container.replaceChildren();
  const readout = analysis?.componentReadouts?.[part.id] || {};
  const modelType = getComponentDefinition(part.type)?.electricalModel ?? part.type;
  const featured = {
    led: 'brightness', rgb_led: 'redBrightness', lamp: 'brightness',
    dc_motor: 'rpm', servo: 'angleDegrees', capacitor: 'storedEnergy',
    inductor: 'storedEnergy', relay: 'closed', solar_cell: 'photocurrent',
    thermocouple: 'setpoint', bridge_rectifier: 'rectifiedCurrent',
    phototransistor: 'lightLevel', spdt_switch: 'toB',
    ptc_thermistor: 'resistance', rtd_sensor: 'resistance',
    strain_gauge: 'resistance', varistor: 'mode',
    peltier: 'heatPumpedAtZeroDelta', segment_display: 'segmentsLit', i2c_screen: 'powered',
    touch_sensor: 'outputHigh', aux_switched: 'plugged',
  }[modelType];
  const primaryKeys = new Set(['voltage', 'current', 'power', featured]);
  const secondaryRows = [];
  for (const [key, value] of Object.entries(readout)) {
    if (modelType === 'arduino_uno' && readout.firmware && /^(?:d\d+|a[0-5])(?:High|Current)$/.test(key)
      && key !== 'd13High') continue;
    if (value === null || typeof value === 'object' ||
      typeof value === 'number' && !Number.isFinite(value)) continue;
    const row = document.createElement('div');
    row.className = 'live-state-row';
    const label = document.createElement('span');
    label.textContent = paramLabels[key] || titleCase(key);
    const number = document.createElement('strong');
    number.textContent = typeof value === 'number'
      ? `${numberText(value)}${liveUnits[key] ? ` ${liveUnits[key]}` : ''}`
      : typeof value === 'boolean' ? value ? 'ON' : 'OFF' : String(value);
    row.append(label, number);
    if (primaryKeys.has(key)) container.append(row);
    else secondaryRows.push(row);
  }
  const magnetic = scene?.getMagneticFieldSummary?.();
  const active = magnetic?.activeComponentIds?.includes(part.id);
  const coil = magnetic?.coilComponentIds?.includes(part.id);
  const role = modelType === 'capacitor' && active
    ? 'Displacement current estimate'
    : coil ? 'Energized coil field'
      : active ? 'Current-driven field' : 'No active field source';
  const fieldRow = document.createElement('div');
  fieldRow.className = 'live-state-row';
  const fieldLabel = document.createElement('span');
  fieldLabel.textContent = 'Magnetic response';
  const fieldValue = document.createElement('strong');
  fieldValue.textContent = role;
  fieldRow.append(fieldLabel, fieldValue);
  secondaryRows.push(fieldRow);
  const paths = analysis?.componentPaths?.[part.id] ?? [];
  const activePaths = paths.filter((path) => Math.abs(Number(path.currentA) || 0) > 1e-10);
  const carrierRow = document.createElement('div');
  carrierRow.className = 'live-state-row';
  const carrierLabel = document.createElement('span');
  carrierLabel.textContent = 'Interior carrier view';
  const carrierValue = document.createElement('strong');
  carrierValue.textContent = modelType === 'capacitor'
    ? activePaths.length ? 'Into separate plates' : 'Plates at rest'
    : ['vsource', 'acsource', 'isource', 'battery', 'thermocouple', 'solar_cell'].includes(modelType)
      ? activePaths.length ? 'Metal terminals' : 'Terminals at rest'
      : activePaths.length ? `${activePaths.length} active ${activePaths.length === 1 ? 'path' : 'paths'}`
        : 'No current';
  carrierRow.append(carrierLabel, carrierValue);
  container.append(carrierRow);
  if (secondaryRows.length) {
    const details = inspectorDisclosure('More live values', wasExpanded);
    details.classList.add('live-details');
    details.append(...secondaryRows);
    container.append(details);
  }
}

function action(label, callback, danger = false) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  if (danger) button.className = 'danger';
  button.addEventListener('click', callback);
  return button;
}

function pcbInspector(holder) {
  updateSelectedTraceIsolation();
  if (pcbSelectedFeature) {
    const { featureKind, featureId } = pcbSelectedFeature;
    const list = featureKind === 'via' ? 'vias' : featureKind === 'hole' ? 'holes' : 'texts';
    const feature = doc.pcb?.[list]?.find((item) => item.id === featureId);
    if (feature) {
      const heading = document.createElement('div');
      heading.className = 'inspector-heading';
      const symbol = document.createElement('span');
      symbol.className = 'inspector-heading-icon';
      symbol.textContent = featureKind === 'via' ? '◎' : featureKind === 'hole' ? '◯' : 'T';
      const label = document.createElement('div');
      const name = document.createElement('strong');
      name.textContent = featureKind === 'via' ? `Via ${feature.id}` :
        featureKind === 'hole' ? `${feature.plated ? 'Plated' : 'Mounting'} hole ${feature.id}` :
          `Silkscreen text ${feature.id}`;
      const sub = document.createElement('small');
      sub.textContent = `${feature.x} × ${feature.y} mm`;
      label.append(name, sub);
      heading.append(symbol, label);
      holder.append(heading);
      const change = (changes) => {
        try {
          const next = updatePcbFeature(doc, doc.pcb, featureKind, feature.id, changes);
          if (commitPcbLayout(next)) status(`${name.textContent} updated`);
          else inspector();
        } catch (error) { status(error.message, true); inspector(); }
      };
      const actions = document.createElement('div');
      actions.className = 'inspector-actions';
      actions.append(action('Remove item', deleteSelected, true));
      holder.append(actions, sectionHeading('Board position'));
      for (const [axis, labelText] of [['x', 'X'], ['y', 'Y']]) {
        holder.append(property(labelText, feature[axis], (raw) => {
          const value = Number(raw);
          if (!Number.isFinite(value)) { status('Enter a valid board coordinate', true); return; }
          change({ [axis]: value });
        }, 'number', 'mm'));
      }
      if (featureKind === 'via') {
        holder.append(sectionHeading('Copper via'));
        for (const [key, labelText] of [['diameter', 'Diameter'], ['drill', 'Drill']]) {
          holder.append(property(labelText, feature[key], (raw) =>
            change({ [key]: Number(raw) }), 'number', 'mm'));
        }
        const row = document.createElement('div');
        row.className = 'property-field';
        const netLabel = document.createElement('label');
        netLabel.textContent = 'Electrical net';
        const select = document.createElement('select');
        select.id = `pcb-via-net-${++propertyFieldCounter}`;
        netLabel.htmlFor = select.id;
        select.add(new Option('Unassigned', ''));
        for (const net of getPcbNets(doc, doc.pcb)) select.add(new Option(net.name, net.id));
        select.value = feature.netId ?? '';
        select.addEventListener('change', () => change({ netId: select.value || null }));
        row.append(netLabel, select);
        holder.append(row);
        const note = document.createElement('p');
        note.className = 'property-help';
        note.textContent = 'A via connects front and back copper only where copper of its assigned net reaches the ring on each side.';
        holder.append(note);
      } else if (featureKind === 'hole') {
        holder.append(sectionHeading('Drill hole'));
        holder.append(property('Diameter', feature.diameter, (raw) =>
          change({ diameter: Number(raw) }), 'number', 'mm'));
        holder.append(property('Plated', feature.plated, (value) =>
          change({ plated: value }), 'checkbox'));
      } else {
        holder.append(sectionHeading('Silkscreen'));
        holder.append(property('Text', feature.text, (value) => change({ text: value }), 'text'));
        holder.append(property('Size', feature.size, (raw) =>
          change({ size: Number(raw) }), 'number', 'mm'));
        holder.append(property('Rotation', feature.rotation, (raw) =>
          change({ rotation: Number(raw) }), 'number', '°'));
        const row = document.createElement('div');
        row.className = 'property-field';
        const sideLabel = document.createElement('label');
        sideLabel.textContent = 'Board side';
        const select = document.createElement('select');
        select.id = `pcb-text-layer-${++propertyFieldCounter}`;
        sideLabel.htmlFor = select.id;
        select.add(new Option('Front silkscreen', 'F.SilkS'));
        select.add(new Option('Back silkscreen', 'B.SilkS'));
        select.value = feature.layer;
        select.addEventListener('change', () => change({ layer: select.value }));
        row.append(sideLabel, select);
        holder.append(row);
      }
      return;
    }
  }
  const trace = doc.pcb?.traces?.find((item) => item.id === pcbSelectedTraceId);
  if (trace) {
    const header = document.createElement('div');
    header.className = 'inspector-heading';
    const icon = document.createElement('span');
    icon.className = 'inspector-heading-icon';
    icon.textContent = '⌁';
    const label = document.createElement('div');
    const name = document.createElement('strong');
    name.textContent = `Trace ${trace.id}`;
    const sub = document.createElement('small');
    sub.textContent = `${trace.layer} · ${trace.netId}`;
    label.append(name, sub);
    header.append(icon, label);
    holder.append(header);
    const length = trace.points.slice(1).reduce((sum, point, index) =>
      sum + Math.hypot(point.x - trace.points[index].x,
        point.y - trace.points[index].y), 0);
    const changeTrace = (changes, description) => {
      try {
        commit(() => { doc.pcb = updatePcbTrace(doc, doc.pcb, trace.id, changes); },
          { resetState: false });
        status(description);
      } catch (error) { status(error.message, true); inspector(); }
    };
    const actions = document.createElement('div');
    actions.className = 'inspector-actions';
    const remove = action('Remove trace', deleteSelected, true);
    actions.append(remove);
    holder.append(actions, sectionHeading('Copper trace'));
    holder.append(property('Width', trace.width, (raw) => {
      const width = Number(raw);
      if (!Number.isFinite(width)) { status('Enter a valid trace width', true); inspector(); return; }
      changeTrace({ width }, 'Trace width updated');
    }, 'number', 'mm'));
    holder.append(property('Display color', trace.color, (value) =>
      changeTrace({ color: value }, 'Trace color updated'), 'color'));
    for (const [labelText, values, current, onChange] of [
      ['Copper layer', [['F.Cu', 'Front copper'], ['B.Cu', 'Back copper']],
        trace.layer, (value) => changeTrace({ layer: value }, 'Trace layer updated')],
      ...trace.freeAngle ? [] : [['Bend mode', [['45', '45°'], ['90', '90°']], String(trace.bendAngle),
        (value) => changeTrace({ bendAngle: Number(value) }, 'Trace bends updated')]],
    ]) {
      const row = document.createElement('div');
      row.className = 'property-field';
      const labelElement = document.createElement('label');
      labelElement.textContent = labelText;
      const input = document.createElement('select');
      input.id = `pcb-trace-${++propertyFieldCounter}`;
      labelElement.htmlFor = input.id;
      for (const [value, text] of values) input.add(new Option(text, value));
      input.value = current;
      input.addEventListener('change', () => onChange(input.value));
      row.append(labelElement, input);
      holder.append(row);
    }
    const detail = document.createElement('p');
    detail.className = 'property-help';
    const refLabel = (ref) => ref.viaId || ref.junctionId || `${ref.componentId}:${ref.pinId}`;
    detail.textContent = `${length.toFixed(1)} mm · ${trace.points.length - 1} segment${trace.points.length === 2 ? '' : 's'} · connected to ${refLabel(trace.from)} and ${refLabel(trace.to)}. Drag bend handles on the PCB to reshape it.`;
    holder.append(detail);
    return;
  }
  const nativePart = doc.pcb?.native?.parts.find((item) => item.id === pcbSelectedId);
  const part = nativePart || doc.components.find((item) => item.id === pcbSelectedId);
  const placement = doc.pcb?.placements?.find((item) => item.componentId === pcbSelectedId);
  if (!part || !placement) {
    const empty = document.createElement('div');
    empty.className = 'inspector-empty';
    empty.innerHTML = '<span class="empty-icon" aria-hidden="true">▣</span><strong>Choose a PCB object</strong><p>Click a pad to start a trace, or choose a footprint or trace to edit its properties.</p>';
    holder.append(empty);
    const summary = document.createElement('p');
    summary.className = 'property-help';
    summary.textContent = `${doc.pcb?.traces?.length || 0} traces · ${getRemainingPcbAirwires(doc, doc.pcb).length} connections to route`;
    holder.append(summary);
    if (doc.pcb?.native?.warnings.length) {
      const details = document.createElement('details');
      details.className = 'property-help';
      const label = document.createElement('summary');
      label.textContent = 'Import notes';
      const list = document.createElement('ul');
      for (const warning of doc.pcb.native.warnings) {
        const row = document.createElement('li');
        row.textContent = warning;
        list.append(row);
      }
      details.append(label, list);
      holder.append(details);
    }
    return;
  }
  const definition = getComponentDefinition(part.type);
  const footprint = getPcbFootprints(doc, doc.pcb)
    .find((item) => item.componentId === part.id);
  const header = document.createElement('div');
  header.className = 'inspector-heading';
  const icon = document.createElement('span');
  icon.className = 'inspector-heading-icon';
  icon.textContent = definition?.symbol || '▣';
  const label = document.createElement('div');
  const name = document.createElement('strong');
  name.textContent = part.name || definition?.label || part.id;
  const sub = document.createElement('small');
  sub.textContent = `${nativePart?.ref || part.id} · ${nativePart?.pads.length ?? definition?.pins.length ?? 0} pads`;
  label.append(name, sub);
  header.append(icon, label);
  holder.append(header);
  const rotate = action('Rotate 90°', rotateSelected);
  rotate.classList.add('action-primary');
  const actions = document.createElement('div');
  actions.className = 'inspector-actions';
  actions.append(rotate);
  if (!nativePart) actions.append(action('Open schematic', () => {
    select({ kind: 'component', componentId: part.id });
    switchView('schematic');
  }));
  holder.append(actions, sectionHeading('Placement'));
  for (const [axis, labelText] of [['x', 'X'], ['y', 'Y']]) {
    holder.append(property(labelText, placement[axis], (raw) => {
      const value = Number(raw);
      if (!Number.isFinite(value)) { status('Enter a valid PCB position', true); inspector(); return; }
      const next = movePcbComponent(doc, doc.pcb, part.id,
        axis === 'x' ? value : placement.x, axis === 'y' ? value : placement.y);
      if (commitPcbLayout(next)) status('Footprint moved');
      else inspector();
    }, 'number', 'mm'));
  }
  const rotation = document.createElement('p');
  rotation.className = 'property-help';
  rotation.textContent = `Orientation: ${placement.rotation}°`;
  if (nativePart) {
    holder.append(rotation);
    return;
  }
  holder.append(rotation, sectionHeading('CAD footprint'));
  holder.append(property('KiCad footprint ID', placement.footprintId || '', (raw) => {
    const id = String(raw).trim();
    if (id && !/^[A-Za-z0-9_+.-]+:[A-Za-z0-9_+.-]+$/.test(id)) {
      status('Use a KiCad Library:Footprint ID', true);
      inspector();
      return;
    }
    commit(() => {
      doc.pcb = normalizePcbRouting(doc, { ...doc.pcb,
        ...assignPcbFootprint(doc, doc.pcb, part.id, id || null) });
    }, { resetState: false });
    status(id ? 'Footprint reference set; verify its pads in CAD' : 'Footprint ID cleared');
  }, 'text'));
  const note = document.createElement('p');
  note.className = 'property-help';
  note.textContent = !placement.footprintId
    ? 'Provisional pad layout. Choose and verify a physical package in CAD before fabrication.'
    : 'The library ID is recorded, but exported pad geometry still needs verification in CAD.';
  holder.append(note);
  if (footprint) {
    const dimensions = document.createElement('p');
    dimensions.className = 'property-help';
    dimensions.textContent = `Draft outline: ${footprint.width} × ${footprint.height} mm · ${footprint.pads.length} pads`;
    holder.append(dimensions);
  }
}

function inspector() {
  liveControls.show((activeTab === 'preview' || ideSimulationVisible()) && !remotePreview ? selectedPart() : null);
  const holder = $('inspector');
  const openSections = new Set([...holder.querySelectorAll('.inspector-disclosure[open] > summary')]
    .map((summary) => summary.textContent));
  holder.replaceChildren();
  if (activeTab === 'pcb') {
    pcbInspector(holder);
    return;
  }
  const part = selectedPart();
  if (!part && selection?.kind !== 'wire') {
    const empty = document.createElement('div');
    empty.className = 'inspector-empty';
    empty.innerHTML = '<span class="empty-icon" aria-hidden="true">◇</span><strong>No component selected</strong><p>Click a part on the board to edit its values, orientation, or name.</p>';
    holder.append(empty);
    return;
  }
  const definition = part && getComponentDefinition(part.type);
  const header = document.createElement('div');
  header.className = 'inspector-heading';
  const icon = document.createElement('span');
  icon.className = 'inspector-heading-icon';
  icon.textContent = definition?.symbol || '⌁';
  const description = document.createElement('div');
  const name = document.createElement('strong');
  name.textContent = part ? part.name || definition.label : 'Selected wire';
  const sub = document.createElement('small');
  sub.textContent = part ? `${definition.label} · ${definition.pins.length} terminals` : 'Connected conductor';
  description.append(name, sub);
  header.append(icon, description);
  holder.append(header);
  if (part) {
    if (part.type === 'arduino_uno') {
      const code = document.createElement('button');
      code.type = 'button';
      code.className = 'uno-inspector-button';
      code.textContent = 'Arduino code';
      code.addEventListener('click', () => unoEditor.open(part));
      holder.append(code);
    }
    const terminalList = document.createElement('div');
    terminalList.className = 'terminal-list';
    for (const pin of definition.pins) {
      const world = getPinWorldPosition(part, pin.id);
      const dx = world.x - part.x;
      const dy = world.y - part.y;
      const direction = Math.abs(dx) > Math.abs(dy)
        ? dx < 0 ? 'left' : 'right' : dy < 0 ? 'bottom' : 'top';
      const row = document.createElement('div');
      row.className = 'terminal-row';
      const top = document.createElement('div');
      top.className = 'terminal-row-top';
      const badge = document.createElement('span');
      badge.className = 'terminal-badge';
      badge.textContent = pin.label;
      const role = document.createElement('span');
      role.className = 'terminal-role';
      role.textContent = `${terminalRole(part, pin)} · ${direction}`;
      const startWire = document.createElement('button');
      startWire.type = 'button';
      startWire.textContent = 'Wire from';
      startWire.setAttribute('aria-label', `Start wire from ${part.id} ${pin.label}`);
      startWire.addEventListener('click', () => {
        cancelPendingAction();
        connectPin({ kind: 'pin', componentId: part.id, pin: pin.id });
        status(`Wiring from ${part.id}:${pin.label}. Click another terminal to finish.`);
      });
      top.append(badge, role, startWire);
      const connection = document.createElement('small');
      const linked = connectedTerminals(part, pin);
      connection.textContent = `${pin.id} · ${linked.length
        ? `connected to ${linked.join(', ')}` : 'not connected'}`;
      row.append(top, connection);
      terminalList.append(row);
    }
    holder.append(sectionHeading('Identity'));
    holder.append(property('Name', part.name || '', (value) => {
      commit(() => { part.name = String(value).trim().slice(0, 60); },
        { resetState: false });
    }, 'text'));
    holder.append(property('Part number', part.partNumber || '', (value) => {
      commit(() => { part.partNumber = String(value).trim().slice(0, 40); },
        { resetState: false });
    }, 'text'));
    const parameters = Object.entries(definition.defaults).filter(([key]) =>
      !part.firmware || !['d2High', 'd3High', 'd3Pwm', 'pwmFrequency', 'pwmDutyCycle'].includes(key));
    const appendParameter = ([key, defaultValue], target = holder) => {
      const value = part.params?.[key] ?? defaultValue;
      const kind = typeof defaultValue === 'boolean' ? 'checkbox' : key === 'color' ? 'color' : 'number';
      target.append(property(paramLabels[key] || titleCase(key), value, (raw) => {
        const next = kind === 'number' ? Number(raw) : raw;
        const invalid = kind === 'number' && (!Number.isFinite(next) ||
          positiveParams.has(key) && next <= 0 ||
          nonnegativeParams.has(key) && next < 0 ||
          ['position', 'dutyCycle', 'pwmDutyCycle', 'stateOfCharge', 'lightLevel']
            .includes(key) && (next < 0 || next > 1));
        if (invalid) {
          status(`Invalid ${titleCase(key)}`, true);
          inspector();
          return;
        }
        commit(() => { part.params[key] = next; },
          { resetState: false });
        status(`${definition.label} updated`);
      }, kind, units[key] || '', paramHelp[key] || ''));
    };
    holder.append(sectionHeading('Electrical behavior'));
    const electricalParameters = parameters.filter(([key]) =>
      !['thermalResistance', 'thermalCapacity'].includes(key));
    electricalParameters.slice(0, 3).forEach((parameter) => appendParameter(parameter));
    if (electricalParameters.length > 3) {
      const advanced = inspectorDisclosure('More electrical settings',
        openSections.has('More electrical settings'));
      electricalParameters.slice(3).forEach((parameter) => appendParameter(parameter, advanced));
      holder.append(advanced);
    }
    const mosfet = getMosfetModel(part.mosfetModel);
    if (mosfet && mosfetBaseType(mosfet) === part.type) {
      const direction = part.type === 'nmos' ? 'above' : 'below';
      const instruction = `Drive gate (G) ${direction} source (S) by the gate threshold to begin conduction. ` +
        'Use the listed gate test voltage when comparing on-resistance. Ratings are for reference.';
      holder.append(partDatasheet('MOSFET datasheet', mosfet, mosfetRatings(mosfet), instruction,
        mosfet.status === 'Parcial' ? 'Partial specs' : ''));
    }
    const bjt = getBjtModel(part.bjtModel);
    if (bjt && bjtBaseType(bjt) === part.type) {
      const direction = part.type === 'npn' ? 'above' : 'below';
      holder.append(partDatasheet('Transistor datasheet', bjt, bjtRatings(bjt),
        `Drive base (B) ${direction} emitter (E) to turn on. The hFE range applies at the listed collector test current.`,
        bjtBadge(bjt)));
    }
    const electrical = getElectricalModel(part.catalogPartId);
    if (electrical?.type === part.type) {
      holder.append(partDatasheet('Part specifications', electrical, electricalRatings(electrical),
        electricalInstructions(electrical), electrical.subtype));
    } else if (definition.datasheet) {
      holder.append(partDatasheet('Part specifications', { model: definition.label, source: definition.datasheet },
        [], definition.guide));
    }
    const thermalParameters = parameters.filter(([key]) =>
      ['thermalResistance', 'thermalCapacity'].includes(key));
    if (thermalParameters.length) {
      const thermalDetails = inspectorDisclosure('Thermal settings',
        openSections.has('Thermal settings'));
      thermalParameters.forEach((parameter) => appendParameter(parameter, thermalDetails));
      holder.append(thermalDetails);
    }
    holder.append(sectionHeading('Live state'));
    const liveState = document.createElement('div');
    liveState.id = 'selectedLiveState';
    liveState.className = 'live-state';
    holder.append(liveState);
    renderSelectedLiveState();
    const temperature = document.createElement('p');
    temperature.className = 'property-help';
    temperature.append('Estimated temperature: ');
    const selectedTemperature = document.createElement('strong');
    selectedTemperature.id = 'selectedTemperature';
    temperature.append(selectedTemperature);
    holder.append(temperature);
    updateTemperatureReadouts();
    const terminalTitle = `Terminals & connections · ${definition.pins.length}`;
    const terminalDetails = inspectorDisclosure(terminalTitle, openSections.has(terminalTitle));
    terminalDetails.append(terminalList);
    holder.append(terminalDetails);
  } else {
    const wire = doc.wires.find((item) => item.id === selection.wireId);
    const note = document.createElement('p');
    note.className = 'property-help';
    note.textContent = wire ? `${wire.from.componentId}:${wire.from.pin} → ${wire.to.componentId}:${wire.to.pin}` : '';
    holder.append(note);
    if (wire) {
      const route = wireSceneLength(wire);
      const inventory = electronInventory(route, { areaMm2: visualSettings.wireAreaMm2 });
      const transit = document.createElement('p');
      transit.className = 'property-help';
      transit.textContent = `Rendered copper length: ${route.toFixed(1)} cm · estimated one-way signal delay: ${formatTransitTime(estimateSignalTransitSeconds(route, { effectivePermittivity: visualSettings.wirePermittivity }))}`;
      transit.title = `Assumes 1 scene unit = 1 cm and effective permittivity ${visualSettings.wirePermittivity.toFixed(2)}. Signal delay is a transmission-line estimate.`;
      holder.append(transit);
      const electrons = document.createElement('p');
      electrons.className = 'property-help';
      electrons.textContent = `Copper inventory: ${formatElectronCount(inventory?.mobileElectrons)} mobile conduction electrons; ${formatElectronCount(inventory?.totalElectrons)} electrons total.`;
      holder.append(electrons);
      const motion = document.createElement('p');
      motion.id = 'selectedWireMotion';
      motion.className = 'property-help';
      holder.append(motion);
      updateSelectedWireMotionReadout();
    }
  }
  const buttons = document.createElement('div');
  buttons.className = 'inspector-actions';
  if (part) {
    const inspect = action('Inspect inside', () => {
      cancelPendingAction();
      switchView('preview');
      scene.focusComponent?.(part.id);
    });
    inspect.classList.add('action-primary');
    buttons.append(inspect);
    buttons.append(action('Rotate 90°', rotateSelected));
    buttons.append(action('Save to library', () => {
      if (customPartTemplates.length >= MAX_CUSTOM_PART_TEMPLATES) {
        status('Your part library is full.', true);
        return;
      }
      try {
        const template = createTemplateFromComponent(part, {
          id: freshId('custom-part'), name: part.name || definition.label,
          partNumber: part.partNumber || '',
        });
        if (saveCustomPartTemplates([...customPartTemplates, template])) {
          status(`${template.name} saved to your library`);
        }
      } catch (error) { status(error.message, true); }
    }));
  } else if (selection?.kind === 'wire') {
    buttons.append(action('Inspect electrons', () => openElectronMicroscope(selection.wireId)));
  }
  buttons.append(action(part ? 'Remove part' : 'Remove wire', deleteSelected, true));
  holder.insertBefore(buttons, header.nextSibling);
}

function readouts() {
  $('componentCount').textContent = String(doc.components.length);
  $('wireCount').textContent = String(doc.wires.length);
  const current = doc.components.filter((part) => [
    'vsource', 'acsource', 'isource', 'logic_input', 'clock',
    'battery', 'arduino_uno', 'arduino_nano', 'thermocouple', 'solar_cell',
  ].includes(getComponentDefinition(part.type)?.electricalModel ?? part.type))
    .reduce((sum, part) => sum + Math.abs(Number(analysis?.componentReadouts?.[part.id]?.current) || 0), 0);
  const power = doc.components
    .reduce((sum, part) => sum + Math.max(0, Number(analysis?.componentReadouts?.[part.id]?.power) || 0), 0);
  $('currentValue').innerHTML = `${numberText(current)} <small>A</small>`;
  $('powerValue').innerHTML = `${numberText(power)} <small>W</small>`;
  $('analysisWarnings').textContent = (analysis?.warnings || []).slice(0, 3).join(' · ');
  document.querySelector('.project-heading strong').textContent = doc.title || 'Untitled circuit';
  updateElectronReadouts();
  updateSelectedWireMotionReadout();
  renderSelectedLiveState();
}

function wireSceneLength(wire) {
  return getWireConductorLengthSceneUnits(wire, doc.components);
}

function updateElectronReadouts() {
  if (!doc.wires.length) {
    for (const id of ['mobileElectronCount', 'allElectronCount', 'electronDriftValue',
      'electronDriftTotal', 'electronFluxValue']) $(id).textContent = '—';
    $('driftRulerFill').style.width = '0%';
    return;
  }
  const length = doc.wires.reduce((sum, wire) => sum + wireSceneLength(wire), 0);
  const inventory = electronInventory(length, { areaMm2: visualSettings.wireAreaMm2 });
  const peakCurrent = Math.max(0, ...doc.wires.map((wire) =>
    Math.abs(Number(analysis?.wireCurrents?.[wire.id]) || 0)));
  const drift = electronDriftMetersPerSecond(peakCurrent,
    { areaMm2: visualSettings.wireAreaMm2 });
  const maxNetDrift = Math.max(0, ...doc.wires.map((wire) =>
    Math.abs(scene?.getWireDisplacementMeters?.(wire.id) ?? 0)));
  $('mobileElectronCount').textContent = formatElectronCount(inventory?.mobileElectrons);
  $('allElectronCount').textContent = formatElectronCount(inventory?.totalElectrons);
  $('electronDriftValue').textContent = formatDriftDistance(Math.abs(drift));
  $('electronDriftTotal').textContent = formatDriftDistance(maxNetDrift);
  $('driftRulerFill').style.width = `${Math.min(100, maxNetDrift / 0.001 * 100)}%`;
  $('electronFluxValue').textContent = `${formatElectronCount(electronThroughputPerSecond(peakCurrent))}/s`;
}

function updateSelectedWireMotionReadout() {
  const motion = $('selectedWireMotion');
  if (!motion || selection?.kind !== 'wire') return;
  const wire = doc.wires.find((item) => item.id === selection.wireId);
  if (!wire) return;
  const current = Number(analysis?.wireCurrents?.[wire.id]) || 0;
  const drift = electronDriftMetersPerSecond(current,
    { areaMm2: visualSettings.wireAreaMm2 });
  const distance = scene?.getWireDisplacementMeters?.(wire.id) ?? 0;
  const copper = analysis?.wireReadouts?.[wire.id];
  motion.textContent = `Electron drift ${formatDriftSpeed(Math.abs(drift))} opposite current · ${formatDriftDistance(Math.abs(distance))} net this run. At this current, ${formatElectronCount(electronThroughputPerSecond(current))} electrons cross a section each model second.` +
    (copper ? ` Copper resistance ${numberText(copper.resistance * 1e3)} mΩ · drop ${numberText(Math.abs(copper.voltage) * 1e3)} mV.` : '');
}

function updateSignalDelayReadout() {
  const longest = doc.wires.reduce((max, wire) => Math.max(max, wireSceneLength(wire)), 0);
  $('signalDelayValue').textContent = doc.wires.length
    ? formatTransitTime(estimateSignalTransitSeconds(longest,
      { effectivePermittivity: visualSettings.wirePermittivity })) : '—';
  const speed = signalSpeedMetersPerSecond(visualSettings.wirePermittivity);
  $('signalSpeedValue').textContent = `${Number((speed / 1e6).toPrecision(3))} Mm/s`;
}

function updateWireResistance() {
  wireResistance = new Map(doc.wires.map((wire) => [wire.id,
    copperResistanceOhms(wireSceneLength(wire), visualSettings.wireAreaMm2)]));
}

function controllerOutputs(dt, readouts) {
  const outputs = unoFleet.advance(dt, readouts);
  for (const [id, { runtime }] of espRuntimes) outputs[id] = runtime.advance(dt, readouts?.[id]);
  espFirmwareBench?.outputs(outputs);
  return outputs;
}

function solveStep(dt) {
  const outputs = controllerOutputs(dt, analysis?.componentReadouts);
  analysis = analyzeCircuit(simulationDocument(), dt, engineState, outputs, { wireResistance, integrate: true });
  engineState = analysis.state;
  scene?.advanceElectronFlow?.(dt, analysis);
  thermalState = advanceThermal(thermalState, doc, analysis, dt);
}

function presentAnalysis() {
  forEachView((view) => view.setAnalysis(analysis));
  scene?.setThermal?.(thermalState, visualSettings.temperatureLayer);
  updateMagneticReadouts();
  readouts();
  updateTemperatureReadouts();
  unoEditor.update();
  ide?.sync();
  espFirmwareBench?.sync();
}

function analyzeSnapshot(reset = false) {
  try {
    if (reset) {
      engineState = null;
      thermalState = createThermalState(visualSettings.ambientC);
      scene?.resetElectronFlow?.();
      modelClock.reset();
    } else if (engineState) {
      // Discontinuities (switches, topology or parameter edits) restart BDF2.
      delete engineState.integration;
    }
    lastCircuitChangeTime = modelClock.simulatedSeconds;
    const outputs = controllerOutputs(0, reset ? null : analysis?.componentReadouts);
    analysis = analyzeCircuit(simulationDocument(), 0, engineState, outputs, { wireResistance, sampleOnly: true });
    engineState = analysis.state;
    presentAnalysis();
    return true;
  } catch (error) {
    console.error(error);
    status(`Analysis failed: ${error.message}`, true);
    return false;
  }
}

function refresh({ resetState = true } = {}) {
  unoFleet.sync(doc.components);
  const activeEsp = new Set();
  for (const part of doc.components) {
    if (!part.espSketch) continue;
    activeEsp.add(part.id);
    if (espRuntimes.get(part.id)?.source !== part.espSketch) {
      try {
        const program = parseEspSketch(part.espSketch, getComponentDefinition(part.type));
        espRuntimes.set(part.id, { source: part.espSketch, runtime: createEspSketchRuntime(program) });
      } catch { espRuntimes.delete(part.id); }
    }
  }
  for (const id of espRuntimes.keys()) if (!activeEsp.has(id)) espRuntimes.delete(id);
  espFirmwareBench?.documentChanged();
  doc.pcb = normalizePcbRouting(doc, doc.pcb);
  forEachView((view) => view.setDocument(doc));
  if (pcbSelectedId && !doc.pcb.placements.some((part) => part.componentId === pcbSelectedId)) pcbSelectedId = null;
  if (pcbSelectedTraceId && !doc.pcb.traces.some((trace) => trace.id === pcbSelectedTraceId)) {
    pcbSelectedTraceId = null;
  }
  if (pcbSelectedFeature && !doc.pcb[pcbSelectedFeature.featureKind === 'via' ? 'vias' :
    pcbSelectedFeature.featureKind === 'hole' ? 'holes' : 'texts']?.some((item) =>
      item.id === pcbSelectedFeature.featureId)) pcbSelectedFeature = null;
  pcbView?.update();
  if (doc.pcb.native && (activeTab !== 'pcb' || pcbViewMode !== '3d')) pcb3DNeedsUpdate = true;
  else { pcb3DView?.update(); pcb3DNeedsUpdate = false; }
  cnc?.refreshBoard();
  syncBoardControls();
  if (microscopeTargetWireId && !doc.wires.some((wire) => wire.id === microscopeTargetWireId)) {
    closeElectronMicroscope();
  } else {
    updateElectronMicroscopePanel();
  }
  if (selection?.kind === 'component' && !doc.components.some((part) => part.id === selection.componentId)) selection = null;
  if (selection?.kind === 'wire' && !doc.wires.some((wire) => wire.id === selection.wireId)) selection = null;
  sharedSelection(selection);
  solverStepLimit = liveStepLimitSeconds(doc.components);
  updateWireResistance();
  analyzeSnapshot(resetState);
  $('simulationTime').textContent = formatModelTime(modelClock.simulatedSeconds);
  updateSignalDelayReadout();
  rendererStatus();
  inspector();
  updateButtons();
  if (ideSimulationVisible()) ide?.refreshBench();
  publishPreview();
}

function commit(change, options) {
  const before = copy(doc);
  change();
  if (JSON.stringify(doc) === JSON.stringify(before)) return;
  undoStack.push(before);
  if (undoStack.length > 60) undoStack.shift();
  redoStack.length = 0;
  refresh({ resetState: false, ...options });
}

function commitPcbLayout(change) {
  const previous = doc.pcb;
  const next = normalizePcbRouting(doc, { ...previous, ...change });
  const conflict = newPcbTraceConflict(doc, previous, next);
  if (conflict) { status(conflict.message, true); return false; }
  commit(() => { doc.pcb = next; }, { resetState: false });
  return true;
}

function restore(snapshot) {
  doc = copy(snapshot);
  selection = null;
  pcbSelectedId = null;
  pcbSelectedTraceId = null;
  pcbSelectedFeature = null;
  pcbView?.setSelection?.(null);
  wireStart = null;
  sharedWirePreview(null, null);
  refresh();
}

function undo() {
  if (!undoStack.length) return;
  redoStack.push(copy(doc));
  restore(undoStack.pop());
  status('Undo');
}

function redo() {
  if (!redoStack.length) return;
  undoStack.push(copy(doc));
  restore(redoStack.pop());
  status('Redo');
}

function rotateSelected() {
  if (activeTab === 'pcb') {
    if (!pcbSelectedId) return;
    const placement = doc.pcb.placements.find((item) => item.componentId === pcbSelectedId);
    if (!placement) return;
    const next = rotatePcbComponent(doc, doc.pcb, pcbSelectedId, (placement.rotation + 90) % 360);
    if (commitPcbLayout(next)) status('PCB footprint rotated');
    return;
  }
  const part = selectedPart();
  if (!part) return;
  commit(() => { part.rotation = ((Number(part.rotation) || 0) + 90) % 360; },
    { resetState: false });
  status('Component rotated');
}

function deleteSelected() {
  if (activeTab === 'pcb') {
    if (pcbSelectedTraceId) {
      const traceId = pcbSelectedTraceId;
      commit(() => { doc.pcb = removePcbTrace(doc, doc.pcb, traceId); },
        { resetState: false });
      selectPcb(null);
      status('Trace removed');
    } else if (pcbSelectedFeature) {
      const { featureKind, featureId } = pcbSelectedFeature;
      commit(() => { doc.pcb = normalizePcbRouting(doc,
        removePcbFeature(doc, doc.pcb, featureKind, featureId)); },
      { resetState: false });
      selectPcb(null);
      status('PCB item removed');
    } else status('Remove parts in the schematic editor');
    return;
  }
  if (!selection) return;
  cancelPendingAction();
  const target = { ...selection };
  commit(() => {
    if (target.kind === 'component') {
      doc.components = doc.components.filter((part) => part.id !== target.componentId);
      doc.wires = doc.wires.filter((wire) =>
        wire.from.componentId !== target.componentId && wire.to.componentId !== target.componentId);
    } else if (target.kind === 'wire') doc.wires = doc.wires.filter((wire) => wire.id !== target.wireId);
  });
  select(null);
  status('Removed selected item');
}

function snappedPlacement(clientX, clientY, view) {
  const point = view.getWorldPoint(clientX, clientY);
  if (!point) return null;
  const b = view.boardBounds;
  const x = Math.max(b.minX, Math.min(b.maxX, snapEditorCoordinate(point.x)));
  const y = Math.max(b.minY, Math.min(b.maxY, snapEditorCoordinate(point.y)));
  return { x, y };
}

function placementComponent(type, { x, y }, id) {
  const template = templateForPlacement(type);
  const preset = placementPreset(type);
  const baseType = preset?.type || template?.baseType || type;
  const part = template
    ? createComponentFromTemplate(template, x, y, id ?? freshId(baseType))
    : createComponent(baseType, x, y, id ?? freshId(baseType));
  if (preset) preset.apply(part, preset.part);
  if (['arduino_uno', 'arduino_nano'].includes(baseType) && !template) part.params.usbPower = true;
  return part;
}

function place(type, clientX, clientY, view = activeEditor()) {
  const point = snappedPlacement(clientX, clientY, view);
  if (!point) return;
  const part = placementComponent(type, point);
  commit(() => doc.components.push(part));
  select({ kind: 'component', componentId: part.id });
  const pins = getComponentDefinition(part.type)?.pins ?? [];
  const names = pins.length <= 6 ? pins.map(({ id }) => terminalName(part.type, id)).join(' · ') : '';
  status(`${placementLabel(type)} added${names ? ` · ${names}` : ''}`);
}

const samePin = (a, b) => a.componentId === b.componentId && a.pin === b.pin;
function connectPin(hit) {
  const next = { componentId: hit.componentId, pin: hit.pin };
  if (!wireStart) {
    placing = null;
    wireStart = next;
    sharedSelection(hit);
    updateInteractionState();
    status('Choose a second terminal');
    return;
  }
  if (!samePin(wireStart, next)) {
    const duplicate = doc.wires.some((wire) =>
      samePin(wire.from, wireStart) && samePin(wire.to, next) ||
      samePin(wire.from, next) && samePin(wire.to, wireStart));
    if (!duplicate) {
      const from = wireStart;
      commit(() => doc.wires.push({ id: freshId('wire'), from, to: next, points: [] }));
      status('Wire connected');
    } else status('Those terminals are already connected');
  } else status('Wire canceled');
  wireStart = null;
  sharedWirePreview(null, null);
  sharedSelection(selection);
  updateInteractionState();
}

function wireDragSegment(wire, cursor) {
  const route = getWireWorldPolyline(wire, doc.components);
  let segment = null, distance = Infinity;
  for (let index = 0; index + 1 < route.length; index += 1) {
    const start = route[index], end = route[index + 1];
    const axis = Math.abs(start.x - end.x) > .00001 ? 'y' : 'x';
    const along = axis === 'y' ? 'x' : 'y';
    const closest = Math.max(Math.min(start[along], end[along]),
      Math.min(Math.max(start[along], end[along]), cursor[along]));
    const gap = Math.hypot(start[axis] - cursor[axis], closest - cursor[along]);
    if (gap < distance) { distance = gap; segment = { route, index, axis }; }
  }
  return segment;
}

function pointerDown(event, view) {
  if (event.button !== 0) return;
  const hit = view.hitTest(event.clientX, event.clientY);
  showTerminal(view, hit, event);
  if (hit?.kind === 'pin' && wireStart) {
    event.preventDefault(); event.stopImmediatePropagation();
    connectPin(hit);
    return;
  }
  if (placing && !hit) {
    event.preventDefault(); event.stopImmediatePropagation();
    const type = placing;
    cancelPendingAction();
    place(type, event.clientX, event.clientY, view);
    return;
  }
  if (placing || wireStart) cancelPendingAction();
  if (hit?.kind === 'component' || hit?.kind === 'pin') {
    event.preventDefault(); event.stopImmediatePropagation();
    const part = doc.components.find(({ id }) => id === hit.componentId);
    const point = view.getWorldPoint(event.clientX, event.clientY);
    if (!part || !point) return;
    if (hit.kind === 'component') select(hit);
    drag = { kind: 'component', id: part.id, before: copy(doc), offsetX: part.x - point.x,
      offsetY: part.y - point.y, moved: false, view,
      ...(hit.kind === 'pin' && { pinClick: hit, downX: event.clientX, downY: event.clientY }) };
    if (view.controls) view.controls.enabled = false;
    view.canvas.setPointerCapture(event.pointerId);
    const surface = view === scene ? viewport : $('schematicViewport');
    surface.classList.add('is-dragging');
    return;
  }
  if (hit?.kind === 'wire') {
    event.preventDefault(); event.stopImmediatePropagation();
    select(hit);
    const wire = doc.wires.find((item) => item.id === hit.wireId);
    const point = view.getWorldPoint(event.clientX, event.clientY);
    const segment = wire && point && wireDragSegment(wire, point);
    if (!segment) return;
    drag = { kind: 'wire', id: wire.id, before: copy(doc),
      cursor: point, segment,
      moved: false, view };
    if (view.controls) view.controls.enabled = false;
    view.canvas.setPointerCapture(event.pointerId);
    (view === scene ? viewport : $('schematicViewport')).classList.add('is-dragging');
  } else select(null);
}

function pointerMove(event, view) {
  if (drag) {
    if (drag.pinClick) {
      if (Math.hypot(event.clientX - drag.downX, event.clientY - drag.downY) < 5) return;
      select({ kind: 'component', componentId: drag.id });
      delete drag.pinClick;
    }
    if (drag.kind === 'wire') {
      const wire = doc.wires.find((item) => item.id === drag.id);
      const point = drag.view.getWorldPoint(event.clientX, event.clientY);
      if (!wire || !point) return;
      const b = drag.view.boardBounds;
      const { route, index, axis } = drag.segment;
      const bounds = axis === 'x' ? [b.minX, b.maxX] : [b.minY, b.maxY];
      const delta = point[axis] - drag.cursor[axis];
      if (!drag.moved && snapEditorCoordinate(delta) === 0) return;
      const value = Math.max(bounds[0], Math.min(bounds[1], snapEditorCoordinate(route[index][axis] + delta)));
      const next = [...route.slice(1, Math.max(1, index)), { ...route[index], [axis]: value },
        { ...route[index + 1], [axis]: value }, ...route.slice(index + 2, -1)];
      if (JSON.stringify(next) !== JSON.stringify(wire.points ?? wire.waypoints ?? [])) {
        wire.points = next;
        delete wire.waypoints;
        drag.moved = true;
        forEachView((item) => item.updateWire?.(wire.id, doc));
      }
      return;
    }
    const part = doc.components.find((item) => item.id === drag.id);
    const point = drag.view.getWorldPoint(event.clientX, event.clientY);
    if (!part || !point) return;
    const b = drag.view.boardBounds;
    const x = Math.max(b.minX, Math.min(b.maxX, snapEditorCoordinate(point.x + drag.offsetX)));
    const y = Math.max(b.minY, Math.min(b.maxY, snapEditorCoordinate(point.y + drag.offsetY)));
    if (x !== part.x || y !== part.y) {
      part.x = x; part.y = y; drag.moved = true;
      forEachView((item) => item.moveComponent(part.id, x, y, doc));
    }
    return;
  }
  const hit = view.hitTest(event.clientX, event.clientY);
  if (placing) view.setPlacementPreview?.(placementPreview, hit ? null : snappedPlacement(event.clientX, event.clientY, view));
  showTerminal(view, hit, event);
  view.setHover(hit);
  updateCursor(view, hit);
  if (wireStart) {
    const source = doc.components.find((part) => part.id === wireStart.componentId);
    const from = getPinWorldPosition(source, wireStart.pin);
    const to = hit?.kind === 'pin'
      ? getPinWorldPosition(doc.components.find((part) => part.id === hit.componentId), hit.pin)
      : view.getWorldPoint(event.clientX, event.clientY);
    sharedWirePreview(from, to);
  }
}

function pointerUp(event) {
  if (!drag) return;
  const view = drag.view;
  if (view.canvas.hasPointerCapture(event.pointerId)) view.canvas.releasePointerCapture(event.pointerId);
  if (view.controls) view.controls.enabled = true;
  if (drag.moved) {
    undoStack.push(drag.before);
    if (undoStack.length > 60) undoStack.shift();
    redoStack.length = 0;
    refresh({ resetState: false });
    status(drag.kind === 'wire' ? 'Wire route moved' : 'Component moved');
  }
  const pinClick = drag.pinClick;
  drag = null;
  if (pinClick && event.type === 'pointerup') connectPin(pinClick);
  const hit = view.hitTest(event.clientX, event.clientY);
  updateCursor(view, hit);
  (view === scene ? viewport : $('schematicViewport')).classList.remove('is-dragging');
  updateButtons();
}

function validate(input) {
  if (!input || !Array.isArray(input.components) || !Array.isArray(input.wires) ||
    input.components.length > 500 || input.wires.length > 1000) {
    throw new Error('Invalid or oversized circuit file.');
  }
  const ids = new Set();
  const components = input.components.map((raw) => {
    const def = getComponentDefinition(raw.type);
    if (!def || typeof raw.id !== 'string' || ids.has(raw.id) ||
      !Number.isFinite(raw.x) || !Number.isFinite(raw.y)) {
      throw new Error('Invalid component in circuit file.');
    }
    ids.add(raw.id);
    const params = { ...def.defaults };
    for (const [key, fallback] of Object.entries(def.defaults)) {
      const value = raw.params?.[key];
      if (typeof value === typeof fallback && (typeof value !== 'number' || Number.isFinite(value))) {
        params[key] = value;
      }
    }
    const avr = ['arduino_uno', 'arduino_nano'].includes(raw.type);
    const firmware = avr && raw.firmware ? normalizeUnoFirmware(raw.firmware) : null;
    if (avr && raw.firmware && !firmware) {
      throw new Error('The saved circuit contains invalid Uno firmware.');
    }
    return { id: raw.id, type: raw.type, x: raw.x, y: raw.y,
      rotation: [0, 90, 180, 270].includes(raw.rotation) ? raw.rotation : 0,
      name: typeof raw.name === 'string' ? raw.name.slice(0, 60) : '',
      partNumber: typeof raw.partNumber === 'string' ? raw.partNumber.slice(0, 40) : '',
      ...(isMosfetType(raw.type) && typeof raw.mosfetModel === 'string'
        ? { mosfetModel: raw.mosfetModel.slice(0, 40) } : {}),
      ...(isBjtType(raw.type) && typeof raw.bjtModel === 'string'
        ? { bjtModel: raw.bjtModel.slice(0, 40) } : {}),
      ...(hasElectricalCatalog(raw.type) && typeof raw.catalogPartId === 'string'
        ? { catalogPartId: raw.catalogPartId.slice(0, 160) } : {}),
      ...(firmware ? { firmware } : {}),
      ...(def.electricalModel === 'esp_board' && typeof raw.espSketch === 'string' && raw.espSketch.length <= 24000
        ? { espSketch: raw.espSketch } : {}),
      params };
  });
  const byId = new Map(components.map((part) => [part.id, part]));
  const wireIds = new Set();
  const wires = input.wires.map((raw) => {
    if (typeof raw.id !== 'string' || wireIds.has(raw.id)) throw new Error('Duplicate wire ID.');
    wireIds.add(raw.id);
    for (const ref of [raw.from, raw.to]) {
      const part = byId.get(ref?.componentId);
      if (!part || !getComponentDefinition(part.type).pins.some((pin) => pin.id === ref.pin)) {
        throw new Error('A wire references a missing terminal.');
      }
    }
    const points = raw.points || raw.waypoints || [];
    if (!Array.isArray(points) || points.length > 20 || points.some((p) =>
      !Number.isFinite(p.x) || !Number.isFinite(p.y))) throw new Error('Invalid wire waypoints.');
    return { id: raw.id, from: { ...raw.from }, to: { ...raw.to },
      points: points.map((p) => ({ x: p.x, y: p.y })) };
  });
  const rawBoardSize = input.boardSize;
  if (rawBoardSize !== undefined && (!rawBoardSize ||
    !Number.isFinite(rawBoardSize.width) || !Number.isFinite(rawBoardSize.height) ||
    rawBoardSize.width < MIN_BOARD_SIZE.width ||
    rawBoardSize.width > MAX_BOARD_SIZE.width ||
    rawBoardSize.height < MIN_BOARD_SIZE.height ||
    rawBoardSize.height > MAX_BOARD_SIZE.height)) {
    throw new Error('Invalid workspace size in circuit file.');
  }
  const result = { title: typeof input.title === 'string' ? input.title.slice(0, 80) : '',
    ...(rawBoardSize && { boardSize: normalizeBoardSize(rawBoardSize) }),
    components, wires };
  validateNativePcbData(input.pcb);
  result.pcb = normalizePcbRouting(result, input.pcb);
  return result;
}

function openContents(contents, filename) {
  const incoming = validate(JSON.parse(contents));
  incoming.title ||= filename.replace(/\.json$/i, '');
  undoStack.push(copy(doc));
  redoStack.length = 0;
  unoFleet.clear();
  restore(incoming);
  cancelPendingAction();
  status(`Opened ${incoming.title}`);
}

function openEditablePcb(incoming) {
  undoStack.push(copy(doc));
  if (undoStack.length > 60) undoStack.shift();
  redoStack.length = 0;
  unoFleet.clear();
  cancelPendingAction();
  restore(incoming);
  pcbView?.resetView();
  if (!pcb3DNeedsUpdate) pcb3DView?.resetView();
  const warnings = incoming.pcb.native.warnings;
  status(`Opened ${incoming.title} · ${incoming.pcb.placements.length} footprints · ${incoming.pcb.traces.length} editable traces${warnings.length ? ` · ${warnings[0]}` : ''}`);
}

async function save() {
  const contents = JSON.stringify({ format: 'electron-field-circuit', version: 3, ...doc }, null, 2);
  try {
    if (window.circuitFiles?.save) {
      const result = await window.circuitFiles.save(contents);
      if (!result.canceled) status(`Saved ${result.path}`);
    } else {
      const url = URL.createObjectURL(new Blob([contents], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url; link.download = 'citadela-electron-circuit.json'; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      status('Circuit downloaded');
    }
  } catch (error) { status(`Could not save: ${error.message}`, true); }
}

async function exportCad() {
  try {
    if (doc.pcb?.native) throw new Error('Save this editable board as a Citadela project or use CNC Manufacturing to transfer it to CNC Designer.');
    const project = exportKiCadProject(doc, doc.pcb);
    if (window.circuitFiles?.saveCad) {
      const result = await window.circuitFiles.saveCad(project.filename,
        Array.from(project.bytes));
      if (result.canceled) return;
      status(`CAD project saved to ${result.path}${project.warnings.length
        ? ` · ${project.warnings.length} footprint notes in ZIP` : ''}`);
    } else {
      const url = URL.createObjectURL(new Blob([project.bytes], { type: 'application/zip' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = project.filename;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      status(`CAD project downloaded${project.warnings.length
        ? ` · ${project.warnings.length} footprint notes in ZIP` : ''}`);
    }
  } catch (error) { status(`Could not export CAD: ${error.message}`, true); }
}

async function exportSvg() {
  try {
    const pcb = exportPcbSvg(doc, doc.pcb);
    if (window.circuitFiles?.savePcbSvg) {
      const result = await window.circuitFiles.savePcbSvg(pcb.filename, pcb.contents);
      if (!result.canceled) status(`PCB SVG saved to ${result.path} · ${pcb.layer}`);
      return;
    }
    const url = URL.createObjectURL(new Blob([pcb.contents], { type: 'image/svg+xml' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = pcb.filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    status(`PCB SVG downloaded · ${pcb.layer}`);
  } catch (error) { status(`Could not export PCB SVG: ${error.message}`, true); }
}

async function saveGcode(job) {
  const label = job.stages ? 'CNC job' : 'G-code';
  const filename = job.stages ? 'Citadela-CNC-Job.citadela-cnc' : job.file;
  try {
    if (window.circuitFiles?.saveGcode) {
      const result = await window.circuitFiles.saveGcode(filename, job.text);
      if (!result.canceled) status(`${label} saved to ${result.path}`);
      return;
    }
    const url = URL.createObjectURL(new Blob([job.text], { type: 'text/plain' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    status(`${label} downloaded · ${filename}`);
  } catch (error) { status(`Could not export ${label}: ${error.message}`, true); }
}

async function open() {
  try {
    if (window.circuitFiles?.open) {
      const result = await window.circuitFiles.open();
      if (!result.canceled) openContents(result.contents, result.path.split(/[\\/]/).pop());
    } else $('loadFile').click();
  } catch (error) { status(`Could not open: ${error.message}`, true); }
}

function frame(now) {
  // Give an open editor dialog a paint opportunity between circuit updates.
  if (now - lastFrame < 64 && document.querySelector('dialog[open]')) {
    frameId = requestAnimationFrame(frame);
    return;
  }
  const dt = Math.max(0, (now - lastFrame) / 1000);
  lastFrame = now;
  const atHome = document.body.classList.contains('on-launch');
  const liveCircuit = ['preview', 'schematic', 'pcb'].includes(activeTab) || ideSimulationVisible() || previewObserving;
  if (!atHome && liveCircuit && !remotePreview && running && !drag) {
    try {
      const frameStarted = performance.now();
      const report = modelClock.advance(dt, visualSettings.timeScale, (step) => {
        if (performance.now() - frameStarted > 14) return false;
        solveStep(step);
      }, (modelTime) => Math.min(solverStepLimit, MIN_SOLVER_STEP_SECONDS +
        Math.max(0, modelTime - lastCircuitChangeTime)));
      if (report.steps) {
        presentAnalysis();
        publishSimulationFrame();
      }
      const feedback = $('timeScaleFeedback');
      feedback.hidden = !report.limited;
      if (report.limited) {
        feedback.textContent = `Solver delivered ${Number(report.effectiveRate.toPrecision(2))}× this frame. Circuit and particles slowed together.`;
      }
    } catch (error) {
      console.error(error);
      running = false;
      $('toggleSimulation').classList.add('is-paused');
      $('toggleSimulation').setAttribute('aria-label', 'Resume simulation');
      document.querySelector('.run-label').textContent = 'Resume';
      status(`Analysis paused: ${error.message}`, true);
    }
    $('simulationTime').textContent = formatModelTime(modelClock.simulatedSeconds);
  }
  if (ideSimulationVisible()) { ide?.sync(); espFirmwareBench?.sync(); }
  if (!atHome && (activeTab === 'preview' || previewOnly || ideSimulationVisible())) scene.render(modelClock.simulatedSeconds);
  else if (activeTab === 'schematic') schematic?.render(scene.getSignalWires());
  else if (activeTab === 'pcb' && pcbViewMode === '3d') pcb3DView?.render();
  if (activeTab === 'preview') updateElectronFlowReadout();
  frameId = requestAnimationFrame(frame);
}

const terminalTooltips = new WeakMap();
function showTerminal(view, hit, event) {
  const tooltip = terminalTooltips.get(view);
  if (!tooltip) return;
  const part = hit?.kind === 'pin' && doc.components.find(({ id }) => id === hit.componentId);
  const name = part && terminalName(part.type, hit.pin);
  tooltip.hidden = !name;
  if (!name) return;
  const bounds = tooltip.parentElement.getBoundingClientRect();
  tooltip.textContent = name;
  tooltip.style.left = `${Math.max(4, Math.min(event.clientX - bounds.left + 12, bounds.width - tooltip.offsetWidth - 5))}px`;
  tooltip.style.top = `${Math.max(4, Math.min(event.clientY - bounds.top + 13, bounds.height - tooltip.offsetHeight - 5))}px`;
}

function bindEditor(view, container) {
  const tooltip = document.createElement('span');
  tooltip.className = 'terminal-name';
  tooltip.setAttribute('role', 'tooltip');
  tooltip.hidden = true;
  container.append(tooltip);
  terminalTooltips.set(view, tooltip);
  view.canvas.addEventListener('pointerleave', () => {
    tooltip.hidden = true;
    view.setPlacementPreview?.(placementPreview, null);
  });
  view.canvas.addEventListener('pointerdown', (event) => pointerDown(event, view), true);
  view.canvas.addEventListener('pointermove', (event) => pointerMove(event, view), true);
  view.canvas.addEventListener('pointerup', pointerUp, true);
  view.canvas.addEventListener('pointercancel', pointerUp, true);
  view.canvas.addEventListener('keydown', (event) => {
    const body = event.target.closest?.('[data-hit-kind="component"]');
    if (!body || (event.key !== 'Enter' && event.key !== ' ')) return;
    event.preventDefault();
    event.stopPropagation();
    cancelPendingAction();
    select({ kind: 'component', componentId: body.dataset.componentId });
  });
  view.canvas.addEventListener('dblclick', (event) => {
    const hit = view.hitTest(event.clientX, event.clientY);
    const part = hit?.kind === 'component'
      ? doc.components.find((item) => item.id === hit.componentId) : null;
    if (!part) return;
    event.preventDefault();
    select({ kind: 'component', componentId: part.id });
    if (!ideSimulationVisible()) switchView('preview');
    scene?.focusComponent?.(part.id);
    status(`Inspecting ${part.name || getComponentDefinition(part.type).label} inside`);
  });
  container.addEventListener('dragover', (event) => event.preventDefault());
  container.addEventListener('drop', (event) => {
    event.preventDefault();
    const type = event.dataTransfer.getData('text/x-electron-field-type');
    const { clientX, clientY } = event;
    const drop = (key) => {
      cancelPendingAction();
      place(key, clientX, clientY, view);
    };
    if (!pickCatalogPart(type, drop) && (getComponentDefinition(type) || templateForPlacement(type))) drop(type);
  });
}

function start() {
  const startup = previewOnly ? null : window.citadelaStartup;
  if (startup) {
    document.body.dataset.startup = 'waiting';
    startup.onReveal((state) => {
      document.body.dataset.startup = state === 'underlay' ? 'revealing' : 'ready';
      if (state !== 'underlay') performance.mark('citadela-splash-finished');
    });
    startup.report('workspace');
  }
  try {
    syncVisualControls();
    if (previewOnly) document.body.classList.add('popout-preview');
    else {
      palette();
      installTutorials(selectedPart, () => customPartTemplates, () => activeTab);
      updateButtons();
    }
    startup?.report?.('graphics');
    scene = createEditorScene(viewport);
    scene.setWireCrossSectionMm2?.(visualSettings.wireAreaMm2);
    scene.setElectronDensityEnabled?.(visualSettings.electronDensityLayer);
    scene.setElectronFlowEnabled?.(visualSettings.electronFlowLayer);
    scene.setFlowView(visualSettings.flowView, visualSettings.wirePermittivity);
    scene.setElectronChargeColorEnabled?.(visualSettings.electronChargeColorLayer);
    scene.setParticleSizeScale?.(visualSettings.particleSizeScale);
    scene.setRealisticComponentsEnabled?.(visualSettings.componentExteriors);
    scene.setMagneticFieldEnabled?.(visualSettings.magneticField);
    if (!previewOnly) {
      startup?.report?.('tools');
      schematic = createSchematicView($('schematicViewport'));
      pcbView = createPcbView({
        container: $('pcbViewport'),
        getDocument: () => doc,
        onChange: commitPcbLayout,
        onSelect: (value) => selectPcb(value, true),
      });
      pcb3DView = createPcb3DView($('pcb3dViewport'), {
        getDocument: () => doc,
        onSelect: (value) => selectPcb(value),
        onChange: commitPcbLayout,
      });
      cnc = createCncWorkspace({ getDocument: () => doc,
        openPreview: () => switchView('cnc'), save: saveGcode });
      optical = createOpticalMill({
        command: (action, data) => window.cncMachine?.command(action, data),
        subscribe: window.cncMachine?.onEvent,
        getProgram: () => cnc.inspectionSource(),
        previewProgram: (program) => cnc.previewOptical(program),
        openMachine: () => { switchView('cnc'); $('cncMachineTab').click(); },
      });
      cncDesigner = createCncDesigner({
        getPcb: () => doc.pcb, openPreview: (job) => cnc.previewDesign(job), save: saveGcode,
        openBoard: openEditablePcb,
        getWorkSystem: cnc.activeWorkSystem,
        getPcbMillingSettings: () => {
          if (!$('pcbMillingSettings').checkValidity()) throw new Error('Review the bit and pass settings in PCB → CNC Manufacturing.');
          return cnc.readMillingSettings();
        },
        async saveSvg(file, text) {
          if (window.circuitFiles?.savePcbSvg) return window.circuitFiles.savePcbSvg(file, text);
          const url = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' }));
          const link = document.createElement('a');
          link.href = url;
          link.download = file;
          link.click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        },
      });
      bindEditor(scene, viewport);
      bindEditor(schematic, $('schematicViewport'));
      installUpdatePanel();
      if (window.citadelaWindow?.customChrome) {
        const controls = $('citadelaWindowControls');
        controls.hidden = false;
        document.body.classList.add('citadela-chrome');
        controls.addEventListener('click', (event) => {
          const button = event.target.closest('[data-window-action]');
          if (button) window.citadelaWindow.control(button.dataset.windowAction);
        });
      }
      espFirmwareBench = createEspFirmwareBench({
        getDocument: () => doc, getReadouts: () => analysis?.componentReadouts,
        report: (message) => { $('ideStatus').textContent = message; },
      });
      ide = createCitadelaIde({
        espFirmware: espFirmwareBench,
        activateSimulation(next) {
          const stage = document.querySelector('.stage');
          stage.dataset.ideView = next;
          stage.style.setProperty('--ide-header-height', `${$('ideViewport').querySelector('header').offsetHeight}px`);
          if (next === 'simulation') requestAnimationFrame(() => { scene.resize(); inspector(); });
        },
        getDocument: () => doc,
        placeBoard: preparePart,
        installSketch(id, source, compiled) {
          const part = doc.components.find((component) => component.id === id);
          if (!part) throw new Error('The board was removed while preparing the sketch.');
          if (['arduino_uno', 'arduino_nano'].includes(part.type)) {
            const firmware = normalizeUnoFirmware({ hex: compiled?.hex, source });
            if (!firmware) throw new Error('The selected board did not compile to ATmega328P firmware.');
            commit(() => { part.firmware = firmware; });
            unoFleet.get(id)?.boot();
          } else {
            parseEspSketch(source, getComponentDefinition(part.type));
            commit(() => { part.espSketch = source; });
            espRuntimes.get(id)?.runtime.boot();
          }
          if (!running) $('toggleSimulation').click();
        },
        stopSketch(id) {
          espFirmwareBench.stop(id);
          const part = doc.components.find((component) => component.id === id);
          if (part) commit(() => { delete part.firmware; delete part.espSketch; });
        },
        getRuntime: (id) => espFirmwareBench.getRuntime(id) ?? unoFleet.get(id) ?? espRuntimes.get(id)?.runtime,
        getVoltage: (id, pin) => analysis?.componentReadouts?.[id]?.pinVoltages?.[pin],
        setPin(id, pin, mode) {
          const part = doc.components.find((component) => component.id === id);
          if (part && /^io\d+$/.test(pin) && Object.hasOwn(part.params, pin)) commit(() => { part.params[pin] = mode; });
        },
        snapshot(id) {
          const components = doc.components.slice(0, 48).map(({ id, type, name, x, y }) => ({
            id, type, name, x, y, pins: getComponentDefinition(type).pins.map((pin) => [pin.id, pin.label]),
          }));
          const context = JSON.stringify({ boardId: id || null, components,
            wires: doc.wires.slice(0, 120).map(({ from, to }) => [from, to]) });
          scene.render(modelClock.simulatedSeconds);
          const shot = document.createElement('canvas');
          shot.width = 640;
          shot.height = Math.max(1, Math.min(640, Math.round(640 * scene.canvas.height / Math.max(1, scene.canvas.width))));
          shot.getContext('2d').drawImage(scene.canvas, 0, 0, shot.width, shot.height);
          return { context: context.length <= 18000 ? context : JSON.stringify({ boardId: id, components: components.slice(0, 12), wires: doc.wires.slice(0, 50) }),
            image: shot.toDataURL('image/jpeg', .55).split(',')[1] };
        },
        pause: () => $('toggleSimulation').click(),
        ensureRunning: () => { if (!running) $('toggleSimulation').click(); },
      });
    }
    installAppearance(() => {
      scene.refreshColors();
      pcb3DView?.update();
    });
    startup?.report?.('circuit');
    refresh();
    if (!previewOnly) {
      updateInteractionState();
      unsubscribeObserving = window.previewSync?.onObserving?.((observing) => {
        previewObserving = observing;
        if (observing) publishPreview();
      });
    }
    else {
      const applySnapshot = (snapshot) => {
        if (!snapshot) return;
        if (snapshot.previewRevision < previewRevision) return;
        try {
          const nextDocument = validate(snapshot);
          if (snapshot.previewSettings) applyVisualSettings(snapshot.previewSettings,
            { publish: false });
          if (JSON.stringify(nextDocument) !== JSON.stringify(doc)) {
            doc = nextDocument;
            refresh();
          }
          previewRevision = snapshot.previewRevision ?? 0;
        }
        catch (error) { status(`Preview sync failed: ${error.message}`, true); }
      };
      unsubscribePreview = window.previewSync?.onDocument(applySnapshot) || null;
      unsubscribeSimulation = window.previewSync?.onSimulation?.((snapshot) => {
        if (snapshot.revision !== previewRevision) return;
        analysis = snapshot.analysis;
        thermalState = snapshot.thermal;
        modelClock.reset(analysis.state.time);
        $('simulationTime').textContent = formatModelTime(modelClock.simulatedSeconds);
        presentAnalysis();
        scene.applyMotionSnapshot(snapshot.motion);
      });
      if (window.previewSync?.latest) {
        window.previewSync.latest().then(applySnapshot).catch(console.error);
      }
    }
    frameId = requestAnimationFrame(frame);
    if (startup) {
      performance.mark('citadela-workspace-ready');
      startup.report('ready');
    }
  } catch (error) {
    console.error(error);
    status(error.message, true);
    $('densityStatus').textContent = 'VIEWER UNAVAILABLE';
    startup?.report?.('degraded');
  }
}

$('paletteSearch').addEventListener('input', palette);
$('exportLibraryDatabase').addEventListener('click', async () => {
  if (!window.libraryDatabase?.export) {
    status('Access database export needs the desktop app.', true);
    return;
  }
  try {
    const result = await window.libraryDatabase.export(createLibraryDatabase(customPartTemplates));
    if (!result?.canceled) status(`Component library exported to ${result.path}`);
  } catch (error) { status(`Could not export library: ${error.message}`, true); }
});
$('importLibraryDatabase').addEventListener('click', async () => {
  if (!window.libraryDatabase?.import) {
    status('Access database import needs the desktop app.', true);
    return;
  }
  try {
    const result = await window.libraryDatabase.import();
    if (result?.canceled) return;
    const imported = importLibraryDatabase(result.library, customPartTemplates,
      { mode: 'merge' });
    if (saveCustomPartTemplates(imported.templates)) {
      status(`Library imported: ${imported.added} added, ${imported.updated} updated.`);
    }
  } catch (error) { status(`Could not import library: ${error.message}`, true); }
});
const customPartDialog = $('customPartDialog');
const customPartModelSelect = $('customPartBaseType');
let editingCustomPartId = null;
const customPartGroups = new Map();
for (const part of COMPONENT_LIST) {
  if (!customPartGroups.has(part.category)) {
    const group = document.createElement('optgroup');
    group.label = part.category;
    customPartGroups.set(part.category, group);
    customPartModelSelect.append(group);
  }
  customPartGroups.get(part.category).append(new Option(part.label, part.type));
}
customPartModelSelect.value = 'resistor';
function renderCustomPartParams(saved = null) {
  const holder = $('customPartParams');
  holder.replaceChildren();
  const definition = getComponentDefinition(customPartModelSelect.value);
  if (!definition) return;
  for (const [key, fallback] of Object.entries(definition.defaults)) {
    const field = document.createElement('div');
    field.className = `custom-part-param${typeof fallback === 'boolean' ? ' is-boolean' : ''}`;
    const label = document.createElement('label');
    label.textContent = `${paramLabels[key] || titleCase(key)}${units[key] ? ` (${units[key]})` : ''}`;
    const input = document.createElement('input');
    input.id = `customPartParam-${key}`;
    input.dataset.paramKey = key;
    label.htmlFor = input.id;
    const value = saved && typeof saved[key] === typeof fallback ? saved[key] : fallback;
    if (typeof fallback === 'boolean') {
      input.type = 'checkbox';
      input.checked = value;
      field.append(input, label);
    } else {
      input.type = key === 'color' ? 'color' : typeof fallback === 'number' ? 'number' : 'text';
      if (input.type === 'number') { input.step = 'any'; input.required = true; }
      input.value = String(value);
      field.append(label, input);
    }
    holder.append(field);
  }
}
function readCustomPartParams() {
  const definition = getComponentDefinition(customPartModelSelect.value);
  if (!definition) throw new Error('Choose a supported electrical model.');
  const params = {};
  for (const [key, fallback] of Object.entries(definition.defaults)) {
    const input = Array.from($('customPartParams').querySelectorAll('[data-param-key]'))
      .find((element) => element.dataset.paramKey === key);
    if (!input) throw new Error(`Missing value for ${titleCase(key)}.`);
    if (typeof fallback === 'boolean') params[key] = input.checked;
    else if (typeof fallback === 'number') {
      if (!input.value.trim() || !Number.isFinite(Number(input.value))) {
        throw new Error(`Enter a valid number for ${paramLabels[key] || titleCase(key)}.`);
      }
      params[key] = Number(input.value);
    } else params[key] = input.value;
  }
  return params;
}
function openCustomPartEditor(template = null) {
  editingCustomPartId = template?.id ?? null;
  $('customPartForm').reset();
  $('customPartTitle').textContent = template ? 'Edit your part' : 'Add your part';
  $('saveCustomPart').textContent = template ? 'Save changes' : 'Add to library';
  $('customPartName').value = template?.name ?? '';
  $('customPartNumber').value = template?.partNumber ?? '';
  customPartModelSelect.value = template?.baseType ?? 'resistor';
  renderCustomPartParams(template?.params);
  $('customPartParamDetails').open = true;
  $('customPartError').hidden = true;
  customPartDialog.showModal();
  $('customPartName').focus();
}
$('openCustomPartDialog').addEventListener('click', () => openCustomPartEditor());
customPartModelSelect.addEventListener('change', () => renderCustomPartParams());
$('closeCustomPartDialog').addEventListener('click', () => customPartDialog.close());
$('cancelCustomPart').addEventListener('click', () => customPartDialog.close());
$('customPartForm').addEventListener('submit', (event) => {
  event.preventDefault();
  const error = $('customPartError');
  const baseType = customPartModelSelect.value;
  let template;
  try {
    template = normalizeCustomPartTemplate({
      id: editingCustomPartId ?? freshId('custom-part'),
      name: $('customPartName').value,
      partNumber: $('customPartNumber').value,
      baseType,
      params: readCustomPartParams(),
    });
    if (!template) throw new Error('Check the name, part number, model, and values.');
    if (!editingCustomPartId && customPartTemplates.length >= MAX_CUSTOM_PART_TEMPLATES) {
      throw new Error('Your part library is full.');
    }
  } catch (reason) {
    error.textContent = reason.message;
    error.hidden = false;
    return;
  }
  const next = editingCustomPartId
    ? customPartTemplates.map((entry) => entry.id === editingCustomPartId ? template : entry)
    : [...customPartTemplates, template];
  if (!saveCustomPartTemplates(next)) {
    error.textContent = 'Could not save your part library on this Mac.';
    error.hidden = false;
    return;
  }
  customPartDialog.close();
  status(`${template.name} ${editingCustomPartId ? 'updated in' : 'added to'} your library`);
  editingCustomPartId = null;
});
$('timeScale').addEventListener('input', (event) => {
  applyVisualSettings({ timeScale: timeScaleFromSlider(event.target.value) }, { publish: false });
});
$('timeScale').addEventListener('change', () => {
  publishPreview();
  status(`Circuit time set to ${formatTimeScale(visualSettings.timeScale)}`);
});
$('realTimeSpeed').addEventListener('click', () => {
  applyVisualSettings({ timeScale: 1 });
  status('Simulation speed set to real time');
});
$('wirePermittivity').addEventListener('change', (event) => {
  const value = Number(event.target.value);
  if (event.target.value === '' || !Number.isFinite(value) || value < 1 || value > 20) {
    syncVisualControls();
    status('Effective permittivity must be between 1 and 20', true);
    return;
  }
  applyVisualSettings({ wirePermittivity: value });
  status(`Wire delay estimate uses εeff ${visualSettings.wirePermittivity.toFixed(2)}`);
});
$('wireArea').addEventListener('change', (event) => {
  const value = Number(event.target.value);
  if (event.target.value === '' || !Number.isFinite(value) || value < 0.05 || value > 20) {
    syncVisualControls();
    status('Copper wire area must be between 0.05 and 20 mm²', true);
    return;
  }
  applyVisualSettings({ wireAreaMm2: value });
  status(`Copper wire cross section set to ${visualSettings.wireAreaMm2} mm²`);
});
$('electronDensityLayer').addEventListener('change', (event) => {
  applyVisualSettings({ electronDensityLayer: event.target.checked });
  status(event.target.checked ? 'Conduction electron density on' : 'Conduction electron density off');
});
$('electronFlowLayer').addEventListener('change', (event) => {
  applyVisualSettings({ electronFlowLayer: event.target.checked });
  updateElectronFlowReadout();
  status(event.target.checked ? 'Flow overlay on' : 'Flow overlay off');
});
$('flowView').addEventListener('change', (event) => {
  const mode = event.target.value;
  applyVisualSettings({ flowView: mode });
  if (mode === 'carrier') switchView('preview');
  status(mode === 'signal' ? 'Signal pulses with expanded transit time' : 'Physical electron drift in the 3D view');
});
$('inspectElectrons').addEventListener('click', inspectElectrons);
$('electronChargeColorLayer').addEventListener('change', (event) => {
  applyVisualSettings({ electronChargeColorLayer: event.target.checked });
  updateElectronFlowReadout();
  status(event.target.checked ? 'Charging colors on' : 'Charging colors off');
});
$('particleSizeScale').addEventListener('input', (event) => {
  applyVisualSettings({ particleSizeScale: Number(event.target.value) }, { publish: false });
});
$('particleSizeScale').addEventListener('change', () => {
  publishPreview();
  status(`Particle size ${formatParticleSizeScale(visualSettings.particleSizeScale)}`);
});
for (const dimension of ['Width', 'Height']) {
  const input = $(`board${dimension}`);
  input.addEventListener('input', () => {
    $(`board${dimension}Value`).textContent = boardSizeText(Number(input.value));
  });
  input.addEventListener('change', commitBoardSize);
}
$('fitBoardToCircuit').addEventListener('click', () => {
  const boardSize = normalizeBoardSize(minimumBoardSizeForDocument(doc));
  commit(() => { doc.boardSize = boardSize; }, { resetState: false });
  syncBoardControls();
  status(`Workspace fitted to ${boardSize.width} × ${boardSize.height} cm`);
});
$('temperatureLayer').addEventListener('change', (event) => {
  applyVisualSettings({ temperatureLayer: event.target.checked });
  status(event.target.checked ? 'Temperature layer on' : 'Temperature layer off');
});
$('magneticField').addEventListener('change', (event) => {
  applyVisualSettings({ magneticField: event.target.checked });
  status(event.target.checked ? 'Magnetic field on' : 'Magnetic field off');
});
$('componentExteriors').addEventListener('change', (event) => {
  applyVisualSettings({ componentExteriors: event.target.checked });
  status(event.target.checked ? 'Component exteriors on' : 'Component exteriors off');
});
$('ambientTemp').addEventListener('change', (event) => {
  if (event.target.value === '') { syncVisualControls(); return; }
  applyVisualSettings({ ambientC: Number(event.target.value) });
  status(`Ambient temperature set to ${visualSettings.ambientC} °C`);
});
$('undoButton').addEventListener('click', undo);
$('redoButton').addEventListener('click', redo);
$('rotateButton').addEventListener('click', rotateSelected);
$('resetView').addEventListener('click', () => activeTab === 'pcb'
  ? pcbViewMode === '3d' ? pcb3DView?.resetView() : pcbView?.resetView()
  : activeTab === 'cnc' ? cnc?.fit() : activeTab === 'designer' ? cncDesigner?.fit()
    : activeTab === 'optical' ? optical?.fit() : activeEditor()?.resetView());
$('showDisplaySettings').addEventListener('click', () => {
  document.querySelector('.visual-settings').scrollIntoView({ behavior: 'smooth', block: 'start' });
});
$('closeElectronMicroscope').addEventListener('click', closeElectronMicroscope);
$('previewTab').addEventListener('click', () => switchView('preview'));
$('schematicTab').addEventListener('click', () => switchView('schematic'));
$('pcbTab').addEventListener('click', () => switchView('pcb'));
$('ideTab').addEventListener('click', () => switchView('ide'));
installViewNavigation(document.querySelector('.view-tabs-group'), $('accountsButton'));
const docCaptureBar = document.createElement('div');
docCaptureBar.id = 'docCaptureBar'; docCaptureBar.className = 'doc-capture-bar'; docCaptureBar.hidden = true;
docCaptureBar.innerHTML = '<span>Orbit and zoom to frame the picture.</span><button class="pcb-tool pcb-route-tool" type="button">Capture view</button><button class="pcb-tool" type="button">Cancel</button>';
for (const [index, button] of [...docCaptureBar.querySelectorAll('button')].entries()) button.addEventListener('click', () => finishDocumentCapture(index === 0));
document.querySelector('.stage').append(docCaptureBar);
browserStudio = createBrowserStudio($('browserViewport'), $('browserWorkbenchTabs'), {
  activate: () => { if (activeTab !== 'browser') switchView('browser'); }, transfer: receiveBrowserContent,
});
if (!previewOnly) installBrowserDownloadPrompt(openDownloadedModel, status);
getAccounts();
contextToolbar.show(activeTab);
for (const name of Object.keys(additionalViews)) $(`${name}Tab`).addEventListener('click', () => {
  if (name === 'browser') {
    if (activeTab !== 'browser') switchView('browser');
    browserStudio.newTab();
  } else switchView(name);
});
$('cncBoardImportFiles').addEventListener('change', (event) => {
  const files = [...event.target.files];
  if (files.length) void getProjectStudio().addSourceFiles('pcb/source', files).catch((error) => status(error.message, true));
}, { capture: true });
$('cncDesignerTab').addEventListener('click', () => switchView('designer'));
$('cncTab').addEventListener('click', () => switchView('cnc'));
$('opticalTab').addEventListener('click', () => switchView('optical'));
$('cncBackToSetup').addEventListener('click', () => {
  if (cnc?.isDesignerJob()) { switchView('designer'); return; }
  switchView('pcb');
  pcbView?.showSidebar('cnc');
});
$('pcbView2d').addEventListener('click', () => setPcbViewMode('2d'));
$('pcbView3d').addEventListener('click', () => setPcbViewMode('3d'));
$('pcbBareBoard').addEventListener('click', (event) => togglePcbPresentation(event.currentTarget, 'bareBoard'));
$('pcbIsolationPreview').addEventListener('click', (event) => togglePcbPresentation(event.currentTarget, 'showIsolation'));
$('pcbSelectedIsolation').addEventListener('change', (event) => {
  const input = event.currentTarget;
  try {
    if (!input.value || !input.validity.valid) throw new Error('Trace isolation must be 0–5 mm.');
    commit(() => {
      doc.pcb = updatePcbTrace(doc, doc.pcb, pcbSelectedTraceId, { isolation: input.valueAsNumber });
    }, { resetState: false });
    status('Trace isolation updated');
  } catch (error) {
    updateSelectedTraceIsolation();
    status(error.message, true);
  }
});
$('pcbExportSvg').addEventListener('click', exportSvg);
$('pcbSendToDesigner').addEventListener('click', () => {
  const form = $('pcbMillingSettings');
  if (!form.reportValidity()) return;
  const values = cnc.readMillingSettings();
  try {
    const design = createPcbCncDesign(doc, values);
    const diameter = effectiveCutDiameter(values);
    if (!Number.isFinite(diameter) || diameter < .05) throw new Error('Use an effective bit diameter of at least 0.05 mm for the designer.');
    if (cncDesigner.importPcb(design, { diameter, stepDown: values.stepDown, clearance: values.clearance,
      feed: values.feed, plunge: values.plunge, spindle: values.spindle }, design.notice)) switchView('designer');
  } catch (error) { status(error.message, true); }
});
$('popoutPreview').addEventListener('click', async () => {
  if (!window.previewSync?.open) {
    status('Separate preview requires the desktop app', true);
    return;
  }
  try { await window.previewSync.open(); status('3D preview window opened'); }
  catch (error) { status(`Could not open preview: ${error.message}`, true); }
});
$('saveCircuit').addEventListener('click', save);
$('exportCad').addEventListener('click', exportCad);
$('loadCircuit').addEventListener('click', open);
const schemeAssistantDialog = $('schemeAssistantDialog');
const schemeAssistantStatus = $('schemeAssistantStatus');
const schemeModel = $('schemeModel');
const schemeActivity = createSchemeAiActivity();
const SCHEME_MODEL_STORAGE_KEY = 'citadela-local-ai-model';
let schemeGeneration = 0;
let schemeTypingTimer = null;
let pendingSchemeEdit;
window.localAI?.onActivity(({ requestId, message }) => {
  if (schemeAssistantDialog.open && requestId === schemeGeneration) schemeActivity.record(message);
});
schemeAssistantDialog.addEventListener('close', () => {
  schemeGeneration += 1;
  clearTimeout(schemeTypingTimer);
  schemeAssistantDialog.classList.remove('is-typing');
  $('generateScheme').disabled = true;
  schemeModel.disabled = true;
  $('schemeAssistantForm').removeAttribute('aria-busy');
  schemeActivity.setVisible(false);
});
function setSchemeAssistantStatus(message, isError = false) {
  schemeAssistantStatus.textContent = message;
  schemeAssistantStatus.hidden = !message;
  schemeAssistantStatus.classList.toggle('is-error', isError);
}
function updateSchemeAssistantAction() {
  const button = $('generateScheme');
  button.textContent = isEditRequest($('schemePrompt').value, doc)
    ? 'Preview edit ' : 'Build circuit ';
  const arrow = document.createElement('span');
  arrow.setAttribute('aria-hidden', 'true');
  arrow.textContent = '→';
  button.appendChild(arrow);
}

async function refreshSchemeModels() {
  const generation = schemeGeneration;
  const button = $('generateScheme');
  schemeModel.disabled = true;
  button.disabled = true;
  schemeModel.replaceChildren(new Option('Loading models…', ''));
  try {
    const available = await window.localAI?.models?.();
    if (!schemeAssistantDialog.open || generation !== schemeGeneration) return;
    if (!available?.models?.length) {
      throw new Error(available?.reason || 'No local models are available.');
    }
    let saved = null;
    try { saved = localStorage.getItem(SCHEME_MODEL_STORAGE_KEY); } catch { /* Optional preference. */ }
    schemeModel.replaceChildren(...available.models.map((name) => new Option(name, name)));
    schemeModel.value = available.models.includes(saved) ? saved : available.defaultModel;
    schemeModel.disabled = false;
    button.disabled = Boolean(pendingSchemeEdit);
  } catch (error) {
    if (!schemeAssistantDialog.open || generation !== schemeGeneration) return;
    schemeModel.replaceChildren(new Option('No models available', ''));
    setSchemeAssistantStatus(error.message, true);
  }
}

$('openSchemeAssistant').addEventListener('click', () => {
  setSchemeAssistantStatus(pendingSchemeEdit ? 'Review the draft before applying it to your schematic.' : '');
  updateSchemeAssistantAction();
  schemeAssistantDialog.showModal();
  schemeActivity.setVisible(true);
  $('schemePrompt').focus();
  void refreshSchemeModels();
});
$('openSchemeActivity').addEventListener('click', () => {
  $('openSchemeAssistant').click();
  $('schemeAiActivity').open = true;
  $('schemeAiActivity').scrollIntoView({ block: 'nearest' });
});
$('closeSchemeAssistant').addEventListener('click', () => schemeAssistantDialog.close());
$('schemeAiReject').addEventListener('click', () => {
  if (!pendingSchemeEdit) return;
  pendingSchemeEdit = null;
  schemeActivity.hideReview();
  schemeActivity.record('Edit rejected.');
  setSchemeAssistantStatus('Edit rejected.');
  $('generateScheme').disabled = schemeModel.disabled || !schemeModel.value;
});
$('schemeAiApprove').addEventListener('click', () => {
  const review = pendingSchemeEdit;
  if (!review) return;
  if (JSON.stringify(doc) !== JSON.stringify(review.base)) {
    setSchemeAssistantStatus('The open schematic changed. Reject this draft and request a new edit.', true);
    return;
  }
  pendingSchemeEdit = null;
  schemeActivity.hideReview();
  applySchemeActivityResult(review.generated, review.result, true);
});

function applySchemeActivityResult(generated, result, editing) {
  cancelPendingAction();
  commit(() => { doc = generated; });
  select(result.focusId && generated.components.some((part) => part.id === result.focusId)
    ? { kind: 'component', componentId: result.focusId } : null);
  switchView('schematic');
  schematic?.resetView?.();
  schemeActivity.record('Applied to the schematic. Reopen Ask AI to revisit the preview and activity.');
  schemeAssistantDialog.close();
  status(`${editing ? 'Updated' : 'Built'} ${generated.title} locally. ${result.summary}`);
}
schemeModel.addEventListener('change', () => {
  try { localStorage.setItem(SCHEME_MODEL_STORAGE_KEY, schemeModel.value); } catch { /* Optional preference. */ }
});
$('schemePrompt').addEventListener('input', () => {
  updateSchemeAssistantAction();
  schemeAssistantDialog.classList.add('is-typing');
  clearTimeout(schemeTypingTimer);
  schemeTypingTimer = setTimeout(() => schemeAssistantDialog.classList.remove('is-typing'), 550);
});
$('schemeAssistantForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const prompt = $('schemePrompt').value.trim();
  const selectedModel = schemeModel.value;
  if (!selectedModel || schemeModel.disabled || pendingSchemeEdit) return;
  if (!prompt) {
    setSchemeAssistantStatus('Describe the circuit you want to build.', true);
    $('schemePrompt').focus();
    return;
  }
  const button = $('generateScheme');
  const generationId = ++schemeGeneration;
  button.disabled = true;
  schemeModel.disabled = true;
  $('schemeAssistantForm').setAttribute('aria-busy', 'true');
  setSchemeAssistantStatus('Building your circuit locally…');
  schemeActivity.reset();
  $('openSchemeActivity').hidden = false;
  schemeActivity.record(`Using ${selectedModel} in Ollama. Reviewing your request and the local component catalog.`);
  let progressTimer = null;
  let progressStarted = 0;
  let progressPhase = '';
  const showModelProgress = (phase) => {
    if (generationId !== schemeGeneration) return;
    if (phase !== progressPhase) schemeActivity.record(phase);
    progressPhase = phase;
    if (!progressTimer) {
      progressStarted = Date.now();
      progressTimer = setInterval(() => {
        if (generationId === schemeGeneration) {
          setSchemeAssistantStatus(`${progressPhase} · ${Math.floor((Date.now() - progressStarted) / 1000)} s`);
        }
      }, 1000);
    }
    setSchemeAssistantStatus(`${progressPhase} · ${Math.floor((Date.now() - progressStarted) / 1000)} s`);
  };
  try {
    if (workflowGuest) { setSchemeAssistantStatus('Waiting for host approval…'); await authorizeWorkflowAI('circuit', prompt); }
    const isCurrent = () => generationId === schemeGeneration;
    const codeEdit = /^\s*(?:please\s+)?(?:program|write|rewrite|modify|update|change|edit)\b/i.test(prompt) &&
      /\b(?:arduino|uno|sketch|firmware)\b/i.test(prompt) && /\b(?:write|program|code|sketch|firmware)\b/i.test(prompt) &&
      doc.components.some(({ type }) => type === 'arduino_uno') && !/\b(?:add|insert|replace)\b/i.test(prompt);
    const editing = codeEdit || isEditRequest(prompt, doc);
    const library = aiComponentLibrary(prompt, customPartTemplates, editing ? doc : null);
    schemeActivity.record(`Library index · ${library.counts.types} circuit component types and ${library.counts.variants} part records. ${library.references.length ? `Retrieved ${library.references.join(', ')}.` : 'Using matching pinouts, operating notes, and simulator defaults.'}`);
    const firmwareOptions = { isCurrent, report: (message) => { if (isCurrent()) schemeActivity.record(message); },
      writeSketch: (context) => window.localAI?.firmware?.(prompt, context, selectedModel, generationId),
      compile: window.arduino?.compile ? (source) => window.arduino.compile(source) : null };
    let result;
    let base;
    if (codeEdit) {
      base = copy(doc);
      const document = copy(doc);
      const boards = document.components.filter(({ type }) => type === 'arduino_uno');
      const selected = boards.find(({ id }) => selection?.componentId === id);
      const targets = selected || boards.length === 1 ? [selected ?? boards[0]] : boards;
      showModelProgress('Updating the Arduino sketch…');
      schemeActivity.record('Checking the existing Uno wiring before writing firmware.', document, targets[0].id);
      const ready = await prepareUnoFirmware(document, prompt, { ...firmwareOptions, only: new Set(targets.map(({ id }) => id)) });
      if (!ready || !isCurrent()) return;
      result = { document, focusId: targets[0].id, firmwareChecked: true, summary: 'Updated and tested the Arduino firmware.' };
    } else if (editing) {
      base = copy(doc);
      schemeActivity.record(`Current circuit · ${base.components.length} components and ${base.wires.length} connections.`, base,
        selection?.kind === 'component' ? selection.componentId : null);
      showModelProgress('Understanding how to edit this circuit…');
      const answer = await window.localAI?.planEdit?.(prompt, {
        document: base,
        selectedId: selection?.kind === 'component' ? selection.componentId : null,
      }, library.catalog, selectedModel, generationId);
      if (generationId !== schemeGeneration) return;
      if (!answer?.available) {
        throw new Error(answer?.reason || 'The local edit model is unavailable.');
      }
      if (answer.plan?.intent === 'unsupported') {
        throw new Error(answer.plan.reason || 'This edit cannot be represented with the available components.');
      }
      const plan = answer.plan;
      if (!plan) throw new Error('The local model did not return an edit.');
      const targets = plan.targetIds?.map((id) => base.components.find((part) => part.id === id)?.name || id) ?? [];
      const requested = plan.components?.map(({ type, count }) => `${count} × ${getComponentDefinition(type)?.label ?? type}`) ?? [];
      schemeActivity.record(`Model plan · ${(plan.objective ?? plan.intent).replaceAll('_', ' ')}${targets.length ? ` · target ${targets.join(', ')}` : ''}${requested.length ? ` · ${requested.join(', ')}` : ''}.`);
      showModelProgress('Connecting and checking the edit…');
      result = applyCircuitEdit(base, plan, prompt, schemeActivity.record);
      if (!result) {
        throw new Error('I could not connect that change safely to the current circuit. Name the part it should follow or measure.');
      }
    } else {
      const complex = needsCircuitDesign(prompt);
      let design;
      async function planCircuit(feedback) {
        if (!complex || !isCurrent()) return;
        showModelProgress(feedback ? 'Planning a different circuit topology…' : 'Finding a circuit topology and suitable parts…');
        const answer = await window.localAI?.design?.(prompt, library.catalog, feedback, selectedModel, generationId);
        if (!isCurrent()) return;
        if (!answer?.available) { if (answer?.reason) schemeActivity.record(answer.reason); return; }
        design = answer.design;
        schemeActivity.record(design.architecture);
        for (const stage of design.blocks) schemeActivity.record(stage);
        schemeActivity.record(`Retrieved detailed records for ${design.componentTypes.join(', ')}.`);
        for (const check of design.checks) schemeActivity.record(`Verification target · ${check}`);
      }
      await planCircuit();
      if (!isCurrent()) return;
      const build = (alternative = false) => buildPromptScheme(prompt, {
        planCompact: (request) => window.localAI?.planCompact?.(request, selectedModel),
        planGroups: async (request, feedback) => {
          if (feedback && generationId === schemeGeneration) schemeActivity.record(`Group-plan feedback · ${feedback}`);
          if (library.explicit.length || requestsUno(request) || alternative) return { available: true, plan: { supported: false, reason: 'The full netlist is needed for this design.' } };
          const answer = await window.localAI?.planGroups?.(request, feedback, selectedModel, generationId, library.catalog);
          if (generationId === schemeGeneration && answer?.plan?.groups?.length) {
            schemeActivity.record(`Model grouped the design as ${answer.plan.groups.map(({ type, count }) => `${count} × ${getComponentDefinition(type)?.label ?? type}`).join(', ')}. Building the connections and checking simulation.`);
            try {
              const candidate = compileGroupPlan(answer.plan, request);
              schemeActivity.record('Simulating the arranged component groups.', candidate.document, candidate.focusId);
              await new Promise((resolve) => setTimeout(resolve, 120));
            } catch { /* The compiler's validation feedback is handled by the pipeline. */ }
          }
          return answer;
        },
        generate: async (request, catalog, repair) => {
          if (repair && generationId === schemeGeneration) schemeActivity.record(`Draft repair · ${repair.error}`);
          const answer = await window.localAI?.generate?.(request, catalog, repair, selectedModel, generationId, design);
          if (generationId === schemeGeneration && answer?.proposal) {
            schemeActivity.record(`Model draft · ${answer.proposal.title}. ${answer.proposal.summary} Checking ${answer.proposal.components.length} components and ${answer.proposal.wires.length} wires.`);
            const candidate = { title: answer.proposal.title, wires: answer.proposal.wires,
              components: answer.proposal.components.map((part, index) => {
                const component = createComponent(part.type, (index % 5) * 4 - 8, 4 - Math.floor(index / 5) * 4, part.id);
                return { ...component, params: { ...component.params, ...part.params } };
              }) };
            schemeActivity.record('Initial wired draft · checking the electrical behavior before final placement.', candidate);
            await new Promise((resolve) => setTimeout(resolve, 120));
          }
          return answer;
        },
        verifyDraft: async (draft, answer) => {
          const { document } = draft;
          const refs = applyAiPartReferences(document, library.explicit);
          if (refs.length) schemeActivity.record(`Applied catalog part models · ${refs.join(', ')}.`, document);
          const uno = document.components.find(({ type }) => type === 'arduino_uno');
          if (requestsUno(prompt) && !uno) throw new Error('Wire an Arduino Uno and its requested inputs and outputs so its firmware can be tested.');
          if (uno) {
            showModelProgress('Writing, compiling, and testing Uno firmware…');
            schemeActivity.record('Wiring draft · about to bind firmware to the Uno pins.', document, uno.id);
            if (!await prepareUnoFirmware(document, prompt, firmwareOptions)) return null;
            draft.firmwareChecked = true;
            draft.focusId = uno.id;
            schemeActivity.record('Compiled Arduino sketch loaded into this draft.', document, uno.id);
          }
          const checks = answer?.proposal?.checks ?? [];
          if (design && answer?.proposal && !draft.firmwareChecked && !checks.some(({ metric }) => metric !== 'powered')) {
            throw new Error('Include a measurable test of the requested output in the draft, with the input state, output ID and expected reading.');
          }
          if (!uno && checks.length) {
            showModelProgress('Executing the draft’s electrical test cases…');
            if (!await runCircuitChecks(document, checks, firmwareOptions)) return null;
          }
          return draft;
        },
        catalog: library.catalog,
        isCurrent,
        onProgress: showModelProgress,
      });
      try { result = await build(); }
      catch (error) {
        if (!complex || !isCurrent()) throw error;
        const previous = design?.architecture || 'The initial netlist';
        schemeActivity.record(`Initial topology did not verify · ${error.message}`);
        await planCircuit(`${previous} failed this check: ${String(error.message).slice(0, 900)}. Select a different feasible topology for the affected stages.`);
        if (!isCurrent()) return;
        result = await build(true);
      }
    }
    if (!result) return;
    showModelProgress('Checking requested parts, values, and behavior…');
    const appliedParts = result.removed || !editing ? [] : applyAiPartReferences(result.document, library.explicit, base);
    if (appliedParts.length) {
      const simulation = analyzeCircuit(result.document, 1 / 60);
      if (!simulation.converged || simulation.warnings.length) throw new Error(`The draft did not simulate reliably with ${appliedParts.join(', ')}.`);
      schemeActivity.record(`Applied the catalog presets for ${appliedParts.join(', ')} and checked the simulated circuit.`, result.document, result.focusId);
    }
    const missing = result.removed ? [] : missingSchemeRequirements(prompt, result.document, result);
    if (missing.length) {
      throw new Error(`The generated circuit is missing ${missing.join(', ')}. Try a more specific request.`);
    }
    const generated = validate(result.document);
    schemeActivity.record(`${editing ? 'Edit' : 'Schematic'} verified · ${generated.components.length} components and ${generated.wires.length} wires. ${result.summary}`, generated, result.focusId);
    if (editing) {
      if (generationId !== schemeGeneration) return;
      if (!schemeActivity.renderReview(base, generated)) {
        schemeActivity.hideReview();
        setSchemeAssistantStatus('The draft contains no changes.');
        return;
      }
      pendingSchemeEdit = { base, generated, result };
      setSchemeAssistantStatus('Review the draft before applying it to your schematic.');
      $('schemeAiReview').scrollIntoView({ block: 'nearest' });
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 750));
    if (generationId !== schemeGeneration) return;
    applySchemeActivityResult(generated, result, false);
  } catch (error) {
    if (generationId === schemeGeneration) {
      schemeActivity.record(`Stopped · ${error?.message || 'Could not build this circuit.'}`);
      setSchemeAssistantStatus(error?.message || 'Could not build this circuit.', true);
    }
  } finally {
    if (progressTimer) clearInterval(progressTimer);
    if (generationId === schemeGeneration) {
      button.disabled = Boolean(pendingSchemeEdit);
      schemeModel.disabled = false;
      $('schemeAssistantForm').removeAttribute('aria-busy');
    }
  }
});
$('newCircuit').addEventListener('click', () => {
  cancelPendingAction();
  commit(() => { doc = { title: 'Untitled circuit', components: [], wires: [] }; });
  select(null); status('New blank circuit');
});
window.appMenu?.onAction((action) => {
  if (document.body.classList.contains('on-launch')) return;
  if (action === 'new') $('newCircuit').click();
  else if (action === 'open') open();
  else if (action === 'save') save();
  else if (action === 'export-cad') exportCad();
  else if (action === 'undo' || action === 'redo') {
    const focused = document.activeElement;
    const typing = focused instanceof HTMLInputElement ||
      focused instanceof HTMLTextAreaElement || focused?.isContentEditable;
    if (typing) document.execCommand(action);
    else if (activeTab === 'planning') planningStudio?.history(action);
    else if (action === 'undo') undo();
    else redo();
  }
});
$('exampleCircuit').addEventListener('change', (event) => {
  const kind = event.target.value;
  event.target.value = '';
  if (!kind) return;
  const example = createExampleCircuit(kind);
  cancelPendingAction();
  commit(() => { doc = example.document; });
  select({ kind: 'component', componentId: example.focusId });
  switchView('preview');
  scene.focusComponent(example.focusId);
  status(`Loaded ${example.title}`);
});
$('loadFile').addEventListener('change', async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  try { openContents(await file.text(), file.name); }
  catch (error) { status(`Could not open: ${error.message}`, true); }
  event.target.value = '';
});
$('toggleSimulation').addEventListener('click', () => {
  if (remotePreview) return;
  running = !running;
  espFirmwareBench?.pause(!running);
  $('toggleSimulation').classList.toggle('is-paused', !running);
  $('toggleSimulation').setAttribute('aria-label', running ? 'Pause simulation' : 'Resume simulation');
  document.querySelector('.run-label').textContent = running ? 'Pause' : 'Resume';
  status(running ? 'Simulation running' : 'Simulation paused');
  publishSimulationFrame(true);
});
window.addEventListener('keydown', (event) => {
  if (document.body.classList.contains('on-launch') || event.defaultPrevented || event.isComposing ||
      event.target.closest?.('input, textarea, select, [contenteditable], [role="textbox"]')) return;
  if ($('workspaceOptions').open || $('cncImageDialog').open || event.target.closest?.('dialog')) return;
  if (activeTab === 'designer') { cncDesigner?.keyboard(event); return; }
  if (activeTab === 'cnc' || activeTab === 'optical' || Object.hasOwn(additionalViews, activeTab)) return;
  if ($('mosfetPicker').open || $('bjtPicker').open || $('electricalPartsPicker').open || $('unoEditor').open) return;
  const typing = event.target instanceof HTMLInputElement ||
    event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLSelectElement;
  if (typing && (event.ctrlKey || event.metaKey)) return;
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
    event.preventDefault(); event.shiftKey ? redo() : undo();
  } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'y') {
    event.preventDefault(); redo();
  } else if (!typing && event.key === 'Escape') {
    if (placing || wireStart) cancelPendingAction();
    else if (microscopeTargetWireId) closeElectronMicroscope();
    else if (activeTab === 'pcb') {
      pcbSelectedId = null;
      pcbSelectedTraceId = null;
      pcbSelectedFeature = null;
      pcbView?.setSelection?.(null);
      inspector();
      updateButtons();
    } else select(null);
  }
  else if (!typing && event.key.toLowerCase() === 'r') rotateSelected();
  else if (!typing && ['Delete', 'Backspace'].includes(event.key)) deleteSelected();
  else if (!typing && event.code === 'Space') {
    event.preventDefault(); $('toggleSimulation').click();
  }
});
window.addEventListener('beforeunload', () => {
  cancelAnimationFrame(frameId);
  scene?.dispose();
  schematic?.dispose();
  pcbView?.destroy();
  pcb3DView?.dispose();
  cnc?.dispose();
  cncDesigner?.dispose();
  engineeringStudio?.dispose();
  unsubscribePreview?.();
  unsubscribeSimulation?.();
  unsubscribeObserving?.();
});

const workspaceMotion = installWorkspaceMotion(document.querySelector('.workspace'), $('workspacePanelControls'));
installFileManager();
if (!previewOnly && !workflowGuest) installProjectHome({
  async create(title) {
    await workflow?.stop();
    await getProjectStudio().openBytes(writeProject(title, { 'circuits/schematic.json': JSON.stringify({ title, components: [], wires: [] }) }), { create: true });
    switchView('planning');
  },
  async open(bytes, entry) {
    await workflow?.stop();
    await getProjectStudio().openBytes(bytes, entry);
    switchView('planning');
  },
});
if (!previewOnly) {
  workflow = installWorkflow({ getProject: getProjectStudio, view: () => activeTab, switchView, getIde: () => ide });
  window.citadelaWorkflow?.onCncReview((name) => {
    switchView('cnc');
    status(`${name} requested manufacturing. Verify the loaded G-code and machine setup before starting.`);
  });
  phoneAccess = installWorkbenchPhone({ activeView: () => activeTab, switchView,
    getPlanning: () => planningStudio, getSketch: () => ide?.sourceText() ?? '', setSketch: (value) => ide?.replaceSource(value),
    addPhoto: async (photo) => {
      const decoded = await createImageBitmap(photo);
      const fits = decoded.width * decoded.height <= 5_000_000;
      decoded.close();
      if (!fits) throw new Error('The photo is too large for Documentation.');
      const data = await mediaData(photo);
      if (activeTab !== 'documentation') throw new Error('Return to Documentation and send the photo again.');
      documentationStudio.append({ kind: 'image', data, title: 'Phone photo', source: 'Paired phone' });
    },
    placeShape: async (name) => {
      if (!['Box', 'Sphere', 'Cylinder'].includes(name)) throw new Error('Choose a supported shape.');
      const studio = await getModelStudio();
      if (activeTab === 'model') studio.importAsset({ shape: name, name, size: [20, 20, 20] });
    } });
  window.planningReminders?.onOpen(({ plan, task, title }) => {
    if (document.body.classList.contains('on-launch')) { status(title || 'Planning reminder'); return; }
    switchView('planning');
    if (!planningStudio?.revealTask(plan, task)) status(title || 'Planning reminder');
  });
  window.planningReminders?.onNotice(({ title, message }) => status([title, message].filter(Boolean).join(' · ')));
  window.planningReminders?.ready();
}
installNumericSliders();
installInterfaceMotion($('interfaceMotion'));
const autosaveInterval = $('projectAutosaveInterval');
if (autosaveInterval) {
  try { autosaveInterval.value = autosaveMinutes(localStorage.getItem(autosaveSetting)); } catch {}
  autosaveInterval.addEventListener('change', () => {
    if (!autosaveInterval.checkValidity()) return;
    const interval = autosaveMinutes(autosaveInterval.value);
    try { localStorage.setItem(autosaveSetting, String(interval)); } catch {}
    projectStudio?.setAutosaveInterval(interval);
  });
}
const registerGlow = installGlowMotion();
const projectBuilderButton = $('openProjectBuilder');
if (!previewOnly && !workflowGuest && window.citadelaProjectBuilder) {
  projectBuilderButton.hidden = false;
  const openBuilder = async () => {
    projectBuilderButton.disabled = true;
    try {
      const [{ installProjectBuilderStudio }, { projectBuilderWorkbench }] = await Promise.all([
        import('./projectBuilderStudio.js'), import('./projectBuilderWorkbench.js'),
      ]);
      installProjectBuilderStudio({ button: projectBuilderButton, registerGlow, service: window.citadelaProjectBuilder,
        getProject: getProjectStudio, getView: () => activeTab, switchView, validate, custom: () => customPartTemplates,
        api: projectBuilderWorkbench({
          compile: window.citadelaIde?.command ? (fqbn, source) => window.citadelaIde.command('compile', { fqbn, source }) : null,
          exact: window.engineeringCAD ? (model, action = 'build') => window.engineeringCAD.run(model, action) : null,
        }),
        postChat: (room, message) => workflow.postBuilderMessage(room, message),
      });
      projectBuilderButton.removeEventListener('click', openBuilder);
      projectBuilderButton.disabled = false;
      projectBuilderButton.click();
    } catch (error) { projectBuilderButton.disabled = false; status(error.message, true); }
  };
  projectBuilderButton.addEventListener('click', openBuilder);
}
const aiIntegrity = $('aiIntegrity'), aiIntegrityStatus = $('aiIntegrityStatus');
if (aiIntegrity) {
  const showIntegrity = (message) => { aiIntegrityStatus.hidden = false; aiIntegrityStatus.textContent = message; };
  window.localAI?.onIntegrity?.(showIntegrity);
  aiIntegrity.disabled = !window.localAI?.integrity;
  aiIntegrity.addEventListener('click', async () => {
    aiIntegrity.disabled = true;
    showIntegrity('Checking Ollama for Qwen 9B and 4B…');
    try {
      const { downloaded } = await window.localAI.integrity();
      showIntegrity(downloaded.length ? 'Ollama finished installing the missing models. Qwen 9B and 4B are ready.' :
        'Qwen 9B and 4B are already installed in Ollama.');
    } catch (error) { showIntegrity(error.message.replace(/^Error invoking remote method .*?: Error: /, '')); }
    finally { aiIntegrity.disabled = false; }
  });
}
start();
workflow?.connect();
