const escapeHtml = (value) => value
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;');

const highlightCode = (codeText) => {
  const placeholders = [];
  const storeToken = (tokenClass) => (match) => {
    const placeholder = `__TOKEN_${placeholders.length}__`;
    placeholders.push(`<span class="syntax-${tokenClass}">${match}</span>`);
    return placeholder;
  };

  const keywordPattern = /\b(?:if|else|for|while|do|switch|case|default|break|continue|return|try|catch|finally|throw|new|class|function|const|let|var|import|export|from|as|public|private|protected|static|async|await|true|false|null|undefined|this|super)\b/g;
  const builtinPattern = /\b(?:print|printf|console|log|warn|error|len|size|map|filter|reduce|push|pop|shift|unshift|join|split|parseInt|parseFloat|Math|Date|String|Number|Boolean|Array|Object|Set|Map|Promise)\b/g;

  let highlighted = escapeHtml(codeText);
  highlighted = highlighted.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|#[^\n]*/g, storeToken('comment'));
  highlighted = highlighted.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`/g, storeToken('string'));
  highlighted = highlighted.replace(/\b(?:0x[a-fA-F0-9]+|\d*\.?\d+(?:[eE][+-]?\d+)?)\b/g, storeToken('number'));
  highlighted = highlighted.replace(keywordPattern, storeToken('keyword'));
  highlighted = highlighted.replace(builtinPattern, storeToken('builtin'));

  placeholders.forEach((token, index) => {
    highlighted = highlighted.replaceAll(`__TOKEN_${index}__`, token);
  });

  return highlighted;
};

const fragmentFromHtml = (html) => {
  const parsed = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html');
  const wrapper = parsed.body.firstElementChild;
  const fragment = document.createDocumentFragment();
  while (wrapper && wrapper.firstChild) fragment.appendChild(wrapper.firstChild);
  return fragment;
};

const highlightCodeBlocks = (html) => {
  if (!html || (!html.includes('<code') && !html.includes('<pre'))) {
    return html || '';
  }

  const doc = new DOMParser().parseFromString(html, 'text/html');

  doc.body.querySelectorAll('pre code, code').forEach((node) => {
    const content = node.textContent || '';
    if (!content.trim()) return;
    node.replaceChildren(fragmentFromHtml(highlightCode(content)));
    node.classList.add('syntax-highlighted');
  });

  return doc.body.innerHTML;
};

const highlighted = new WeakMap();
export const getHighlightedChapterContent = chapter => {
  if (!highlighted.has(chapter)) highlighted.set(chapter, highlightCodeBlocks(chapter.body));
  return highlighted.get(chapter);
};
