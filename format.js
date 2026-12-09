import { marked } from 'marked';
import DOMPurify from 'dompurify';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import '@highlightjs/cdn-assets/styles/github-dark.min.css';

marked.setOptions({ gfm: true, breaks: true });
const math = [];
function protectMath(source) {
  return source.replace(/```[\s\S]*?```|`[^`\n]+`|\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|\$([^$\n]+?)\$/g, (match, display, bracket, inline, dollar) => {
    if (match.startsWith('`')) return match;
    const id = math.length;
    math.push({ tex: display || bracket || inline || dollar, display: !!(display || bracket) });
    return `GPTMATHTOKEN${id}END`;
  });
}
let mermaidModule, highlightModule, diagramID = 0;
async function mermaid() {
  if (!mermaidModule) mermaidModule = import('mermaid').then(({ default: m }) => { m.initialize({ startOnLoad: false, securityLevel: 'strict', theme: 'dark', htmlLabels: false, suppressErrorRendering: true, maxTextSize: 50000, maxEdges: 500, secure: ['securityLevel', 'startOnLoad', 'maxTextSize', 'maxEdges', 'htmlLabels'], flowchart: { htmlLabels: false } }); return m; });
  return mermaidModule;
}
async function highlight() {
  if (!highlightModule) highlightModule = import('@highlightjs/cdn-assets/es/highlight.min.js').then(m => m.default).catch(() => null);
  return highlightModule;
}
function safeFragment(html, svg = false) {
  return DOMPurify.sanitize(html, { USE_PROFILES: svg ? { svg: true, svgFilters: true } : { html: true }, FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'img', 'style'], FORBID_ATTR: ['style', 'srcdoc'], ALLOW_DATA_ATTR: false, RETURN_DOM_FRAGMENT: true });
}
export function renderMarkdown(container, source, { final = false, external = () => {} } = {}) {
  math.length = 0;
  const html = marked.parse(protectMath(source));
  container.replaceChildren(safeFragment(html));
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  const nodes = []; while (walker.nextNode()) if (walker.currentNode.textContent.includes('GPTMATHTOKEN')) nodes.push(walker.currentNode);
  for (const node of nodes) {
    const fragment = document.createDocumentFragment(); let cursor = 0;
    for (const match of node.textContent.matchAll(/GPTMATHTOKEN(\d+)END/g)) {
      fragment.append(node.textContent.slice(cursor, match.index));
      const expression = math[Number(match[1])];
      if (expression) {
        const span = document.createElement('span'); span.className = expression.display ? 'math-display' : 'math-inline';
        try { katex.render(expression.tex, span, { displayMode: expression.display, throwOnError: false, trust: false, strict: 'ignore', maxExpand: 500, maxSize: 10 }); } catch { span.textContent = expression.tex; }
        fragment.append(span);
      }
      cursor = match.index + match[0].length;
    }
    fragment.append(node.textContent.slice(cursor)); node.replaceWith(fragment);
  }
  container.querySelectorAll('a').forEach(link => { const href = link.getAttribute('href'); link.removeAttribute('target'); link.onclick = event => { event.preventDefault(); if (/^https?:\/\//i.test(href)) external(href); }; });
  for (const table of container.querySelectorAll('table')) { const wrapper = document.createElement('div'); wrapper.className = 'table-scroll'; table.replaceWith(wrapper); wrapper.append(table); }
  for (const code of container.querySelectorAll('pre > code')) {
    const pre = code.parentElement;
    const language = [...code.classList].find(c => c.startsWith('language-'))?.slice(9) || '';
    const raw = code.textContent;
    const tools = document.createElement('div'); tools.className = 'code-tools';
    const label = document.createElement('span'); label.textContent = language || 'code';
    const copy = document.createElement('button'); copy.textContent = 'Копировать'; copy.onclick = () => navigator.clipboard.writeText(raw); tools.append(label, copy); pre.before(tools);
    if (final && language === 'mermaid') {
      const diagram = document.createElement('div'); diagram.className = 'diagram'; pre.after(diagram);
      mermaid().then(async m => {
        if (!diagram.isConnected) return;
        try {
          const { svg } = await m.render('gptdiagram' + ++diagramID, raw);
          if (diagram.isConnected) {
            const sanitized = DOMPurify.sanitize(svg, { USE_PROFILES: { svg: true, svgFilters: true }, FORBID_TAGS: ['script', 'foreignObject', 'iframe', 'object', 'embed'] });
            const image = document.createElement('img'); image.alt = 'Диаграмма Mermaid'; image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(sanitized);
            diagram.replaceChildren(image); pre.hidden = true;
          }
        }
        catch { diagram.textContent = 'Не удалось построить диаграмму; исходный код показан выше.'; }
      }).catch(() => { diagram.textContent = 'Mermaid недоступен; исходный код показан выше.'; });
    } else if (final && ['html', 'htm'].includes(language)) {
      const details = document.createElement('details'); const summary = document.createElement('summary'); summary.textContent = 'Предпросмотр HTML';
      const frame = document.createElement('iframe'); frame.sandbox = ''; frame.referrerPolicy = 'no-referrer'; frame.title = 'Изолированный HTML';
      frame.srcdoc = '<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:; font-src \'none\'; form-action \'none\'; base-uri \'none\'"><style>body{font:15px system-ui;padding:12px;color:#ddd;background:#181b20}table{border-collapse:collapse}td,th{border:1px solid #666;padding:6px}</style>' + DOMPurify.sanitize(raw, { USE_PROFILES: { html: true }, FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form', 'base', 'link', 'meta'], FORBID_ATTR: ['srcdoc'] });
      details.append(summary, frame); pre.after(details);
    } else if (final) {
      highlight().then(hl => { if (hl && code.isConnected) { try { if (language && hl.getLanguage(language)) { code.innerHTML = hl.highlight(raw, { language, ignoreIllegals: true }).value; code.classList.add('hljs'); } } catch {} } });
    }
  }
}
