export const solidDefinitions = [
  ['Box', 'Solids', [20, 20, 20]], ['Rounded box', 'Solids', [20, 20, 20]],
  ['Sphere', 'Solids', [20, 20, 20]], ['Hemisphere', 'Solids', [20, 10, 20]],
  ['Cylinder', 'Solids', [20, 20, 20]], ['Cone', 'Solids', [20, 20, 20]],
  ['Pyramid', 'Solids', [16, 20, 16]], ['Roof', 'Solids', [24, 14, 20]],
  ['Wedge', 'Solids', [24, 15, 20]], ['Capsule', 'Solids', [16, 29, 16]],
  ['Torus', 'Openings', [26, 26, 22]], ['Tube', 'Openings', [20, 19, 20]],
  ['Washer', 'Openings', [24, 4, 24]], ['Arch', 'Openings', [24, 24, 12]],
  ['Triangular prism', 'Faceted', [20, 14, 20]], ['Hex prism', 'Faceted', [22, 14, 22]],
  ['Octahedron', 'Faceted', [20, 20, 20]], ['Dodecahedron', 'Faceted', [20, 20, 20]],
  ['Icosahedron', 'Faceted', [20, 20, 20]], ['Star', 'Patterns', [24, 6, 24]],
  ['Heart', 'Patterns', [24, 7, 24]], ['Arrow', 'Patterns', [26, 6, 20]],
  ['Cross', 'Patterns', [24, 6, 24]], ['Cog', 'Patterns', [26, 6, 26]],
];

export const solidNames = new Set(solidDefinitions.map(([name]) => name));
