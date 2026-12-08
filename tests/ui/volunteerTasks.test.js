import { readFileSync } from 'node:fs';
import { fireEvent, within } from '@testing-library/dom';
import { JSDOM } from 'jsdom';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import app from '../../src/app.js';

let page;
const openUrl = '/api/notifications?status=open&view=volunteer-tasks';
const handledUrl = '/api/notifications?status=handled&view=volunteer-tasks';
const findBook = {
  id: 'task-1',
  type: 'not_on_shelf',
  referenceType: 'book',
  referenceId: 'book-1',
  book: {
    title: 'Atlas over små ting',
    author: 'Milo Berg',
    coverUrl: 'https://covers.example.test/atlas.jpg',
    shelf: { code: 'D01', genre: 'Børnebøger' },
  },
  createdAt: '2026-12-01T10:00:00.000Z',
  handledAt: null,
};
const reshelve = {
  ...findBook,
  id: 'task-2',
  type: 'needs_reshelving',
  referenceId: 'book-2',
  book: { title: 'En sommer med citrus', author: 'Iben Vester', coverUrl: null, shelf: null },
};
const finished = {
  ...findBook,
  id: 'task-3',
  book: { ...findBook.book, title: 'Den afsluttede bog' },
  handledAt: '2026-12-05T10:00:00.000Z',
};

function api({
  open = () => Response.json([findBook, reshelve]),
  handled = () => Response.json([finished]),
} = {}) {
  return vi.fn(async (url) => {
    if (url === openUrl) return open();
    if (url === handledUrl) return handled();
    throw new Error(`Unexpected request to ${url}`);
  });
}

async function openPage(fetchApi = api()) {
  const html = readFileSync(
    new URL('../../src/views/volunteerTasks.html', import.meta.url),
    'utf8',
  );
  page = new JSDOM(html, { url: 'http://localhost/frivillig', runScripts: 'outside-only' });
  expect(page.window.document.querySelector('script[src="/volunteer-tasks.js"]')?.defer).toBe(true);
  const { text } = await request(app).get('/volunteer-tasks.js').expect(200);
  page.window.fetch = fetchApi;
  page.window.eval(text);
  return within(page.window.document.body);
}

function visiblePanel(screen) {
  return within(screen.getByRole('tabpanel'));
}

async function loadedPage(fetchApi = api()) {
  const screen = await openPage(fetchApi);
  await screen.findByRole('tab', { name: 'Åbne (2)' });
  return screen;
}

afterEach(() => page?.window.close());

