// Manufacturer package contact dimensions from the named KiCad library footprints.
import verified from './data/pcb-contact-packages.json' with { type: 'json' };

const tht = (pin, number, x, y, width = 1.65, drill = .9) =>
  ({ pin, number, x, y, width, height: width, shape: 'circle', drill: [drill, drill] });
const smd = (pin, number, x, y, width, height) =>
  ({ pin, number, x, y, width, height, shape: 'rect' });
const numbered = (x, y, n) => tht(`p${n}`, String(n), x, y);
const shell = (number, x, y) => tht('shield', number, x, y, 2.8, 2);

// Representative layouts for parts without a vendor-specific mounting pattern.
const generic = {
  usb_a_3: { width: 15, height: 15, pads: [
    ...[-3.5, -1, 1, 3.5].map((x, i) => numbered(x, -4.5, i + 1)),
    ...[-4, -2, 0, 2, 4].map((x, i) => numbered(x, -2.25, i + 5)),
    shell('10', -6.55, .4), shell('10', 6.55, .4),
  ] },
  usb_b_3: { width: 14, height: 17, pads: [
    ...[[-1.25, -5], [1.25, -5], [1.25, -2.5], [-1.25, -2.5]].map(([x, y], i) => numbered(x, y, i + 1)),
    ...[-4, -2, 0, 2, 4].map((x, i) => numbered(x, .1, i + 5)),
    shell('10', -6, 3.2), shell('10', 6, 3.2),
  ] },
  usb_c_6: { width: 10, height: 7.5, pads: [
    ...['gnd', 'vbus', 'cc1', 'dp', 'dm', 'cc2'].map((pin, i) => smd(pin, pin.toUpperCase(), (i - 2.5) * .8, -3, .45, 1.1)),
    ...[-4.5, 4.5].flatMap((x) => [-2.2, 1.9].map((y) => smd('shield', 'S1', x, y, 1.25, 1.45))),
  ] },
  usb_micro_3: { width: 14, height: 7.5, pads: [
    ...Array.from({ length: 10 }, (_, i) =>
      smd(`p${i + 1}`, String(i + 1), (i % 5 - 2) * .65 + (i < 5 ? -2.2 : 2.2), -2.2, .4, 1.2)),
    ...[-5.65, 5.65].flatMap((x) => [-1.15, 2.15].map((y) => smd('shield', '11', x, y, 1.4, 1.5))),
  ] },
  dc_motor: { width: 33, height: 21, pads: [
    tht('a', '1', -14.7, .46 * 10, 2.5, 1.25),
    tht('b', '2', -14.7, -.46 * 10, 2.5, 1.25),
  ] },
};

export const isUsbConnector = (type) => typeof type === 'string' && type.startsWith('usb_');
export const componentPackage = (type) => verified[type] ?? generic[type];
const usbLibraryOrigins = { usb_a: [3.5, 3.7], usb_c: [0, -.9], usb_c_16: [0, -.75],
  usb_micro: [0, 0], usb_mini: [0, 0] };
export const usbPackageOrigin = (type) => usbLibraryOrigins[type];

export function packagePinAliases(type) {
  return componentPackage(type)?.pads.flatMap(({ pin, aliases }) => (aliases ?? []).map((alias) => [pin, alias])) ?? [];
}

export function usbPowerPins(definition) {
  if (!isUsbConnector(definition?.type)) return null;
  const contacts = (label) => definition.pins.filter((pin) => pin.label === label).map((pin) => pin.id);
  return { positive: contacts('VBUS'), ground: contacts('GND') };
}
