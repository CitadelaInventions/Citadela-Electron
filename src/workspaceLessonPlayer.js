import { motionEnabled } from './interfaceMotion.js';

const rect = (x, y, w, h, style = 'body', radius = 5) =>
  `<rect class="${style}" x="${x}" y="${y}" width="${w}" height="${h}" rx="${radius}"/>`;
const dot = (x, y, r = 5, style = 'pin') => `<circle class="${style}" cx="${x}" cy="${y}" r="${r}"/>`;
const path = (d, style = 'wire') => `<path class="${style}" d="${d}"/>`;
const text = (x, y, value, style = '') => `<text class="${style}" x="${x}" y="${y}">${value}</text>`;
const enter = (markup, move = '0px 10px', cue = 0) => `<g data-enter="${move}" data-cue="${cue}">${markup}</g>`;
const trace = (d, style = 'wire', cue = 0) => `<path data-draw data-cue="${cue}" class="${style}" d="${d}"/>`;
const motion = (markup, d, cue = 0) => `<g data-travel="${d}" data-cue="${cue}">${markup}</g>`;
const frame = (label, contents) => rect(22, 14, 486, 151, 'pane', 12) + text(37, 36, label, 'screen-label') + contents;
const chip = (x, y, label) => rect(x, y, 80, 46, 'chip', 6) + text(x + 13, y + 28, label) +
  [10, 23, 36].map((dy) => dot(x, y + dy, 3) + dot(x + 80, y + dy, 3)).join('');
const batch = (x, y, label) => rect(x, y, 116, 22, 'action', 5) + text(x + 9, y + 15, label);
const board = (inside) => rect(134, 43, 266, 104, 'board', 9) + inside;
const pads = (points) => points.map(([x, y]) => dot(x, y, 8, 'copper-pad') + dot(x, y, 2, 'bore')).join('');
const gear = (x, y, small = false, direction = 1) => {
  const scale = small ? .76 : 1;
  return `<g transform="translate(${x} ${y}) scale(${scale})"><g data-turn="${direction}">${dot(0, 0, 34, 'gear')}${dot(0, 0, 27, 'body')}${dot(0, 0, 8)}${path('M0-24v12', 'wire')}</g></g>`;
};
const solid = (x, y, outline = false) => `<g transform="translate(${x} ${y})">${path('M0 22 47 0 95 21v51l-48 22L0 71Z M0 22l47 22 48-23 M47 44v50', outline ? 'dim' : 'solid')}</g>`;
const cnc = (tool, extra = '') => path('M87 130h356M130 130V54h263v76M130 63h263M147 115h229M179 143h168', 'machine') +
  rect(166, 112, 199, 14, 'board', 1) + tool + extra;
const cutter = () => path('M-8-26H8v18L0 2-8-8Z', 'tool');
const code = (lines) => lines.map((line, i) => enter(text(143, 59 + 18 * i, line, 'code'), '-6px 0px', 80 + i * 230)).join('');
const schematic = () => chip(134, 75, 'Supply') + chip(315, 75, 'LED') + path('M214 111h46v25h55v-25', 'dim');
const signal = 'M214 85h34l23-18h22l22 18';
const pcbPads = [[162, 71], [162, 119], [372, 71], [372, 119]];
const route = 'M162 71h81l47 48h82';
const toolpath = 'M177 113V72h180v41Z';
const boardOutline = 'M157 61 360 53 375 132 169 143Z';
const flow = (y, deviation = 0) => `M100 ${y}h74q56 ${deviation} 106 0t149 0`;
const work = [
  'M157 61 360 53 375 132 169 143Z',
  'M153 61 367 61 367 135H153Z',
];

