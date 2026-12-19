import { buildAtlasPixels } from './atlasPixels.js';

self.onmessage = ({ data: size }) => {
  const pixels = buildAtlasPixels(size);
  self.postMessage(pixels, [pixels.surface.buffer, pixels.froth.buffer]);
};
