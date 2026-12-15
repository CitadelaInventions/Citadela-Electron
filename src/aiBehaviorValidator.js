import { analyzeCircuit } from './circuitModel.js';

// These checks cover named, recognizable circuit behaviors. They deliberately
// return no opinion for other requests, which remain subject to the generic
// pin, topology, parameter, and solver validation.
function byType(document, type) {
  return document.components.filter((part) => part.type === type);
}

function netMap(document) {
  const parent = new Map();
  const key = (end) => `${end.componentId}:${end.pin}`;
  const find = (name) => {
    if (!parent.has(name)) parent.set(name, name);
    const next = parent.get(name);
    if (next === name) return name;
    const root = find(next);
    parent.set(name, root);
    return root;
  };
  for (const wire of document.wires) parent.set(find(key(wire.to)), find(key(wire.from)));
  return (part, pin) => find(`${part.id}:${pin}`);
}

function solve(document, modify = () => {}, steps = 18, dt = 1 / 60) {
  const circuit = structuredClone(document);
  modify(circuit);
  let state = null;
  let result;
  for (let step = 0; step < steps; step += 1) {
    result = analyzeCircuit(circuit, dt, state);
    state = result.state;
    if (!result.converged || result.warnings.length) {
      throw new Error(result.warnings[0] || 'solver did not converge');
    }
  }
  return result;
}

const LED_COLOR_WORDS = ['red', 'orange', 'amber', 'yellow', 'green', 'lime',
  'cyan', 'blue', 'purple', 'pink', 'white'];

function ledColor(part) {
  if (part.type !== 'led' && part.type !== 'rgb_led') return null;
  const raw = String(part.params?.color || '').toLowerCase();
  if (LED_COLOR_WORDS.includes(raw)) return raw;
  if (!/^#[0-9a-f]{6}$/.test(raw)) return null;
  const red = parseInt(raw.slice(1, 3), 16) / 255;
  const green = parseInt(raw.slice(3, 5), 16) / 255;
  const blue = parseInt(raw.slice(5, 7), 16) / 255;
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const delta = max - min;
  if (delta < 0.13) return max > 0.75 ? 'white' : null;
  let hue = max === red ? ((green - blue) / delta) % 6
    : max === green ? (blue - red) / delta + 2
      : (red - green) / delta + 4;
  hue = (hue * 60 + 360) % 360;
  if (hue < 15 || hue >= 345) return 'red';
  if (hue < 38) return 'orange';
  if (hue < 50) return 'amber';
  if (hue < 70) return 'yellow';
  if (hue < 170) return 'green';
  if (hue < 205) return 'cyan';
  if (hue < 260) return 'blue';
  if (hue < 290) return 'purple';
  return 'pink';
}

function requestedLedColors(text) {
  if (!/\bleds?\b/i.test(text)) return [];
  const requested = new Set();
  const colorWords = LED_COLOR_WORDS.join('|');
  for (const mention of text.matchAll(/\bleds?\b/gi)) {
    const before = text.slice(Math.max(0, mention.index - 100), mention.index)
      .split(/[.;:]/).at(-1);
    const sequence = before.match(new RegExp(`(?:\\b(?:${colorWords})\\b\\s*(?:,|\\/|\\band\\b)\\s*)+\\b(?:${colorWords})\\b\\s*$`, 'i'));
    if (sequence) {
      for (const color of sequence[0].match(new RegExp(`\\b(?:${colorWords})\\b`, 'gi')) || []) {
        requested.add(color.toLowerCase());
      }
    }
  }
  for (const color of LED_COLOR_WORDS) {
    const word = new RegExp(`\\b${color}\\b`, 'i');
    if (!word.test(text)) continue;
    const before = new RegExp(`\\b${color}\\s+(?:indicator\\s+)?leds?\\b`, 'i');
    const after = new RegExp(`\\bleds?\\b.{0,100}\\b${color}\\b`, 'i');
    const list = new RegExp(`\\b${color}\\b(?:[\\s,\\/]|\\band\\b){0,45}\\bleds?\\b`, 'i');
    if (before.test(text) || after.test(text) || list.test(text)) requested.add(color);
  }
  return [...requested];
}

const LED_COUNT_WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5,
  six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };

function requestedLedColorCount(text, color) {
  const expression = new RegExp(`\\b(\\d+|${Object.keys(LED_COUNT_WORDS).join('|')})\\s+${color}\\s+leds?\\b`, 'i');
  const match = text.match(expression);
  if (!match) return { count: 1, exact: false };
  const count = LED_COUNT_WORDS[match[1].toLowerCase()] || Number(match[1]);
  const preceding = text.slice(Math.max(0, match.index - 16), match.index);
  return { count, exact: !/\bat\s+least\s*$/i.test(preceding) };
}