const animations = {
  planning: [
    () => frame('Planning · arrange blocks', board(enter(rect(170, 62, 84, 40, 'body'), '-12px 0px', 140) +
      enter(text(180, 86, 'Input hardware'), '-12px 0px', 140) + enter(rect(285, 96, 93, 37, 'body'), '15px 0px', 570) +
      enter(text(298, 119, 'PCB layout'), '15px 0px', 570))),
    () => frame('Planning · connect a prerequisite', rect(132, 65, 103, 47, 'body') + text(145, 92, 'Input hardware') +
      rect(294, 65, 94, 47, 'body') + text(308, 92, 'Control logic') + trace('M235 89h59m-7-5 7 5-7 5', 'wire', 300) +
      enter(batch(206, 126, 'Add arrow note'), '0px 8px', 820)),
    () => frame('Planning · see the next task', enter(batch(177, 52, '✓  Input hardware'), '0px 6px', 190) +
      enter(batch(177, 81, 'Ready  ·  Control logic'), '0px 6px', 590) + enter(batch(177, 110, 'Waiting  ·  PCB layout'), '0px 6px', 920)),
    () => frame('Planning · open the linked workspace', enter(rect(143, 59, 126, 67, 'body') + text(158, 82, 'Input hardware') +
      batch(147, 95, 'Open Schematic'), '-10px 0px', 180) +
      enter(chip(313, 77, 'Sensor input') + trace('M269 103h44'), '15px 0px', 880)),
  ],
  schematic: [
    () => frame('Schematic · component library', chip(135, 95, 'Supply') + enter(chip(312, 75, 'LED'), '-110px -29px') + batch(55, 55, 'Place component')),
    () => frame('Schematic · pin wiring', schematic() + trace(signal) + motion(dot(0, 0, 5, 'hot'), signal)),
    () => frame('Schematic · reroute', schematic() + path('M214 85h101', 'dim') + enter(trace(signal), '0px 12px')),
    () => frame('Schematic · edit values', schematic() + trace(signal) + enter(batch(352, 45, 'LED · 2.0 V'), '25px 0px', 400)),
  ],
  preview: [
    () => frame('3D View · fit circuit', enter(solid(221, 51), '-42px 12px') + trace('M138 119q32-76 80-65', 'dim')),
    () => frame('3D View · connect two pins', schematic() + trace(signal) + motion(dot(0, 0, 6, 'hot'), signal)),
    () => frame('3D View · electron microscope', trace('M120 90h290', 'machine') + motion(dot(0, 0, 8, 'hot'), 'M132 90h268') +
      enter(batch(184, 116, 'Signal front'), '0px 8px', 750) + motion(dot(0, 0, 3, 'pin'), 'M141 90h47', 300)),
    () => frame('3D View · interactive control', schematic() + path(signal, 'dim') + enter(batch(252, 45, 'Switch on'), '0px 10px', 160) +
      motion(dot(0, 0, 7, 'hot'), signal, 800)),
  ],
  pcb: [
    () => frame('PCB · import', enter(board(pads(pcbPads)), '0px 27px') + enter(path('M162 71l210 48m-210 0L372 71', 'dim'), '0px 0px', 500)),
    () => frame('PCB · compact placement', board(pads([[160, 67], [160, 119]]) +
      enter(chip(246, 78, 'Footprint'), '64px 8px')) + trace('M150 53h196v85H150Z', 'cut', 650)),
    () => frame('PCB · route top and bottom', board(pads(pcbPads) + trace(route, 'copper', 0) + trace('M162 119h64l52-48h94', 'back', 460) +
      enter(dot(227, 119, 8, 'copper-pad') + dot(227, 119, 3, 'bore'), '0px 0px', 700))),
    () => frame('PCB · board check', board(pads(pcbPads) + path(route, 'copper')) + enter(batch(302, 130, 'Clearances OK'), '24px 0px', 550)),
    () => frame('PCB · trace isolation', board(pads(pcbPads) + path(route, 'copper') + trace('M158 61h91l47 48h82M159 81h80l47 48h92', 'cut', 270))),
  ],
  ide: [
    () => frame('IDE · board selection', chip(201, 88, 'ESP32') + enter(batch(132, 47, 'ESP32 Dev Module'), '-13px 10px') +
      trace('M210 69l27 18', 'wire', 620)),
    () => frame('IDE · code editor', code(['void setup() {', '  pinMode(2, OUTPUT);', '  digitalWrite(2, HIGH);', '}'])),
    () => frame('IDE · compilation', code(['Compiling sketch…', 'Linking firmware…', 'Build complete']) + enter(batch(327, 114, 'Run sketch'), '8px 0px', 900)),
    () => frame('IDE · USB serial', chip(295, 74, 'Board') + enter(rect(104, 88, 52, 23, 'tool'), '-22px 0px') + trace('M156 99h139', 'wire', 360) +
      enter(batch(185, 122, 'COM3 · Open'), '0px 6px', 830)),
    () => frame('IDE · upload and monitor', chip(313, 58, 'ESP32') + motion(dot(0, 0, 6, 'hot'), 'M124 92h188') + enter(batch(131, 117, 'Serial · Ready'), '0px 8px', 950)),
  ],
  designer: [
    () => frame('CNC Designer · stock and tool', enter(rect(152, 59, 224, 74, 'board'), '25px -10px') + trace('M153 142h222', 'dim', 380) +
      enter(text(216, 156, '120 × 80 mm'), '0px -6px', 570)),
    () => frame('CNC Designer · align object', board(enter(gear(270, 94, true, 0), '-77px 22px')) + trace('M265 53v82M210 94h100', 'dim', 720)),
    () => frame('CNC Designer · machining operations', board(trace('M177 70h170v48H177Z', 'cut') + enter(dot(261, 93, 10, 'bore'), '0px -17px', 600) +
      enter(batch(288, 126, 'Outside + drill'), '0px 7px', 900))),
    () => frame('CNC Designer · toolpath preview', board(path(toolpath, 'dim') + trace(toolpath, 'cut') + motion(cutter(), toolpath, 220))),
    () => frame('CNC Designer · export', enter(batch(125, 68, 'Isolation · T1'), '-25px 0px') + enter(batch(125, 94, 'Drilling · T2'), '-25px 0px', 300) +
      trace('M246 93h72', 'wire', 620) + enter(batch(326, 82, 'Save .gcode'), '16px 0px', 860)),
  ],
  cnc: [
    () => frame('CNC · controller link', cnc(path('M260 62v45', 'dim'), trace('M118 125q-68 0-58-44h58', 'wire')) + enter(batch(48, 57, 'Controller online'), '-12px 0px', 650)),
    () => frame('CNC · machine home', cnc(motion(cutter(), 'M302 102 175 102 175 75')) + enter(batch(173, 68, 'Work offset G55'), '0px -8px', 790)),
    () => frame('CNC · review loaded G-code', cnc(cutterAt(175, 113), trace('M175 113h32l36-22h64l35 22h23', 'cut'))),
    () => frame('CNC · live cutting progress', cnc(motion(cutter(), 'M173 113h189'), trace('M173 113h189', 'cut', 360)) +
      enter(batch(64, 51, 'Running'), '0px -8px', 500)),
    () => frame('CNC · tool change', cnc(motion(cutter(), 'M258 64v50', 650), enter(rect(240, 111, 36, 4, 'copper-pad'), '0px -8px', 230)) +
      enter(batch(305, 62, 'Probe work Z'), '12px 0px', 420)),
  ],
  optical: [
    () => frame('Optical · camera and crosshair', board(enter(path('M266 71v53m-31-26h62', 'wire'), '29px -26px') +
      enter(dot(266, 98, 8, 'bore'), '0px 0px', 500))),
    () => frame('Optical · detect board edges', board(path(boardOutline, 'dim') + trace(boardOutline, 'cut', 280) +
      motion(path('M0-36v72', 'wire'), 'M150 99h228', 0))),
    () => frame('Optical · adjust and align outline', board(path(work[0], 'dim') + trace(work[1], 'wire', 470) +
      motion(dot(0, 0, 6, 'hot'), 'M157 61L153 61') + enter(batch(318, 131, 'G55 aligned'), '0px 7px', 850))),
    () => frame('Optical · inspect traces', board(path(route, 'copper') + motion(dot(0, 0, 8, 'hot'), route)) +
      enter(batch(352, 44, 'Review segment'), '0px 7px', 850)),
  ],
  plotter: [
    () => frame('Plotter · paper and pen', rect(154, 52, 220, 95, 'body') + trace('M154 148v-21m0 21h23', 'cut') + enter(text(187, 138, 'Work zero'), '0px 8px', 500)),
    () => frame('Plotter · draw or import', rect(132, 47, 270, 102, 'body') + trace('M171 106q30-55 56 0t59 0t66 0') + motion(dot(0, 0, 5, 'hot'), 'M171 106q30-55 56 0t59 0t66 0')),
    () => frame('Plotter · lettering', rect(132, 47, 270, 102, 'body') + trace('M188 115V77l31 38V77m14 38V77h25m-25 18h20m-20 20h25m12-38h34m-17 0v38', 'wire')),
    () => frame('Plotter · CNC preview', cnc(motion(cutter(), 'M177 83v29h148V83', 0), trace('M177 112h148', 'cut', 400))),
  ],
  mechanical: [
    () => frame('Mechanical · design gear', enter(gear(232, 95, false, 1), '-54px 0px') + enter(batch(310, 80, '24 teeth · M2'), '10px 0px', 640)),
    () => frame('Mechanical · mesh gear train', gear(198, 95, false, 1) + enter(gear(254, 95, true, -1.32), '34px 0px') + enter(gear(310, 95, false, 1), '51px 0px', 500)),
    () => frame('Mechanical · drive a gear train', gear(215, 91, false, 1) + gear(271, 91, true, -1.32) + gear(325, 91, false, 1) +
      enter(batch(85, 126, '300 RPM source'), '-10px 0px', 240) + enter(batch(336, 125, 'Run motor'), '6px 6px', 580)),
    () => frame('Mechanical · orbit with the carrier', dot(264, 96, 65, 'wire') + gear(264, 96, true, 1.15) +
      trace('M310 96a46 46 0 1 1-46-46', 'dim', 250) + motion(dot(0, 0, 14, 'gear'), 'M310 96a46 46 0 1 1-46-46') +
      enter(batch(342, 126, 'Carrier output'), '0px 6px', 760)),
    () => frame('Mechanical · gear floors', trace('M140 112h221m-221-44h221', 'dim') + gear(220, 111, true, 0) +
      enter(gear(220, 66, true, 0), '0px 45px') + trace('M220 111v-45', 'wire', 620) +
      enter(batch(329, 73, 'Link shafts'), '0px 7px', 880)),
    () => frame('Mechanical · tooth flank stress', gear(231, 95, false, .65) + gear(294, 95, true, -.87) +
      trace('M265 87l-7 9 2 9m11-17 4 9-5 8', 'cut', 610) + enter(batch(331, 113, '438 MPa contact'), '4px 8px', 950)),
    () => frame('Mechanical · transfer full-size profiles', board(enter(gear(218, 91, false, 0), '-61px 0px') +
      enter(gear(314, 97, true, 0), '62px 0px', 320)) + trace('M161 145h210', 'dim', 890)),
  ],
  engineering: [
    () => frame('Engineering · dimensioned sketch', trace('M167 65h197v62H167Z') + trace('M167 55h197m-197-5v10m197-10v10', 'dim', 420) +
      enter(text(238, 49, 'plate_width'), '0px 6px', 850)),
    () => frame('Engineering · extrude and cut', solid(207, 48, true) + enter(solid(207, 48), '0px 25px', 370) +
      enter(dot(252, 76, 11, 'bore'), '0px -14px', 980)),
    () => frame('Engineering · face tool wheel', solid(197, 50, true) +
      enter(dot(246, 78, 35, 'dim') + dot(246, 78, 11, 'board') + text(219, 35, 'Push/Pull') +
        text(274, 74, 'Add pad') + text(222, 125, 'Cut pocket') + text(153, 74, 'Round edge'), '0px 7px', 360) +
      enter(batch(305, 139, 'Drag to set depth'), '0px 6px', 980)),
    () => frame('Engineering · linked configurations', rect(204, 69, 92, 48, 'dim') + enter(rect(204, 69, 158, 48, 'board'), '-22px 0px', 360) +
      enter(batch(72, 81, 'width = 98 mm'), '-8px 0px', 720)),
    () => frame('Engineering · assembly mate', solid(188, 48) + enter(solid(264, 53), '72px 11px') +
      enter(batch(326, 132, 'Interference check'), '0px 7px', 930)),
    () => frame('Engineering · send profile to CAM', board(trace('M170 61h184v68H170Z', 'cut') + enter(dot(198, 83, 7, 'bore'), '0px 4px', 440)) +
      enter(batch(295, 139, '1:1 CNC profile'), '0px 9px', 820)),
  ],
  model: [
    () => frame('3D Modeling · place', enter(solid(222, 48, true), '-49px -20px') + enter(solid(222, 48), '0px -12px', 660)),
    () => frame('3D Modeling · resize a face', solid(192, 49, true) + enter(solid(245, 49), '-53px 0px') +
      motion(dot(0, 0, 6, 'hot'), 'M286 95h55') + enter(text(323, 127, '+12 mm'), '0px 8px', 850)),
    () => frame('3D Modeling · boolean union', solid(180, 51) + enter(solid(246, 59), '39px 12px') +
      enter(batch(339, 121, 'Union applied'), '0px 6px', 870)),
    () => frame('3D Modeling · vertex edit', solid(216, 48) + motion(dot(0, 0, 6, 'hot'), 'M311 69l19-15') + trace('M263 48 330 54v60', 'cut', 660)),
    () => frame('3D Modeling · volume brush', solid(216, 48) + trace('M237 60q32 16 70 3', 'cut', 280) +
      motion(dot(0, 0, 9, 'hot'), 'M237 60q32 16 70 3') + enter(batch(322, 131, 'Release to apply'), '0px 7px', 850)),
    () => frame('3D Modeling · morph wheel', solid(216, 48) + enter(dot(218, 91, 37, 'pane'), '0px 6px') +
      enter(text(199, 94, 'Stretch'), '0px 5px', 280) + motion(dot(0, 0, 6, 'hot'), 'M340 106h59') +
      enter(batch(323, 135, 'X-axis stretched'), '13px 0px', 880)),
    () => frame('3D Modeling · shape program', enter(batch(107, 81, 'Shape program'), '-22px 0px') + trace('M226 92h50', 'wire', 350) + enter(solid(281, 50), '0px 16px', 690)),
    () => frame('3D Modeling · export', solid(172, 51) + trace('M273 94h54', 'wire', 440) + enter(batch(329, 83, 'GLB · Export'), '15px 0px', 720)),
  ],
  aero: [
    () => frame('Aerodynamics · model in the tunnel', enter(solid(222, 47), '0px -24px') + trace(flow(61, -22), 'back', 380) + trace(flow(133, 21), 'back', 490)),
    () => frame('Aerodynamics · change airflow', solid(221, 48) + trace('M99 143h31m221 0h83', 'dim') + motion(dot(0, 0, 5, 'hot'), 'M121 143h220') +
      trace(flow(63, -32), 'back', 700)),
    () => frame('Aerodynamics · tracer stream', solid(219, 47) + [-29, -23, 23, 29].map((delta, i) => {
      const stream = flow(i < 2 ? 68 + i * 11 : 101 + i * 9, delta);
      return path(stream, 'dim') + motion(dot(0, 0, 4, i === 1 ? 'hot' : 'pin'), stream, i * 145);
    }).join('')),
    () => frame('Aerodynamics · drag estimate', solid(130, 48) + enter(batch(297, 65, '20.0 m/s'), '10px 0px') +
      enter(batch(297, 94, '245 Pa'), '10px 0px', 320) + enter(batch(297, 123, '0.18 N'), '10px 0px', 640)),
  ],
  liquidity: [
    () => frame('Liquidity · immersion', rect(134, 64, 266, 83, 'board') +
      enter(solid(218, 48), '0px -24px') + trace('M137 93h95m76 0h90', 'back', 460)),
    () => frame('Liquidity · surface ripples', rect(134, 63, 266, 83, 'board') +
      [18, 30, 45, 59].map((r, i) => enter(`<ellipse class="back" cx="265" cy="106" rx="${r}" ry="${r / 2.7}" fill="none"/>`, '0px 3px', 160 + i * 230)).join('')),
    () => frame('Liquidity · through-flow', rect(125, 61, 280, 79, 'board') +
      enter(solid(218, 51, true), '10px -8px') + trace('M128 99h274', 'back', 240) +
      motion(dot(0, 0, 5, 'hot'), 'M132 99h262', 450)),
  ],
  heat: [
    () => frame('Heat dissipation · setup', solid(135, 52) + enter(batch(300, 58, 'Copper'), '14px 0px') +
      enter(batch(300, 85, '22 °C'), '14px 0px', 250) + enter(batch(300, 112, '101.325 kPa'), '14px 0px', 470)),
    () => frame('Heat dissipation · heat source', solid(210, 47) +
      motion(dot(0, 0, 6, 'hot'), 'M185 51l65 37', 130) + enter(dot(250, 88, 14, 'hot'), '0px 2px', 710)),
    () => frame('Heat dissipation · conduction', solid(210, 47) +
      [9, 17, 26, 34].map((r, i) => enter(`<ellipse class="cut" cx="249" cy="95" rx="${r}" ry="${r / 1.65}" fill="none"/>`, '1px 3px', 160 + i * 220)).join('')),
  ],
  project: [
    () => frame('Project · archive files', enter(batch(104, 59, 'Schematic'), '20px 10px') + enter(batch(104, 87, 'PCB + sketches'), '20px 6px', 270) +
      enter(batch(104, 115, 'CNC + models'), '20px 3px', 540) + trace('M222 97h97', 'wire', 680) + enter(batch(323, 84, 'Project.ci2e'), '0px 8px', 920)),
    () => frame('Project · attach a local file', enter(batch(92, 83, 'drawing.svg'), '-35px 0px') + trace('M216 96h101', 'wire', 430) +
      enter(batch(324, 84, 'Attachments (1)'), '14px 0px', 780)),
    () => frame('Project · pair to Contra', enter(batch(101, 79, 'Citadela account'), '-11px 6px') + trace('M223 90h88', 'wire', 400) +
      enter(batch(319, 79, 'Contra paired'), '14px 0px', 680)),
    () => frame('Project · exchange revisions', batch(95, 78, 'Your workspace') + batch(321, 78, 'Shared project') +
      motion(dot(0, 0, 6, 'hot'), 'M215 79h102') + motion(dot(0, 0, 5, 'pin'), 'M317 104H215', 680)),
    () => frame('Project · share a LAN invitation', batch(88, 83, 'Start Workflow') + trace('M206 94h71', 'wire', 260) +
      enter(batch(286, 67, 'Copy invitation') + batch(286, 98, 'Admit guest'), '11px 0px', 550)),
    () => frame('Project · collaborator controls', batch(90, 69, 'Guest · Planning') + trace('M207 80h66', 'wire', 380) +
      enter(batch(285, 62, 'Pause connection'), '10px 0px', 680) + enter(batch(285, 98, 'Review AI request'), '10px 0px', 860)),
  ],
  documentation: [
    () => frame('Documentation · add a block', rect(132, 59, 104, 87, 'board') + enter(text(146, 83, 'Project notes'), '0px 10px', 200) +
      enter(dot(302, 103, 23, 'body') + batch(331, 91, 'Add text'), '11px 0px', 550)),
    () => frame('Documentation · import a perspective', enter(rect(84, 51, 143, 95, 'board') + solid(117, 68), '-14px 0px', 250) +
      trace('M233 96h68', 'wire', 490) + enter(batch(305, 83, 'Capture view'), '12px 0px', 740)),
    () => frame('Documentation · review a draft', enter(batch(86, 82, 'Draft with AI'), '-12px 0px', 130) +
      trace('M203 93h78', 'wire', 420) + enter(batch(288, 70, 'Review draft') + batch(288, 98, 'Add to document'), '8px 0px', 680)),
    () => frame('Documentation · export', enter(batch(99, 82, 'Choose Word'), '-12px 0px', 130) +
      trace('M216 94h80', 'wire', 500) + enter(batch(309, 83, 'Export document'), '8px 0px', 770)),
  ],
  chat: [
    () => frame('Project Chat · find a room', enter(batch(85, 66, 'Planning') + batch(85, 99, 'Citadela IDE'), '-12px 0px') +
      trace('M202 110h86', 'wire', 325) + enter(batch(295, 97, 'IDE room'), '10px 0px', 610)),
    () => frame('Project Chat · share a file', enter(batch(91, 83, 'wiring.txt'), '-12px 0px') +
      motion(dot(0, 0, 5, 'hot'), 'M210 94h70', 330) + enter(batch(287, 82, 'Attachment sent'), '12px 0px', 650)),
    () => frame('Project Chat · all conversations', enter(batch(93, 82, 'All rooms'), '0px 8px') +
      enter(batch(283, 66, 'Project · update'), '12px 0px', 260) + enter(batch(283, 99, 'PCB · review'), '12px 0px', 520)),
  ],
  browser: [
    () => frame('Browser · open a shortcut', enter(batch(88, 82, '+ New browser tab'), '-16px 0px') + trace('M205 94h65', 'wire', 360) +
      enter(batch(274, 65, 'GitHub') + batch(274, 95, 'Tinkercad'), '0px 13px', 550)),
    () => frame('Browser · workbench tabs', batch(79, 78, 'Engineering') + rect(200, 78, 118, 22, 'action') +
      enter(dot(218, 89, 7) + dot(251, 89, 7, 'hot') + text(292, 92, '+'), '0px -8px', 420) + text(219, 118, 'Site icons')),
    () => frame('Browser · image wheel', enter(rect(78, 66, 106, 65, 'board') + path('M91 117l25-24 13 12 14-17 26 29Z'), '0px 6px') +
      trace('M187 95h61', 'wire', 380) + enter(dot(266, 96, 17, 'body'), '0px 4px', 580) +
      enter(batch(290, 64, 'Copy image') + batch(290, 96, 'CNC Designer'), '10px 0px', 730)),
    () => frame('Browser · selection to sketch', enter(batch(79, 80, 'int pin = 2;'), '-10px 0px') +
      trace('M196 91h99', 'wire', 400) + enter(batch(300, 80, 'Citadela IDE'), '12px 0px', 660)),
    () => frame('Browser · page actions', enter(batch(84, 83, 'Link'), '-13px 0px') + trace('M202 94h69', 'wire', 400) +
      enter(batch(282, 64, 'Open in new tab') + batch(282, 96, 'Copy link'), '12px 0px', 650)),
  ],
};