describe('volunteer task page', () => {
  it('uses the shared navigation and requests only volunteer task views', async () => {
    const fetchApi = api();
    const screen = await loadedPage(fetchApi);

    expect(screen.getByRole('heading', { level: 2, name: 'Frivilligopgaver' })).toBeTruthy();
    expect(
      page.window.document
        .querySelector('[data-role-link="volunteer"]')
        .getAttribute('aria-current'),
    ).toBe('page');
    expect(fetchApi.mock.calls.map(([url]) => url)).toEqual([openUrl, handledUrl]);
    expect(screen.getByRole('tab', { selected: true }).textContent).toBe('Åbne (2)');
  });

  it('shows book titles, authors and task types and selects the first task', async () => {
    const panel = visiblePanel(await loadedPage());
    const table = within(panel.getByRole('table'));
    expect(table.getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual([
      'Bog',
      'Opgave',
    ]);
    expect(
      table.getByRole('button', { name: 'Vis opgave for Atlas over små ting', pressed: true }),
    ).toBeTruthy();
    expect(table.getByText('Milo Berg')).toBeTruthy();
    expect(table.getByText('Find bogen')).toBeTruthy();
    expect(table.getByText('Sæt på plads')).toBeTruthy();
    const detail = within(panel.getByRole('region', { name: 'Opgavedetaljer' }));
    expect(detail.getByRole('heading', { name: 'Atlas over små ting' })).toBeTruthy();
    expect(detail.getByText('Et medlem kunne ikke finde bogen på dens hylde.')).toBeTruthy();
    expect(detail.getByText('Hylde D01 – Børnebøger')).toBeTruthy();
    expect(detail.getByRole('img', { hidden: true }).getAttribute('src')).toBe(
      findBook.book.coverUrl,
    );
  });

  it('opens the selected reshelving task and offers only Sat på plads', async () => {
    const panel = visiblePanel(await loadedPage());
    panel.getByRole('button', { name: 'Vis opgave for En sommer med citrus' }).click();
    const detail = within(panel.getByRole('region', { name: 'Opgavedetaljer' }));

    expect(detail.getByRole('heading', { name: 'En sommer med citrus' })).toBeTruthy();
    expect(
      detail.getByText('Bogen er afleveret og skal sættes på sin faste hyldeplads.'),
    ).toBeTruthy();
    expect(detail.getByText('Ingen hyldeplads registreret')).toBeTruthy();
    expect(detail.getAllByRole('button').map((button) => button.textContent)).toEqual([
      'Sat på plads',
    ]);
    expect(
      panel.getByRole('button', { name: 'Vis opgave for En sommer med citrus', pressed: true }),
    ).toBeTruthy();
  });

  it('switches to handled tasks and preserves the open count', async () => {
    const screen = await loadedPage();
    screen.getByRole('tab', { name: 'Afsluttede' }).click();
    const panel = visiblePanel(screen);

    expect(await panel.findByRole('heading', { name: 'Den afsluttede bog' })).toBeTruthy();
    expect(panel.queryByRole('button', { name: 'Vis opgave for Atlas over små ting' })).toBeNull();
    expect(screen.getByRole('tab', { name: 'Åbne (2)' }).getAttribute('aria-selected')).toBe(
      'false',
    );
    expect(panel.getByText(/Afsluttet den/)).toBeTruthy();
  });

  it('supports arrow, Home and End keys on the tabs', async () => {
    const screen = await loadedPage();
    const openTab = screen.getByRole('tab', { name: 'Åbne (2)' });
    const handledTab = screen.getByRole('tab', { name: 'Afsluttede' });
    openTab.focus();

    fireEvent.keyDown(openTab, { key: 'ArrowRight' });
    expect(handledTab.getAttribute('aria-selected')).toBe('true');
    expect(page.window.document.activeElement).toBe(handledTab);
    fireEvent.keyDown(handledTab, { key: 'Home' });
    expect(openTab.getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(openTab, { key: 'End' });
    expect(handledTab.getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(handledTab, { key: 'ArrowRight' });
    expect(openTab.getAttribute('aria-selected')).toBe('true');
  });

  it('shows text safely and ignores identity fields and unsafe cover URLs', async () => {
    const title = '<img src=x onerror="window.hacked=true">';
    const malicious = {
      ...findBook,
      borrower: 'Private borrower',
      note: 'Private note',
      book: {
        title,
        author: '<b>Forfatter</b>',
        coverUrl: 'javascript:alert(1)',
        shelf: { code: '<i>D01</i>', genre: 'Børn' },
      },
    };
    const screen = await openPage(api({ open: () => Response.json([malicious]) }));
    const panel = visiblePanel(screen);
    await panel.findByRole('heading', { name: title });

    expect(panel.getAllByText('<b>Forfatter</b>')).toHaveLength(2);
    expect(panel.getByText('Hylde <i>D01</i> – Børn')).toBeTruthy();
    expect(screen.getByRole('tabpanel').querySelector('img, b, i')).toBeNull();
    expect(screen.queryByText('Private borrower')).toBeNull();
    expect(screen.queryByText('Private note')).toBeNull();
    expect(page.window.hacked).toBeUndefined();
  });

  it('supports missing optional author, cover and shelf metadata', async () => {
    const screen = await openPage(
      api({
        open: () =>
          Response.json([
            {
              ...findBook,
              book: { title: 'Kun titel', author: null, coverUrl: null, shelf: null },
            },
          ]),
      }),
    );
    const panel = visiblePanel(screen);

    expect(await panel.findByRole('heading', { name: 'Kun titel' })).toBeTruthy();
    expect(panel.getByText('Ingen hyldeplads registreret')).toBeTruthy();
    expect(panel.queryByText(/null|undefined/)).toBeNull();
    expect(screen.getByRole('tabpanel').querySelector('.task-detail img')).toBeNull();
  });

  it('uses a generic Danish task for an unknown notification type', async () => {
    const screen = await openPage(
      api({ open: () => Response.json([{ ...findBook, type: 'future_internal_type' }]) }),
    );
    const panel = visiblePanel(screen);

    expect(await panel.findByRole('heading', { name: findBook.book.title })).toBeTruthy();
    expect(within(panel.getByRole('table')).getByText('Frivilligopgave')).toBeTruthy();
    expect(panel.getByText('Der er en opgave vedrørende denne bog.')).toBeTruthy();
    expect(panel.queryByText('future_internal_type')).toBeNull();
  });

  it('shows separate empty states for open and handled tasks', async () => {
    const screen = await openPage(
      api({ open: () => Response.json([]), handled: () => Response.json([]) }),
    );
    const panel = visiblePanel(screen);
    expect(await panel.findByText('Ingen åbne opgaver.')).toBeTruthy();
    expect(panel.queryByRole('table')).toBeNull();
    expect(panel.queryByRole('region', { name: 'Opgavedetaljer' })).toBeNull();
    screen.getByRole('tab', { name: 'Afsluttede' }).click();
    expect(await visiblePanel(screen).findByText('Ingen afsluttede opgaver.')).toBeTruthy();
  });

  it.each([
    ['401', () => Response.json({ error: 'Private details' }, { status: 401 })],
    ['403', () => Response.json({ error: 'Private details' }, { status: 403 })],
    ['500', () => Response.json({ error: 'Private details' }, { status: 500 })],
    ['invalid data', () => Response.json({ notifications: [] })],
    ['network failure', () => Promise.reject(new Error('Private details'))],
  ])('shows a safe retryable error after %s', async (_case, answer) => {
    const open = vi
      .fn()
      .mockImplementationOnce(answer)
      .mockImplementationOnce(() => Response.json([findBook]));
    const screen = await openPage(api({ open }));
    const panel = visiblePanel(screen);
    expect((await panel.findByRole('alert')).textContent).toMatch(/kunne ikke hente opgaverne/i);
    expect(panel.queryByRole('table')).toBeNull();
    expect(screen.queryByText('Private details')).toBeNull();

    panel.getByRole('button', { name: 'Prøv igen' }).click();

    expect(await panel.findByRole('heading', { name: findBook.book.title })).toBeTruthy();
    expect(panel.queryByRole('alert')).toBeNull();
  });

  it('keeps handled tasks visible when a slower open-task response arrives', async () => {
    let finishOpen;
    const fetchApi = api({
      open: () =>
        new Promise((resolve) => {
          finishOpen = resolve;
        }),
    });
    const screen = await openPage(fetchApi);
    expect(visiblePanel(screen).getByRole('status').textContent).toMatch(/henter opgaver/i);
    screen.getByRole('tab', { name: 'Afsluttede' }).click();
    await visiblePanel(screen).findByRole('heading', { name: finished.book.title });

    finishOpen(Response.json([findBook, reshelve]));

    await screen.findByRole('tab', { name: 'Åbne (2)' });
    expect(screen.getByRole('tab', { selected: true }).textContent.trim()).toBe('Afsluttede');
    expect(visiblePanel(screen).getByRole('heading', { name: finished.book.title })).toBeTruthy();
  });
});