function requestedLedResistorValues(text, colors) {
  const requests = [];
  const value = '(\\d+(?:\\.\\d+)?)\\s*(k|M)?\\s*(?:Ω|ohms?)';
  for (const color of colors) {
    const colorFirst = new RegExp(`\\b${color}\\s+led\\b[^.]{0,85}?${value}[^.]{0,35}?\\bresistor\\b`, 'i');
    const valueFirst = new RegExp(`${value}[^.]{0,35}?\\bresistor\\b[^.]{0,55}?\\b${color}\\s+led\\b`, 'i');
    const match = text.match(colorFirst) || text.match(valueFirst);
    if (!match) continue;
    const target = Number(match[1]) * (match[2] === 'M' ? 1e6 : match[2] === 'k' ? 1e3 : 1);
    requests.push({ color, target });
  }
  return requests;
}

function ledBrightness(readouts, part) {
  return Math.max(0, Number(readouts[part.id]?.brightness) || 0);
}

function controlSolveSteps(document) {
  const staticParts = new Set(['battery', 'vsource', 'led', 'resistor',
    'switch', 'pushbutton', 'lamp', 'buzzer', 'ground', 'voltmeter']);
  return document.components.every((part) => staticParts.has(part.type)) ? 2 : 18;
}

function withControls(document, activeIds) {
  return solve(document, (circuit) => {
    for (const part of circuit.components) {
      if (part.type === 'switch') part.params.closed = activeIds.has(part.id);
      if (part.type === 'pushbutton') part.params.pressed = activeIds.has(part.id);
    }
  }, controlSolveSteps(document)).componentReadouts;
}

