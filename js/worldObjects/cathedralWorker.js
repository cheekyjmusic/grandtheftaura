import { generatePixels, patterns } from './cathedralPixels.js';

for (const key of Object.keys(patterns)) {
  const images = generatePixels(key);
  self.postMessage({ key, images }, images.map(image => image.data.buffer));
}
self.close();
