import { getMosfetModel, mosfetBaseType, mosfetModels, mosfetRatings } from './mosfetCatalog.js';
import { partReferencePhoto } from './partReferencePhotos.js';

function resultButton(part, ratingsFor, badgeFor, keyFor) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'mosfet-option';
  button.dataset.model = part.model;
  button.dataset.key = keyFor(part);

  const heading = document.createElement('strong');
  heading.textContent = part.model;
  const badge = badgeFor(part);
  if (badge) {
    const partial = document.createElement('small');
    partial.textContent = badge;
    heading.append(partial);
  }
  const sub = document.createElement('span');
  sub.className = 'mosfet-option-meta';
  sub.textContent = `${part.manufacturer} · ${part.package}`;

  const ratings = document.createElement('dl');
  for (const [label, value] of ratingsFor(part).slice(0, 4)) {
    const term = document.createElement('dt');
    term.textContent = label;
    const valueElement = document.createElement('dd');
    valueElement.textContent = value;
    const cell = document.createElement('div');
    cell.append(term, valueElement);
    ratings.append(cell);
  }
  const details = document.createElement('span');
  details.className = 'catalog-option-details';
  details.append(heading, sub, ratings);
  const reference = partReferencePhoto(part);
  if (reference) {
    const figure = document.createElement('span');
    figure.className = 'catalog-reference-photo';
    const photo = document.createElement('img');
    photo.src = reference.src;
    photo.loading = 'lazy';
    photo.alt = reference.label;
    const caption = document.createElement('small');
    caption.textContent = 'Photo reference';
    caption.title = `${reference.label} · ${reference.credit} · Wikimedia Commons`;
    photo.title = caption.title;
    figure.append(photo, caption);
    button.append(figure);
  }
  button.append(details);
  return button;
}

export function createCatalogPicker(dialog, { models, getModel, baseType, ratings, titleFor, badgeFor,
  searchExtra, keyFor = (part) => part.model }) {
  const title = dialog.querySelector('h2');
  const search = dialog.querySelector('input[type="search"]');
  const count = dialog.querySelector('[role="status"]');
  const results = dialog.querySelector('.mosfet-results');
  let matchesForChannel = [];
  let onPick = null;

  function render() {
    const query = search.value.trim().toLowerCase();
    const matches = matchesForChannel.filter((part) =>
      `${part.model} ${part.manufacturer} ${part.package} ${searchExtra(part)}`
        .toLowerCase().includes(query));
    results.replaceChildren(...matches.map((part) => resultButton(part, ratings, badgeFor, keyFor)));
    results.scrollTop = 0;
    count.textContent = matches.length ? `${matches.length} parts` : 'No matching parts';
  }

  function select(part) {
    const callback = onPick;
    onPick = null;
    dialog.close();
    callback?.(part);
  }

  search.addEventListener('input', render);
  dialog.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    dialog.close();
  });
  dialog.addEventListener('close', () => { if (!dialog.open) onPick = null; });
  results.addEventListener('click', (event) => {
    const model = getModel(event.target.closest('button[data-key]')?.dataset.key);
    if (model) select(model);
  });
  dialog.querySelector('.mosfet-generic').addEventListener('click', () => select(null));
  dialog.querySelector('.scheme-assistant-close').addEventListener('click', () => dialog.close());

  return (type, callback) => {
    onPick = callback;
    title.textContent = titleFor(type);
    matchesForChannel = models.filter((part) => baseType(part) === type);
    search.value = '';
    render();
    dialog.showModal();
    search.focus();
  };
}

export function createMosfetPicker(dialog) {
  return createCatalogPicker(dialog, { models: mosfetModels, getModel: getMosfetModel,
    baseType: mosfetBaseType, ratings: mosfetRatings,
    titleFor: (type) => `Choose a ${type === 'nmos' ? 'N' : 'P'}-channel MOSFET`,
    badgeFor: (part) => part.status === 'Parcial' ? 'Partial specs' : '',
    searchExtra: (part) => part.catalogIds || '',
  });
}