function ledIntentIssues(document, text) {
  const issues = [];
  const leds = document.components.filter((part) => part.type === 'led');
  const colors = requestedLedColors(text);
  for (const color of colors) {
    const { count, exact } = requestedLedColorCount(text, color);
    const actual = leds.filter((part) => ledColor(part) === color).length;
    if (actual < count) {
      issues.push(`The requested ${count > 1 ? `${count} ` : ''}${color} LED${count > 1 ? 's are' : ' is'} missing.`);
    } else if (exact && actual !== count) {
      issues.push(`The request calls for exactly ${count} ${color} LEDs, but this circuit has ${actual}.`);
    }
  }
  if (!leds.length) return issues;

  const controlParts = document.components.filter((part) =>
    part.type === 'switch' || part.type === 'pushbutton');
  const controlNoun = '(?:(?:toggle|manual|push[ -]?)\\s+)?(?:switch|button)';
  const ledControl = new RegExp(`\\b(?:each|every)\\s+led\\b[^.]{0,65}\\b(?:own|separate|individual|independent)\\b\\s+(?:(?:its|a)\\s+)?${controlNoun}`, 'i');
  const controlsForLeds = new RegExp(`\\b(?:own|separate|individual|independent)\\s+${controlNoun}(?:es|s)?\\s+(?:for|on|per)\\s+(?:each|every)\\s+led\\b`, 'i');
  const bankControl = new RegExp(`\\b(?:each|every)\\s+(?:bank|group)\\b[^.]{0,65}\\b(?:own|separate|independent)\\b\\s+(?:(?:its|a)\\s+)?${controlNoun}|\\b(?:own|separate|independent)\\s+${controlNoun}(?:es|s)?\\s+(?:for|on|per)\\s+(?:each|every)\\s+(?:bank|group)\\b|\\b(?:two|three|four|\\d+)\\s+independent\\s+(?:banks|groups)\\b`, 'i');
  const perLedControl = ledControl.test(text) || controlsForLeds.test(text) ||
    (!bankControl.test(text) && /\b(?:independent|separate)\s+(?:toggle\s+)?switches\b/i.test(text) &&
      !/\b(?:bank|group)\b/i.test(text));
  if (perLedControl && leds.length > 1) {
    if (controlParts.length < leds.length) {
      issues.push('Each LED needs its own independent control.');
    } else {
      const none = withControls(document, new Set());
      const changed = new Set();
      for (const control of controlParts) {
        const one = withControls(document, new Set([control.id]));
        const lit = leds.filter((led) => ledBrightness(one, led) > 0.05 &&
          ledBrightness(none, led) < 0.01);
        if (lit.length === 1) changed.add(lit[0].id);
      }
      if (changed.size < leds.length) {
        issues.push('The LED controls do not operate separate branches.');
      }
    }
  }

  if (bankControl.test(text) && leds.length > 1) {
    const colorGroups = colors.map((color) => leds.filter((part) => ledColor(part) === color))
      .filter((group) => group.length);
    const bankCount = Math.max(colorGroups.length,
      Number(text.match(/\b(\d+)\s+(?:independent\s+)?(?:banks|groups)\b/i)?.[1]) ||
        ({ two: 2, three: 3, four: 4 }[text.match(/\b(two|three|four)\s+(?:independent\s+)?(?:banks|groups)\b/i)?.[1]?.toLowerCase()] || 2));
    if (controlParts.length < bankCount) {
      issues.push('Each LED bank needs its own switch.');
    } else {
      const none = withControls(document, new Set());
      const signatures = new Set();
      for (const control of controlParts) {
        const one = withControls(document, new Set([control.id]));
        const activated = leds.filter((part) =>
          ledBrightness(none, part) < 0.01 && ledBrightness(one, part) > 0.05);
        if (activated.length) signatures.add(activated.map((part) => part.id).sort().join(','));
      }
      if (signatures.size < bankCount || colorGroups.some((group) =>
        ![...signatures].some((signature) => {
          const ids = new Set(signature.split(','));
          return group.every((part) => ids.has(part.id)) && ids.size === group.length;
        }))) {
        issues.push('The switches do not independently operate the LED banks.');
      }
    }
  }

  const separateResistors = /\b(?:each|every)\b.{0,45}\bleds?\b.{0,60}\b(?:own|separate|individual|series)\b.{0,55}\bresistor/i.test(text) ||
    /\b(?:separate|individual|own)\b.{0,55}\bresistor/i.test(text) &&
      /\bleds?\b/i.test(text);
  const assignedValues = requestedLedResistorValues(text, colors);
  if ((separateResistors && leds.length > 1) || assignedValues.length) {
    const resistors = document.components.filter((part) => part.type === 'resistor');
    if (separateResistors && resistors.length < leds.length) {
      issues.push('Each LED needs a separate series resistor.');
    } else {
      const allControls = new Set(controlParts.map((part) => part.id));
      const baseline = withControls(document, allControls);
      const dedicated = new Map();
      for (const resistor of resistors) {
        const changed = solve(document, (circuit) => {
          for (const part of circuit.components) {
            if (part.type === 'switch') part.params.closed = true;
            if (part.type === 'pushbutton') part.params.pressed = true;
          }
          circuit.components.find((part) => part.id === resistor.id).params.resistance = 1e12;
        }, controlSolveSteps(document)).componentReadouts;
        const affected = leds.filter((led) => {
          const before = ledBrightness(baseline, led);
          return before > 0.05 && ledBrightness(changed, led) < before * 0.1;
        });
        if (affected.length === 1) {
          const id = affected[0].id;
          dedicated.set(id, [...(dedicated.get(id) || []), resistor]);
        }
      }
      if (separateResistors && dedicated.size < leds.length) {
        issues.push('Each LED needs a working resistor in its own branch.');
      }
      for (const { color, target } of assignedValues) {
        if (!leds.filter((part) => ledColor(part) === color).some((part) =>
          (dedicated.get(part.id) || []).some((resistor) =>
            Math.abs(resistor.params.resistance - target) <= target * 0.02))) {
          issues.push(`The ${color} LED needs its requested ${target} Ω series resistor.`);
        }
      }
    }
  }

  const selective = /\b(?:only|while|remains?|stays?)\b/i.test(text) &&
    colors.length >= 1 && /\b(?:button|switch|press|clos(?:e|ed|ing))\b/i.test(text);
  if (selective && controlParts.length) {
    const none = withControls(document, new Set());
    const all = withControls(document, new Set(controlParts.map((part) => part.id)));
    for (const color of colors) {
      const target = leds.filter((part) => ledColor(part) === color);
      if (!target.length) continue;
      const onlyOn = new RegExp(`\\bonly\\b.{0,40}\\b${color}\\b|\\b${color}\\b.{0,50}\\bonly\\b`, 'i').test(text) ||
        new RegExp(`\\b(?:button|switch|press|clos(?:e|ed|ing))\\b.{0,60}\\b${color}\\b`, 'i').test(text);
      const staysOn = new RegExp(`\\b${color}\\b.{0,35}\\b(?:remains?|stays?)\\s+(?:lit|on)\\b|\\b(?:remains?|stays?)\\s+(?:lit|on)\\b.{0,35}\\b${color}\\b`, 'i').test(text);
      if (staysOn && !target.some((part) =>
        ledBrightness(none, part) > 0.05 && ledBrightness(all, part) > 0.05)) {
        issues.push(`The ${color} LED must stay on when the control changes.`);
      }
      if (onlyOn && !staysOn && !target.some((part) =>
        ledBrightness(none, part) < 0.01 && ledBrightness(all, part) > 0.05)) {
        issues.push(`The ${color} LED must turn on only when the control is active.`);
      }
    }
    const onlyColor = colors.find((color) =>
      new RegExp(`\\bonly\\s+(?:the\\s+)?${color}\\s+led\\b`, 'i').test(text));
    if (onlyColor && leds.some((part) => ledColor(part) !== onlyColor &&
        ledBrightness(none, part) < 0.01 && ledBrightness(all, part) > 0.05)) {
      issues.push(`Activating the control must not turn on LEDs besides the ${onlyColor} LED.`);
    }
  }
  return issues;
}

