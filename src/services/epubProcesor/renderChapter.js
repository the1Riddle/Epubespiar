const svg = 'http://www.w3.org/2000/svg';
const blocked = ['form', 'input', 'button', 'textarea', 'select', 'option', 'meta',
  'base', 'link', 'frame', 'frameset', 'iframe', 'object', 'embed', 'script'];
const svgTags = ['svg', 'g', 'path', 'rect', 'circle', 'ellipse', 'line',
  'polygon', 'polyline', 'text', 'tspan', 'defs', 'title', 'desc', 'image'];
const svgAttributes = ['viewBox', 'preserveAspectRatio', 'width', 'height', 'x', 'y',
  'x1', 'x2', 'y1', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'd', 'points', 'fill',
  'stroke', 'stroke-width', 'transform'];
let chapterSanitizer;

function nativeSanitizer() {
  if (chapterSanitizer) return chapterSanitizer;
  const sanitizer = new Sanitizer('default');
  sanitizer.removeAttribute('srcset');
  for (const name of blocked) sanitizer.removeElement(name);
  // IDs and classes support fragment navigation, author CSS and highlighted code.
  for (const name of ['id', 'class', 'style', 'name']) sanitizer.allowAttribute(name);
  sanitizer.allowElement({ name: 'img', attributes: ['src', 'alt', 'width', 'height', 'title'] });
  for (const name of svgTags) {
    const attributes = name === 'image' ? [...svgAttributes, 'href'] : svgAttributes;
    sanitizer.allowElement({ name, namespace: svg, attributes });
  }
  chapterSanitizer = sanitizer;
  return sanitizer;
}

function imageSource(node, attr) {
  return (node.localName === 'img' && attr === 'src') ||
    (node.localName === 'image' && (attr === 'href' || attr === 'xlink:href'));
}

const htmlTags = new Set((
  'article section header footer main aside nav div span p br hr h1 h2 h3 h4 h5 h6 ' +
  'a img figure figcaption blockquote q cite pre code samp kbd var em strong b i u ' +
  's sub sup small mark abbr time ruby rt rp bdi bdo wbr ol ul li dl dt dd ' +
  'table caption thead tbody tfoot tr th td colgroup col'
).split(' '));
const attributes = new Set(['id', 'class', 'title', 'lang', 'dir', 'alt', 'width',
  'height', 'colspan', 'rowspan', 'start']);

// Some browsers expose only part of the Sanitizer API. Copy known reading
// elements from an inert document, never inserting the parsed nodes themselves.
function copyReadingContent(content, html) {
  const { body } = new DOMParser().parseFromString(html, 'text/html');
  const doc = content.ownerDocument;
  const parents = new WeakMap([[body, content]]);
  const walker = doc.createTreeWalker(body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = parents.get(node.parentNode);
    if (!parent) continue;
    if (node.nodeType === Node.TEXT_NODE) {
      parent.append(node.data);
      continue;
    }
    const tag = node.localName;
    const isSvg = node.namespaceURI === svg;
    if (blocked.includes(tag) || tag === 'style' || tag === 'foreignObject') continue;
    if (isSvg ? !svgTags.includes(tag) : node.namespaceURI !== content.namespaceURI || !htmlTags.has(tag)) {
      parents.set(node, parent);
      continue;
    }
    const copy = doc.createElementNS(node.namespaceURI, tag);
    for (const { name, value } of node.attributes) {
      const link = tag === 'a' && name === 'href' &&
        (!value.split(/[/?#]/, 1)[0].includes(':') || /^(https?:\/\/|mailto:)/i.test(value));
      if (attributes.has(name) || (isSvg && svgAttributes.includes(name)) ||
          imageSource(node, name) || link) {
        copy.setAttribute(name, value);
      }
    }
    parent.append(copy);
    parents.set(node, copy);
  }
}

function populate(content, html) {
  if (typeof Sanitizer === 'function' && typeof content.setHTML === 'function') {
    try {
      content.setHTML(html, { sanitizer: nativeSanitizer() });
      return;
    } catch (error) {
      console.warn('Native chapter rendering failed, using basic formatting', error);
      content.replaceChildren();
    }
  }
  copyReadingContent(content, html);
}

export function renderChapter(html, isTrustedObjectUrl) {
  // An inert document keeps image requests dormant until URL checks finish.
  const content = document.createElement('template').content.ownerDocument.createElement('div');
  populate(content, html);
  // Both paths accept only embedded images and URLs issued for the open book.
  for (const node of content.querySelectorAll('img, image')) {
    if (node.localName === 'img') {
      node.loading = 'lazy';
      node.decoding = 'async';
    }
    for (const attr of Array.from(node.attributes)) {
      if (imageSource(node, attr.name) && !isTrustedObjectUrl(attr.value) &&
          !/^data:image\//i.test(attr.value)) node.removeAttributeNode(attr);
    }
  }
  content.className = 'chapter-content';
  return content;
}