function cutterAt(x, y) { return `<g transform="translate(${x} ${y})">${cutter()}</g>`; }

export function playLesson(picture, workspace, step) {
  picture.innerHTML = animations[workspace][step]();
  animatePicture(picture);
}

export function playNavigation(picture, workspace, [name, keys, , result]) {
  const flowDemo = result === 'Particles paused' || result === 'Continuous particle ray';
  const diagram = flowDemo ? solid(352, 48, true) + [-22, 0, 25].map((delta, index) => {
    const rail = `M268 ${71 + index * 21}q30 ${delta} 70 0`;
    return trace(rail, 'back', 180) + motion(dot(0, 0, 4, 'hot'), rail, 70 + index * 160);
  }).join('') : rect(283, 62, 157, 56, 'board') + enter(text(298, 94, name), '0px 8px', 610);
  picture.innerHTML = frame(workspace + ' · navigation', `<g data-keycap><rect class="key-shadow" x="85" y="81" width="145" height="42" rx="8"/>
    <rect class="key-top" x="85" y="77" width="145" height="42" rx="8"/><text class="key-label" x="157" y="103" text-anchor="middle">${keys}</text></g>` +
    trace('M234 99h37m-6-5 6 5-6 5', 'wire', 510) + diagram +
    enter(rect(283, 133, 157, 22, 'action') + text(292, 148, result), '0px 7px', flowDemo ? 1220 : 780));
  if (motionEnabled()) {
    picture.querySelector('[data-keycap]').animate([{ translate: '0 0' }, { translate: '0 4px', offset: .36 },
      { translate: '0 4px', offset: .65 }, { translate: '0 0' }], { delay: 440, duration: 360, easing: 'ease' });
  }
  animatePicture(picture);
}