function delayedLedIssue(document, prompt) {
  const duration = '(\\d+(?:\\.\\d+)?|one|two|three|four|five|six|seven|eight|nine|ten)';
  const first = new RegExp(`\\b(?:after\\s+(?:a\\s+)?|(?:a\\s+)?delay\\s+of\\s+)${duration}\\s*(?:seconds?|s)\\b`, 'i');
  const second = new RegExp(`\\b${duration}\\s*(?:seconds?|s)\\s+delay\\b`, 'i');
  const requested = prompt.match(first) || prompt.match(second);
  if (!requested || !/\bleds?\b/i.test(prompt)) return null;
  const delay = LED_COUNT_WORDS[requested[1].toLowerCase()] || Number(requested[1]);
  if (!(delay > 0) || delay > 30) return 'The requested LED delay is outside the checked simulation interval.';
  const leds = document.components.filter((part) => part.type === 'led');
  if (!leds.length) return 'The delayed LED is missing.';
  const dt = 0.05;
  const before = [];
  const after = [];
  let state = null;
  for (let frame = 0; frame <= Math.ceil((delay + 1) / dt); frame += 1) {
    const result = analyzeCircuit(document, dt, state);
    state = result.state;
    if (!result.converged || result.warnings.length) {
      return 'The LED delay does not simulate reliably.';
    }
    const time = frame * dt;
    if (time < delay * 0.8) before.push(result.componentReadouts);
    if (time > delay && time <= delay + 1) after.push(result.componentReadouts);
  }
  const targetColors = requestedLedColors(prompt);
  const target = targetColors.length ? leds.filter((part) => targetColors.includes(ledColor(part))) : leds;
  return target.some((part) =>
    before.every((readouts) => ledBrightness(readouts, part) < 0.01) &&
    after.some((readouts) => ledBrightness(readouts, part) > 0.05))
    ? null : `The LED does not wait about ${delay} s before lighting.`;
}

function chasingLedsIssue(document, prompt) {
  if (!/\b(?:chas(?:e|er|ing)|running\s+light|one\s+after\s+another|in\s+sequence|sequential)\b/i.test(prompt) ||
      !/\bleds?\b/i.test(prompt)) return null;
  const leds = document.components.filter((part) => part.type === 'led');
  if (leds.length < 2) return 'A chasing sequence needs multiple LEDs.';
  const clock = document.components.find((part) => part.type === 'clock');
  if (!clock) return 'A chasing LED sequence needs an active timing circuit.';
  const frequency = Math.max(0.1, Number(clock.params.frequency) || 0.1);
  const dt = 1 / Math.max(30, Math.min(300, frequency * 20));
  const frames = Math.min(1200, Math.ceil(Math.max(4, leds.length / frequency * 2) / dt));
  const lit = new Map(leds.map((part) => [part.id, new Set()]));
  const dark = new Set();
  let state = null;
  for (let frame = 0; frame < frames; frame += 1) {
    const result = analyzeCircuit(document, dt, state);
    state = result.state;
    if (!result.converged || result.warnings.length) {
      return 'The LED sequence does not simulate reliably.';
    }
    let active = 0;
    for (const part of leds) {
      if (ledBrightness(result.componentReadouts, part) > 0.05) {
        lit.get(part.id).add(frame);
        active += 1;
      } else dark.add(part.id);
    }
    if (active > Math.max(2, Math.ceil(leds.length * 0.3))) {
      return 'Too many LEDs light together for a running sequence.';
    }
  }
  const distinctFirstLights = new Set([...lit.values()].map((framesOn) =>
    framesOn.size ? Math.min(...framesOn) : -1));
  if ([...lit.values()].some((framesOn) => !framesOn.size) ||
      dark.size !== leds.length || distinctFirstLights.size !== leds.length) {
    return 'The LEDs do not light one after another.';
  }
  return null;
}

function highPassIssue(document) {
  const source = byType(document, 'acsource')[0];
  const ground = byType(document, 'ground')[0];
  const capacitors = byType(document, 'capacitor');
  const resistors = byType(document, 'resistor');
  const meters = byType(document, 'voltmeter');
  if (!source || !ground || !capacitors.length || !resistors.length || !meters.length) {
    return 'High-pass filter needs an AC source, series capacitor, grounded resistor, and output voltmeter.';
  }
  const net = netMap(document);
  const supply = net(source, 'p');
  const zero = net(ground, 'g');
  if (net(source, 'n') !== zero) return 'High-pass AC source return must be grounded.';
  for (const capacitor of capacitors) for (const resistor of resistors) {
    const capNets = [net(capacitor, 'a'), net(capacitor, 'b')];
    const resNets = [net(resistor, 'a'), net(resistor, 'b')];
    const junction = capNets.find((candidate) => resNets.includes(candidate) &&
      capNets.includes(supply) && resNets.includes(zero));
    if (!junction || junction === supply || junction === zero) continue;
    if (meters.some((meter) => {
      const meterNets = [net(meter, 'a'), net(meter, 'b')];
      return meterNets.includes(junction) && meterNets.includes(zero);
    })) return null;
  }
  return 'Connect source → capacitor → output node → resistor → ground, and measure output across the resistor.';
}

