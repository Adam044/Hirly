const path = require('node:path');
const root = path.dirname(require.resolve('pdfjs-dist/package.json'));
module.exports = {
  standardFontDataUrl: path.join(root, 'standard_fonts') + '/',
  cMapUrl: path.join(root, 'cmaps') + '/',
  cMapPacked: true,
};
