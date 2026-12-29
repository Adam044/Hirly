const fs = require('node:fs');
const path = require('node:path');

function buildCore() {
  const root = path.resolve(__dirname, '../public/styling');
  const read = name => fs.readFileSync(path.join(root, name), 'utf8');
  // Keep main.css as the source of component order. Templates load fonts and their own page styles directly.
  return read('main.css').replace(/^@import\s+([^;]+);.*$/gm, (_, target) => {
    const component = target.match(/^['"](components\/[\w-]+\.css)['"]$/);
    if (!component) return '';
    return read(component[1]).replace(/url\((['"]?)(?![/'"]|[a-z]+:|#)([^)'"]+)\1\)/gi,
      'url($1/styling/components/$2$1)');
  });
}

module.exports = function publicStyles(app) {
  const css = buildCore();
  app.get('/styling/public-core.css', (req, res) => {
    res.set('Cache-Control', 'public, max-age=3600').type('css').send(css);
  });
};