function switchedBuzzerIssue(document) {
  const buzzers = byType(document, 'buzzer');
  const switches = document.components.filter((part) =>
    part.type === 'switch' || part.type === 'pushbutton');
  if (!buzzers.length || !switches.length ||
      !document.components.some((part) => part.type === 'battery' || part.type === 'vsource')) {
    return 'Switched buzzer needs a DC supply, buzzer, and manual switch.';
  }
  const setSwitches = (circuit, on) => {
    for (const part of circuit.components) {
      if (part.type === 'switch') part.params.closed = on;
      if (part.type === 'pushbutton') part.params.pressed = on;
    }
  };
  const off = solve(document, (circuit) => setSwitches(circuit, false));
  const on = solve(document, (circuit) => setSwitches(circuit, true));
  return buzzers.some((buzzer) => {
    const offCurrent = Math.abs(off.componentReadouts[buzzer.id]?.current || 0);
    const onCurrent = Math.abs(on.componentReadouts[buzzer.id]?.current || 0);
    return onCurrent > 0.001 && onCurrent > offCurrent * 20 + 0.0005;
  }) ? null : 'Closing the switch does not power the buzzer.';
}

function switchedIndicatorIssue(document, prompt) {
  const controlParts = document.components.filter((part) =>
    part.type === 'switch' || part.type === 'pushbutton');
  if (!controlParts.length) return 'The indicator needs a manual switch or button to follow.';
  const requestedType = /\bled\b/i.test(prompt) ? ['led', 'rgb_led']
    : /\blamp\b/i.test(prompt) ? ['lamp'] : ['led', 'rgb_led', 'lamp'];
  const candidates = document.components.filter((part) => requestedType.includes(part.type));
  if (!candidates.length) return 'The requested indicator light is missing.';
  const named = candidates.filter((part) => /indicator|status/i.test(part.name || ''));
  const indicators = named.length ? named : candidates;
  const read = (on) => solve(document, (circuit) => {
    for (const part of circuit.components) {
      if (part.type === 'switch') part.params.closed = on;
      if (part.type === 'pushbutton') part.params.pressed = on;
    }
  });
  const off = read(false).componentReadouts;
  const on = read(true).componentReadouts;
  return indicators.some((part) => {
    const offCurrent = Math.abs(off[part.id]?.current || 0);
    const onCurrent = Math.abs(on[part.id]?.current || 0);
    return onCurrent > 0.0001 && offCurrent < onCurrent * 0.1 + 0.00001;
  }) ? null : 'The indicator must light only when the switch is closed.';
}

function buttonControlledLoadIssue(document, prompt, mode) {
  const controls = document.components.filter((part) =>
    part.type === 'pushbutton' || part.type === 'switch');
  if (controls.length < (mode === 'single' ? 1 : 2)) {
    return `This circuit needs at least ${mode === 'single' ? 'one' : 'two'} manual controls.`;
  }
  if (/\b(?:sounds?|beeps?|chimes?)\b/i.test(prompt) &&
      !byType(document, 'buzzer').length) {
    return 'The requested sound needs a buzzer output.';
  }
  if (/\b(?:lights?|illuminat\w*)\b/i.test(prompt) &&
      !document.components.some((part) => ['led', 'rgb_led', 'lamp'].includes(part.type))) {
    return 'The requested light needs an LED or lamp output.';
  }
  const requestedLoads = [
    [/\bleds?\b/i, ['led', 'rgb_led']],
    [/\b(?:lamps?|bulbs?)\b/i, ['lamp']],
    [/\blights?\b/i, ['led', 'rgb_led', 'lamp']],
    [/\b(?:buzzers?|bells?|sounds?)\b/i, ['buzzer']],
    [/\b(?:motors?|fans?)\b/i, ['dc_motor']],
  ].filter(([pattern]) => pattern.test(prompt))
    .flatMap(([, types]) => document.components.filter((part) => types.includes(part.type)));
  if (!requestedLoads.length) return 'This circuit needs a load controlled by both buttons.';
  const controlled = (activeIds) => solve(document, (circuit) => {
    for (const part of circuit.components) {
      if (part.type === 'pushbutton') part.params.pressed = activeIds.has(part.id);
      if (part.type === 'switch') part.params.closed = activeIds.has(part.id);
    }
  });
  const allIds = new Set(controls.map((part) => part.id));
  const active = controlled(allIds);
  const inactive = mode === 'any' || mode === 'single'
    ? controlled(new Set()) : null;
  for (const load of requestedLoads) {
    const on = Math.abs(active.componentReadouts[load.id]?.current || 0);
    if (on < 0.0001) return 'Operating the buttons does not power the requested load.';
    if (inactive && Math.abs(inactive.componentReadouts[load.id]?.current || 0) >
        on * 0.1 + 0.00001) {
      return 'The load should turn off when neither button is pressed.';
    }
    if (mode === 'single') continue;
    for (const control of controls) {
      const state = controlled(mode === 'all'
        ? new Set(controls.filter((part) => part.id !== control.id).map((part) => part.id))
        : new Set([control.id]));
      const current = Math.abs(state.componentReadouts[load.id]?.current || 0);
      if (mode === 'all' && current > on * 0.1 + 0.00001) {
        return 'Each button must be held for the requested load to turn on.';
      }
      if (mode === 'any' && current < on * 0.1) {
        return 'Either button should power the requested load on its own.';
      }
    }
  }
  return null;
}

