const { parseDocument } = require('htmlparser2');
const { findAll, textContent } = require('domutils');

function htmlElements(html, predicate) {
  return findAll(predicate, parseDocument(html).children);
}

function feedItems(xml) {
  const doc = parseDocument(xml, { xmlMode: true });
  return findAll(node => node.name === 'item', doc.children).map(item => {
    const field = name => {
      const node = item.children.find(child => child.name === name);
      return node ? textContent(node) : '';
    };
    return {
      title: field('title'), link: field('link'), pubDate: field('pubDate'),
      desc: field('description') || field('content:encoded')
    };
  });
}

module.exports = { htmlElements, textContent, feedItems };
