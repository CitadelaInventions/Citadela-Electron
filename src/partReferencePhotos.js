const images = import.meta.glob('./assets/reference-photos/*.jpg', { eager: true, import: 'default' });
const references = {
  to92: ['TO-92 package', 'Pxchanh'],
  to220: ['TO-220 package', 'John Dalton'],
  transistors: ['Several transistor packages', 'Mister rf'],
  rectifier: ['Axial rectifier package', 'Zxelt'],
  diode: ['Small glass axial diode', 'Vonvon'],
  usb: ['USB connector families', 'Viljo Viitanen'],
  'usb-c': ['USB Type-C connector', 'Santeri Viinamäki'],
  inductor: ['Toroidal inductor packages', 'Scwerllguy'],
  segment: ['Seven-segment display', 'Haragayato'],
  lcd: ['Character LCD module', 'Autopilot'],
  servo: ['SG90 micro servo', 'Suyash Dwivedi'],
  sonar: ['HC-SR04 ultrasonic module', 'SparkFun'],
  antenna: ['RP-SMA antenna connections', 'Lucasbosch'],
  relay: ['Electromechanical relay', 'FDominec'],
  peltier: ['Peltier module', 'Lateiner'],
};

export function partReferencePhoto(part) {
  const { type = '', model = '', package: body = '' } = part;
  const compact = body.toUpperCase().replace(/[^\dA-Z]/g, '');
  const name = model.toUpperCase();
  let key;
  if (type.startsWith('usb_c')) key = 'usb-c';
  else if (type.startsWith('usb_')) key = 'usb';
  else if (type === 'ultrasonic_hcsr04') key = 'sonar';
  else if (/^TO92/.test(compact)) key = 'to92';
  else if (/TO220/.test(compact)) key = 'to220';
  else if (/^(SOT23|TO3|TO126)/.test(compact)) key = 'transistors';
  else if (/DO41|SOD57/.test(compact) || name === '1N4007') key = 'rectifier';
  else if (/DO35/.test(compact) || name === '1N4148') key = 'diode';
  else if (type === 'inductor' && /toroid/i.test(`${body} ${part.subtype ?? ''}`)) key = 'inductor';
  else if (type === 'segment_display') key = 'segment';
  else if (type === 'i2c_screen' && !/OLED/i.test(name)) key = 'lcd';
  else if (type === 'servo' && /SG90|MG90|micro/i.test(`${name} ${body}`)) key = 'servo';
  else if (type.startsWith('relay')) key = 'relay';
  else if (type === 'peltier') key = 'peltier';
  else if (type === 'rf_antenna' && /SMA|Wi-?Fi/i.test(`${body} ${part.subtype ?? ''}`)) key = 'antenna';
  const src = images[`./assets/reference-photos/${key}.jpg`];
  if (!src) return null;
  const [label, credit] = references[key];
  return { src, label, credit };
}