function parallelLampsIssue(document) {
  const lamps = byType(document, 'lamp');
  if (lamps.length < 2) return 'Two lamps are required for the parallel lamp circuit.';
  const net = netMap(document);
  const source = document.components.find((part) =>
    part.type === 'battery' || part.type === 'vsource');
  if (!source) return 'Parallel lamps need a DC supply.';
  const returnNet = net(source, 'n');
  for (let first = 0; first < lamps.length; first += 1) {
    for (let second = first + 1; second < lamps.length; second += 1) {
      const a = [net(lamps[first], 'a'), net(lamps[first], 'b')].sort();
      const b = [net(lamps[second], 'a'), net(lamps[second], 'b')].sort();
      if (a[0] !== b[0] || a[1] !== b[1] || a[0] === a[1]) continue;
      if (!a.includes(returnNet)) continue;
      const live = solve(document, (circuit) => {
        for (const part of circuit.components) {
          if (part.type === 'switch') part.params.closed = true;
          if (part.type === 'pushbutton') part.params.pressed = true;
        }
      });
      if ([lamps[first], lamps[second]].every((lamp) =>
        Math.abs(live.componentReadouts[lamp.id]?.current || 0) > 0.001)) return null;
    }
  }
  return 'Both lamps must share the same two powered nodes in parallel, with a working supply path.';
}

function potDividerIssue(document) {
  const pot = byType(document, 'potentiometer')[0];
  const meter = byType(document, 'voltmeter')[0];
  const source = document.components.find((part) =>
    part.type === 'vsource' || part.type === 'battery');
  const ground = byType(document, 'ground')[0];
  if (!pot || !meter || !source || !ground) {
    return 'Potentiometer divider needs a DC supply, ground, three-terminal pot, and wiper voltmeter.';
  }
  const net = netMap(document);
  const ends = [net(pot, 'a'), net(pot, 'b')];
  const supply = net(source, 'p');
  const zero = net(ground, 'g');
  const meterNets = [net(meter, 'a'), net(meter, 'b')];
  if (!ends.includes(supply) || !ends.includes(zero) ||
      !meterNets.includes(net(pot, 'w')) || !meterNets.includes(zero)) {
    return 'Connect pot ends across supply and ground; measure its wiper against ground.';
  }
  const at = (position) => solve(document, (circuit) => {
    circuit.components.find((part) => part.id === pot.id).params.position = position;
  }).componentReadouts[meter.id]?.voltage;
  const low = at(0.2);
  const high = at(0.8);
  const supplyVoltage = Math.abs(Number(source.params.voltage) || 0);
  return Number.isFinite(low) && Number.isFinite(high) &&
    Math.abs(high - low) > Math.max(0.05, 0.15 * supplyVoltage)
    ? null : 'Moving the pot wiper does not change the measured output.';
}

function halfWaveIssue(document) {
  const source = byType(document, 'acsource')[0];
  const diode = document.components.find((part) =>
    part.type === 'diode' || part.type === 'schottky');
  const resistors = byType(document, 'resistor');
  const meters = byType(document, 'voltmeter');
  if (!source || !diode || !resistors.length || !meters.length) {
    return 'Half-wave rectifier needs an AC source, diode, resistor load, and output voltmeter.';
  }
  const net = netMap(document);
  const loadMeter = meters.flatMap((meter) => resistors.map((resistor) => ({ meter, resistor })))
    .find(({ meter, resistor }) => {
      const resNets = [net(resistor, 'a'), net(resistor, 'b')];
      const meterNets = [net(meter, 'a'), net(meter, 'b')];
      return resNets.every((item) => meterNets.includes(item));
    });
  if (!loadMeter) return 'Measure the rectifier output across its load resistor.';
  const circuit = structuredClone(document);
  circuit.components.find((part) => part.id === source.id).params.frequency = 1;
  let state = null;
  const output = [];
  for (let frame = 0; frame < 60; frame += 1) {
    const result = analyzeCircuit(circuit, 1 / 60, state);
    state = result.state;
    if (!result.converged || result.warnings.length) {
      throw new Error(result.warnings[0] || 'rectifier solver did not converge');
    }
    if (frame === 14 || frame === 44) {
      output.push(Math.abs(result.componentReadouts[loadMeter.meter.id]?.voltage || 0));
    }
  }
  output.sort((a, b) => a - b);
  const inputAmplitude = Math.abs(Number(source.params.amplitude) || 0);
  return output[1] > Math.max(0.05, 0.1 * inputAmplitude) &&
    output[0] < output[1] * 0.2
    ? null : 'Rectifier output is not suppressed on one AC half-cycle.';
}

