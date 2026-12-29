import { documentationMedia, escapeMarkup as e, highlightDocumentCode, projectFileGroup } from './documentationModel.js';
import { fileText, projectPreviews } from './documentationSources.js';

const codeType = /\.(?:ino|pde|py|c|h|cpp|hpp|js|ts|json|xml|ya?ml|css|html|nc|gcode|txt|md|log|csv|rtf|step|stp|cieng)$/i;
const extensions = { jpg: 'jpeg', jpeg: 'jpeg', png: 'png', webp: 'webp', gif: 'gif', svg: 'svg+xml' };
export function createProjectPreviews(host, collect, openWorkspace, sendToDocument) {
  const cards = new Map(), pending = new Map(), urls = new Set();
  let version = 0, files = {};
  function showBlocks(card, items) {
    const body = card.querySelector('.project-preview-content');
    body.innerHTML = items.length ? items.map((item) => {
      if (item.kind === 'image' && documentationMedia(item.data)) return `<img src="${item.data}" alt="${e(item.title)}">`;
      if (item.kind === 'code' || item.kind === 'tree') return `<section class="project-code-preview" data-file="${e(item.source)}">
        <h4>${e(item.title)}</h4><pre tabindex="0">${highlightDocumentCode(item.text)}</pre></section>`;
      if (item.kind === 'link') return `<p><b>${e(item.title)}</b><br><span>${e(item.url)}</span></p>`;
      return `<section><h4>${e(item.title)}</h4><p>${e(item.text)}</p></section>`;
    }).join('') : '<p class="project-preview-empty">Nothing to preview yet.</p>';
  }
  function populate(card) {
    if (pending.has(card)) return pending.get(card);
    observer.unobserve(card);
    const work = version, key = card.dataset.preview;
    const result = Promise.resolve().then(() => collect(key, { preview: true, files })).then((items) => {
      if (work === version) showBlocks(card, items);
    }).catch((error) => {
      if (work === version) card.querySelector('.project-preview-content').textContent = error.message;
    });
    pending.set(card, result);
    return result;
  }
  const observer = new IntersectionObserver((items) => {
    for (const { target, isIntersecting } of items) if (isIntersecting) void populate(target);
  }, { root: host, rootMargin: '90px' });

  function show(next) {
    const scrollTop = host.scrollTop;
    ++version; files = next;
    observer.disconnect(); cards.clear(); pending.clear();
    for (const url of urls) URL.revokeObjectURL(url);
    urls.clear(); host.replaceChildren();
    for (const [id, label] of projectPreviews) {
      const card = document.createElement('section');
      card.className = 'project-preview-card';
      card.dataset.preview = id;
      card.innerHTML = `<header><h3>${e(label)}</h3><div>
        ${id === 'files' || id === 'browser' ? '' : '<button type="button" class="pcb-tool" data-preview-action="open">Open</button>'}
        ${id === 'documentation' ? '' : '<button type="button" class="pcb-tool" data-preview-action="document">Add to doc</button>'}
        </div></header><div class="project-preview-content"><p>Loading preview…</p></div>`;
      host.append(card); cards.set(id, card); observer.observe(card);
    }
    host.scrollTop = scrollTop;
  }
  host.addEventListener('click', (event) => {
    const action = event.target.closest('[data-preview-action]')?.dataset.previewAction;
    const id = event.target.closest('[data-preview]')?.dataset.preview;
    if (action === 'open') openWorkspace(id);
    if (action === 'document') void sendToDocument(id);
  });
  function scrollTo(node) {
    const box = node.getBoundingClientRect(), scroll = host.getBoundingClientRect();
    host.scrollTo({ top: host.scrollTop + box.top - scroll.top - 8, behavior: 'smooth' });
    node.classList.remove('project-preview-emphasis');
    void node.offsetWidth;
    node.classList.add('project-preview-emphasis');
  }
  async function jump(path) {
    const group = projectFileGroup(path), card = cards.get(group);
    if (!card) return;
    await populate(card);
    if (!card.isConnected) return;
    if (group === 'files') {
      card.querySelector('[data-attachment-preview]')?.remove();
      const attachment = document.createElement('section'), title = document.createElement('h4');
      attachment.dataset.attachmentPreview = '';
      attachment.className = 'project-code-preview';
      title.textContent = path; attachment.append(title);
      card.querySelector('.project-preview-content').prepend(attachment);
      const value = files[path], ext = path.split('.').at(-1).toLowerCase();
      if (value && Object.hasOwn(extensions, ext)) {
        const url = URL.createObjectURL(new Blob([value], { type: 'image/' + extensions[ext] })), image = new Image();
        urls.add(url); image.src = url; image.alt = path.split('/').at(-1); attachment.append(image);
      } else {
        const code = document.createElement('pre');
        code.tabIndex = 0;
        if (value && codeType.test(path)) code.innerHTML = highlightDocumentCode(typeof value === 'string'
          ? value.slice(0, 40_000) : fileText(value.subarray(0, 40_000)));
        else code.textContent = `${value?.length?.toLocaleString() || 0} bytes · open the file from the tree.`;
        attachment.append(code);
      }
      scrollTo(attachment); return;
    }
    scrollTo([...card.querySelectorAll('[data-file]')].find((item) => item.dataset.file === path) ?? card);
  }
  return { show, jump };
}