function animatePicture(picture) {
  const reduced = !motionEnabled();
  for (const item of picture.querySelectorAll('[data-travel], [data-enter], [data-draw], [data-turn]')) {
    const delay = Number(item.dataset.cue || 0) + 60;
    const timing = { duration: reduced ? 1 : 920, delay: reduced ? 0 : delay, easing: 'cubic-bezier(.23,.73,.27,1)', fill: 'both' };
    if (item.hasAttribute('data-draw')) {
      const length = item.getTotalLength();
      item.style.strokeDasharray = String(length);
      item.animate([{ strokeDashoffset: length }, { strokeDashoffset: 0 }], timing);
    } else if (item.dataset.travel) {
      item.style.offsetPath = `path('${item.dataset.travel}')`;
      item.style.offsetAnchor = '0 0';
      item.style.offsetRotate = '0deg';
      item.animate([{ offsetDistance: '0%', opacity: .35 }, { offsetDistance: '100%', opacity: 1 }],
        { ...timing, duration: reduced ? 1 : 1580 });
    } else if (item.hasAttribute('data-turn')) {
      item.style.transformOrigin = '0px 0px';
      item.animate([{ rotate: '0deg' }, { rotate: Number(item.dataset.turn) * 142 + 'deg' }],
        { ...timing, duration: reduced ? 1 : 2800, easing: 'ease-in-out' });
    } else {
      item.animate([{ translate: item.dataset.enter, opacity: 0 }, { translate: '0px 0px', opacity: 1 }], timing);
    }
  }
}