function npnAmplifierIssue(document) {
  const transistor = byType(document, 'npn')[0];
  const source = byType(document, 'acsource')[0];
  const meter = byType(document, 'voltmeter')[0];
  if (!transistor || !source || !meter || byType(document, 'resistor').length < 2 ||
      !byType(document, 'capacitor').length || !byType(document, 'vsource').length) {
    return 'Common-emitter amplifier needs NPN, DC supply, AC input, coupling capacitor, bias and collector resistors, and output meter.';
  }
  const net = netMap(document);
  if (![net(meter, 'a'), net(meter, 'b')].includes(net(transistor, 'c'))) {
    return 'Measure the common-emitter amplifier output at the NPN collector.';
  }
  const circuit = structuredClone(document);
  circuit.components.find((part) => part.id === source.id).params.frequency = 2;
  let state = null;
  const samples = [];
  for (let frame = 0; frame < 120; frame += 1) {
    const result = analyzeCircuit(circuit, 1 / 60, state);
    state = result.state;
    if (!result.converged || result.warnings.length) {
      const supply = byType(document, 'vsource')[0]?.params.voltage;
      return supply >= 4 && supply <= 6
        ? 'NPN stage did not settle. At 5 V, try a 1 kΩ collector resistor, about 220 kΩ base bias resistor, emitter directly to ground, and a 10 µF input coupling capacitor.'
        : 'NPN stage did not settle. Reduce collector resistance, rebias the base, and keep the emitter near ground.';
    }
    if (frame >= 60) samples.push(result.componentReadouts[meter.id]?.voltage);
  }
  const valid = samples.filter(Number.isFinite);
  return valid.length === samples.length &&
    Math.max(...valid) - Math.min(...valid) >
      Math.max(0.01, Math.abs(Number(source.params.amplitude) || 0) * 0.02)
    ? null : 'NPN collector output does not respond to the AC input.';
}

function nmosMotorIssue(document, prompt) {
  const transistor = byType(document, 'nmos')[0];
  const motor = byType(document, 'dc_motor')[0];
  const input = byType(document, 'logic_input')[0];
  if (!transistor || !motor || !input) {
    return 'NMOS motor switch needs an NMOS transistor, DC motor, and logic input.';
  }
  if (/\bflyback\b/i.test(prompt)) {
    const net = netMap(document);
    const motorNets = [net(motor, 'a'), net(motor, 'b')].sort();
    const diodes = document.components.filter((part) =>
      part.type === 'diode' || part.type === 'schottky');
    if (!diodes.some((part) => {
      const diodeNets = [net(part, 'a'), net(part, 'b')].sort();
      return diodeNets[0] === motorNets[0] && diodeNets[1] === motorNets[1];
    })) return 'Flyback diode must connect across the motor terminals.';
  }
  const current = (value) => solve(document, (circuit) => {
    circuit.components.find((part) => part.id === input.id).params.value = value;
  }, 30).componentReadouts[motor.id]?.current;
  const off = Math.abs(current(false) || 0);
  const on = Math.abs(current(true) || 0);
  return on > 0.001 && on > off * 5 + 0.0005
    ? null : 'Logic input does not switch motor current.';
}

function flashingLightIssue(document) {
  const lights = document.components.filter((part) =>
    ['led', 'rgb_led', 'lamp'].includes(part.type));
  if (!lights.length) return 'Flashing circuit needs a light output.';
  const clock = byType(document, 'clock')[0];
  const frequency = Number(clock?.params.frequency) || 1;
  const dt = 1 / Math.max(60, Math.min(1200, frequency * 12));
  const frames = Math.min(480, Math.max(60, Math.ceil(3 / frequency / dt)));
  let state = null;
  const levels = new Map(lights.map((part) => [part.id, []]));
  for (let frame = 0; frame < frames; frame += 1) {
    const result = analyzeCircuit(document, dt, state);
    state = result.state;
    if (!result.converged || result.warnings.length) {
      return 'Flashing circuit does not simulate reliably.';
    }
    for (const light of lights) {
      const readout = result.componentReadouts[light.id];
      const value = light.type === 'lamp'
        ? Math.abs(readout?.power || 0) : Math.abs(readout?.brightness || 0);
      levels.get(light.id).push(value);
    }
  }
  return lights.some((part) => {
    const values = levels.get(part.id);
    const high = Math.max(...values);
    const low = Math.min(...values);
    return high > 0.001 && low < high * 0.2;
  }) ? null : 'The requested light does not alternate between on and off.';
}

