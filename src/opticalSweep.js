// Plan a serpentine sweep with overlap. At angled orientations use a
// conservative square inside the rotated image so every tile covers its cell.
export function planOpticalSweep(region, image, density, cameraOffset, bounds, angleDegrees = 0) {
  const { minX, maxX, minY, maxY } = region;
  const width = maxX - minX, height = maxY - minY;
  if (![minX, maxX, minY, maxY, density].every(Number.isFinite) || width < 1 || height < 1 || density <= 0) {
    throw new Error('Choose a workspace scan region at least 1 mm wide and tall, and calibrate the camera.');
  }
  const angle = angleDegrees * Math.PI / 180;
  const cosine = Math.abs(Math.cos(angle)), sine = Math.abs(Math.sin(angle));
  const inset = Math.min(image.width, image.height) / (sine + cosine);
  const [tileWidth, tileHeight] = sine < .0001 ? [image.width, image.height] :
    cosine < .0001 ? [image.height, image.width] : [inset, inset];
  const count = (length, tile) => Math.max(1, Math.ceil(length * density / (tile * .82)));
  const columns = count(width, tileWidth), rows = count(height, tileHeight);
  if (!Number.isFinite(columns * rows) || columns * rows > 20000) {
    throw new Error('The camera needs more than 20,000 frames for this region. Use a wider camera view or scan a smaller region.');
  }
  const stops = [];
  for (let row = 0; row < rows; row += 1) {
    for (let i = 0; i < columns; i += 1) {
      const col = row % 2 ? columns - 1 - i : i;
      const x = minX + (col + .5) * width / columns - cameraOffset.x;
      const y = minY + (row + .5) * height / rows - cameraOffset.y;
      if (x < bounds.x.min || x > bounds.x.max || y < bounds.y.min || y > bounds.y.max) {
        throw new Error('Part of the camera sweep is outside homed travel. Inset the region to allow for the camera offset.');
      }
      stops.push({ x, y });
    }
  }
  const pixelsPerMm = Math.min(density, 6, 1600 / Math.max(width, height));
  return { stops, pixelsPerMm, width: Math.ceil(width * pixelsPerMm), height: Math.ceil(height * pixelsPerMm) };
}
