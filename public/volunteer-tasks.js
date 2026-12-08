/* global document, window */

const taskTypes = {
  not_on_shelf: {
    label: 'Find bogen',
    description: 'Et medlem kunne ikke finde bogen på dens hylde.',
  },
  needs_reshelving: {
    label: 'Sæt på plads',
    description: 'Bogen er afleveret og skal sættes på sin faste hyldeplads.',
  },
};
const genericTask = {
  label: 'Frivilligopgave',
  description: 'Der er en opgave vedrørende denne bog.',
};
const taskDateFormat = new Intl.DateTimeFormat('da-DK', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'Europe/Copenhagen',
});

const taskViews = ['open', 'handled'].map((status) => ({
  status,
  tab: document.querySelector(`#${status}-tasks-tab`),
  panel: document.querySelector(`#${status}-tasks-panel`),
  items: null,
  selectedId: null,
  loading: false,
  failed: false,
  requestId: 0,
}));

function textElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.textContent = text;
  return element;
}

function taskType(type) {
  return Object.hasOwn(taskTypes, type) ? taskTypes[type] : genericTask;
}

function shelfText(shelf) {
  return shelf && typeof shelf.code === 'string' && typeof shelf.genre === 'string'
    ? `Hylde ${shelf.code} – ${shelf.genre}`
    : 'Ingen hyldeplads registreret';
}

function coverImage(book) {
  if (typeof book.coverUrl !== 'string' || !URL.canParse(book.coverUrl)) return null;
  const url = new URL(book.coverUrl);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return null;
  const image = document.createElement('img');
  image.className = 'task-cover';
  image.src = url.href;
  image.alt = `Forsiden af ${book.title}`;
  image.loading = 'lazy';
  image.referrerPolicy = 'no-referrer';
  return image;
}

const lostConfirmation =
  'Er du sikker på, at bogen er væk? Den bliver skjult for medlemmer, og det kan ikke fortrydes.';
let resolving = false;

// An open task can be closed from its details. The buttons depend on the type of the task:
// a "Find bogen" task points at its report (FRI-03), a "Sæt på plads" task at the book (FRI-05).
function taskButtons(task) {
  if (task.type === 'not_on_shelf' && task.referenceType === 'report') {
    const url = `/api/reports/${encodeURIComponent(task.referenceId)}/resolve`;
    return [
      { label: 'Markér som fundet', primary: true, url, body: { resolution: 'found' } },
      {
        label: 'Markér som væk',
        url,
        body: { resolution: 'lost' },
        confirmation: lostConfirmation,
      },
    ];
  }
  if (task.type === 'needs_reshelving' && task.referenceType === 'book') {
    const url = `/api/books/${encodeURIComponent(task.referenceId)}/reshelve`;
    return [{ label: 'Sat på plads', primary: true, url }];
  }
  return [];
}

async function closeTask({ url, body, confirmation }, actions) {
  if (resolving) return;
  if (confirmation && !window.confirm(confirmation)) return;
  resolving = true;
  const buttons = actions.querySelectorAll('button');
  for (const button of buttons) button.disabled = true;
  actions.querySelector('[role="alert"]').hidden = true;
  try {
    const options = { method: 'PATCH' };
    if (body) {
      options.headers = { 'Content-Type': 'application/json' };
      options.body = JSON.stringify(body);
    }
    const response = await fetch(url, options);
    if (!response.ok) throw new Error('Task was not closed');
    await Promise.all(taskViews.map(loadTasks));
  } catch {
    actions.querySelector('[role="alert"]').hidden = false;
  } finally {
    resolving = false;
    for (const button of buttons) button.disabled = false;
  }
}

function taskActions(task) {
  const actions = document.createElement('div');
  actions.className = 'task-actions';
  for (const action of taskButtons(task)) {
    const button = textElement(
      'button',
      action.primary ? 'primary-button' : 'secondary-button',
      action.label,
    );
    button.type = 'button';
    button.addEventListener('click', () => closeTask(action, actions));
    actions.append(button);
  }
  const error = textElement(
    'p',
    'task-error',
    'Kunne ikke afslutte opgaven. Opdater siden og prøv igen.',
  );
  error.setAttribute('role', 'alert');
  error.hidden = true;
  actions.append(error);
  return actions;
}

// Only known book fields are displayed. Reports, account details and notes are never rendered.
function showTaskDetails(view) {
  const task = view.items.find(({ id }) => id === view.selectedId);
  if (!task) return;
  const detail = view.panel.querySelector('.task-detail');
  const heading = document.createElement('div');
  heading.className = 'task-detail-heading';
  const cover = coverImage(task.book);
  if (cover) heading.append(cover);
  const identity = document.createElement('div');
  identity.append(textElement('h3', '', task.book.title));
  if (typeof task.book.author === 'string' && task.book.author.trim()) {
    identity.append(textElement('p', 'task-author', task.book.author));
  }
  heading.append(identity);
  const shelf = document.createElement('dl');
  shelf.className = 'task-shelf';
  shelf.append(
    textElement('dt', '', 'Fast hyldeplads'),
    textElement('dd', '', shelfText(task.book.shelf)),
  );
  detail.replaceChildren(
    heading,
    textElement('p', 'task-description', taskType(task.type).description),
    shelf,
  );
  if (view.status === 'open' && taskButtons(task).length > 0) detail.append(taskActions(task));
  const handledDate = Date.parse(task.handledAt);
  if (view.status === 'handled' && Number.isFinite(handledDate)) {
    detail.append(
      textElement('p', 'task-handled-date', `Afsluttet den ${taskDateFormat.format(handledDate)}`),
    );
  }
}