/** Return actionable behavior failures for circuit intents this simulator can test. */
export function missingRequestedBehavior(prompt, document) {
  if (!document || !Array.isArray(document.components) || !Array.isArray(document.wires)) {
    return ['Circuit document is incomplete.'];
  }
  const text = String(prompt ?? '');
  const checks = [];
  if (/\bleds?\b/i.test(text)) {
    checks.push(() => ledIntentIssues(document, text));
    checks.push(() => delayedLedIssue(document, text));
    checks.push(() => chasingLedsIssue(document, text));
  }
  if (/\bhigh[ -]?pass\b/i.test(text) && /\b(?:rc|capacitor|resistor)\b/i.test(text)) {
    checks.push(() => highPassIssue(document));
  }
  const manualControlText = text.replace(/\bto switch\b/gi, 'to control')
    .replace(/\b(?:transistor|mosfet)\s+switch\b/gi, 'active control');
  if (/\bbuzzer\b/i.test(text) &&
      /\b(?:switch|switched|pushbutton|button|toggle)\b/i.test(manualControlText)) {
    checks.push(() => switchedBuzzerIssue(document));
  }
  if (/\b(?:indicator|indicate|show)\b/i.test(text) &&
      /\b(?:led|lamp|light)\b/i.test(text) &&
      /\b(?:switch|pushbutton|button|toggle)\b/i.test(manualControlText) &&
      /\b(?:only|when|while|closed|on)\b/i.test(text)) {
    checks.push(() => switchedIndicatorIssue(document, text));
  }
  const manualControls = '(?:(?:push[ -]?)?buttons?|switches?)';
  const objective = /\b(?:leds?|lights?|lamps?|bulbs?|buzzers?|bells?|sounds?|motors?|fans?)\b/i.test(text);
  const allControls = new RegExp(`\\b(?:both|all)\\s+(?:of\\s+)?(?:(?:the|two|2|three|3)\\s+)?${manualControls}\\b|\\b${manualControls}\\s+(?:are\\s+)?(?:both|all)\\b`, 'i').test(text);
  const anyControls = new RegExp(`\\b(?:either|any)\\s+(?:of\\s+)?(?:(?:the|two|2|three|3)\\s+)?${manualControls}\\b|\\b${manualControls}\\s+(?:can\\s+)?(?:either|any)\\b`, 'i').test(text);
  const oneButtonActuates = /\b(?:press(?:ing|ed)?|held|pushing)\b.{0,60}\b(?:push[ -]?)?buttons?\b/i.test(text) ||
    /\b(?:push[ -]?)?buttons?\b.{0,100}\b(?:activat\w*|lights?|sounds?|powers?|turns?)\b/i.test(text);
  const selectiveLedControl = /\bleds?\b/i.test(text) &&
    /\b(?:only|while|remains?|stays?)\b/i.test(text) &&
    requestedLedColors(text).length >= 2;
  if (objective && (allControls || anyControls)) {
    checks.push(() => buttonControlledLoadIssue(document, text,
      allControls ? 'all' : 'any'));
  } else if (objective && oneButtonActuates && !selectiveLedControl) {
    checks.push(() => buttonControlledLoadIssue(document, text, 'single'));
  }
  if (/\b(?:two|2)\s+lamps?\b/i.test(text) && /\bparallel\b/i.test(text)) {
    checks.push(() => parallelLampsIssue(document));
  }
  if (/\b(?:potentiometer|pot)\b/i.test(text) && /\b(?:divider|wiper)\b/i.test(text)) {
    checks.push(() => potDividerIssue(document));
  }
  if (/\bhalf[ -]?wave\b/i.test(text) && /\brectif(?:ier|y)\b/i.test(text)) {
    checks.push(() => halfWaveIssue(document));
  }
  if (/\bnpn\b/i.test(text) && /\bcommon[ -]?emitter\b/i.test(text) &&
      /\bamplif(?:ier|y)\b/i.test(text)) {
    checks.push(() => npnAmplifierIssue(document));
  }
  if (/\b(?:n[ -]?channel mosfet|nmos)\b/i.test(text) && /\bmotor\b/i.test(text) &&
      /\b(?:logic input|flyback|switch)\b/i.test(text)) {
    checks.push(() => nmosMotorIssue(document, text));
  }
  if (/\b(?:blink(?:ing)?|flash(?:ing)?|puls(?:e|ing))\b/i.test(text) &&
      /\b(?:leds?|lights?|lamps?|bulbs?)\b/i.test(text)) {
    checks.push(() => flashingLightIssue(document));
  }
  const failures = [];
  for (const check of checks) {
    try {
      const issue = check();
      if (Array.isArray(issue)) failures.push(...issue);
      else if (issue) failures.push(issue);
    } catch (error) {
      failures.push(`Circuit behavior could not be verified: ${error.message}`);
    }
  }
  return failures;
}