function selectTask(view, id) {
  view.selectedId = id;
  for (const button of view.panel.querySelectorAll('.task-select')) {
    const selected = button.dataset.taskId === id;
    button.setAttribute('aria-pressed', String(selected));
    button.closest('tr').classList.toggle('is-selected', selected);
  }
  showTaskDetails(view);
}

function taskRow(task, view) {
  const row = document.createElement('tr');
  const selected = task.id === view.selectedId;
  row.classList.toggle('is-selected', selected);
  const bookCell = document.createElement('td');
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'task-select';
  button.dataset.taskId = task.id;
  button.setAttribute('aria-label', `Vis opgave for ${task.book.title}`);
  button.setAttribute('aria-pressed', String(selected));
  button.append(textElement('span', 'task-book-title', task.book.title));
  if (typeof task.book.author === 'string' && task.book.author.trim()) {
    button.append(textElement('span', 'task-author', task.book.author));
  }
  bookCell.append(button);
  const typeCell = document.createElement('td');
  typeCell.append(textElement('span', '', taskType(task.type).label));
  const chevron = textElement('span', 'task-chevron', '›');
  chevron.setAttribute('aria-hidden', 'true');
  typeCell.append(chevron);
  row.append(bookCell, typeCell);
  row.addEventListener('click', () => selectTask(view, task.id));
  return row;
}

function taskTable(view) {
  const wrapper = document.createElement('div');
  wrapper.className = 'volunteer-task-list';
  const table = document.createElement('table');
  table.setAttribute('aria-label', view.status === 'open' ? 'Åbne opgaver' : 'Afsluttede opgaver');
  const head = document.createElement('thead');
  const headings = document.createElement('tr');
  for (const label of ['Bog', 'Opgave']) {
    const column = textElement('th', '', label);
    column.scope = 'col';
    headings.append(column);
  }
  head.append(headings);
  const body = document.createElement('tbody');
  body.append(...view.items.map((task) => taskRow(task, view)));
  table.append(head, body);
  wrapper.append(table);
  return wrapper;
}

function renderView(view) {
  view.panel.setAttribute('aria-busy', String(view.loading));
  if (view.loading) {
    const message = textElement('p', 'volunteer-task-message', 'Henter opgaver…');
    message.setAttribute('role', 'status');
    view.panel.replaceChildren(message);
    return;
  }
  if (view.failed) {
    const message = textElement(
      'p',
      'volunteer-task-message task-error',
      'Kunne ikke hente opgaverne. Prøv igen.',
    );
    message.setAttribute('role', 'alert');
    const retry = textElement('button', 'secondary-button', 'Prøv igen');
    retry.type = 'button';
    retry.addEventListener('click', () => loadTasks(view));
    view.panel.replaceChildren(message, retry);
    return;
  }
  if (view.items.length === 0) {
    view.panel.replaceChildren(
      textElement(
        'p',
        'volunteer-task-message',
        view.status === 'open' ? 'Ingen åbne opgaver.' : 'Ingen afsluttede opgaver.',
      ),
    );
    return;
  }
  const layout = document.createElement('div');
  layout.className = 'volunteer-task-layout';
  const detail = document.createElement('section');
  detail.className = 'task-detail';
  detail.setAttribute('aria-label', 'Opgavedetaljer');
  layout.append(taskTable(view), detail);
  view.panel.replaceChildren(layout);
  showTaskDetails(view);
}

function validTaskList(items) {
  return (
    Array.isArray(items) &&
    items.every(
      (task) =>
        task &&
        typeof task.id === 'string' &&
        typeof task.type === 'string' &&
        typeof task.book?.title === 'string',
    )
  );
}

async function loadTasks(view) {
  const requestId = ++view.requestId;
  view.loading = true;
  view.failed = false;
  renderView(view);
  try {
    const response = await fetch(`/api/notifications?status=${view.status}&view=volunteer-tasks`);
    if (!response.ok) throw new Error('Task request failed');
    const items = await response.json();
    if (!validTaskList(items)) throw new Error('Invalid task list');
    if (requestId !== view.requestId) return;
    view.items = items;
    if (!items.some(({ id }) => id === view.selectedId)) view.selectedId = items[0]?.id ?? null;
    if (view.status === 'open') view.tab.textContent = `Åbne (${items.length})`;
  } catch {
    if (requestId !== view.requestId) return;
    view.failed = true;
  }
  if (requestId !== view.requestId) return;
  view.loading = false;
  renderView(view);
}

function selectView(selected) {
  for (const view of taskViews) {
    const active = view === selected;
    view.tab.setAttribute('aria-selected', String(active));
    view.tab.tabIndex = active ? 0 : -1;
    view.panel.hidden = !active;
  }
}

for (const [index, view] of taskViews.entries()) {
  view.tab.addEventListener('click', () => selectView(view));
  view.tab.addEventListener('keydown', (event) => {
    let nextIndex;
    if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = taskViews.length - 1;
    else if (event.key === 'ArrowRight') nextIndex = (index + 1) % taskViews.length;
    else if (event.key === 'ArrowLeft')
      nextIndex = (index - 1 + taskViews.length) % taskViews.length;
    else return;
    event.preventDefault();
    selectView(taskViews[nextIndex]);
    taskViews[nextIndex].tab.focus();
  });
  loadTasks(view);
}
