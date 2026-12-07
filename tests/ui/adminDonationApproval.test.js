import { readFileSync } from 'node:fs';
import { fireEvent, within } from '@testing-library/dom';
import { JSDOM } from 'jsdom';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import app from '../../src/app.js';

const view = readFileSync(new URL('../../src/views/administration.html', import.meta.url), 'utf8');
const path = '/api/admin/donations';
const first = {
  id: 'donation-one',
  title: 'Brev til en ø',
  author: 'Iben Vang',
  status: 'pending',
  createdAt: '2026-11-17T12:00:00Z',
  genre: 'Roman',
  type: 'fiction',
  ageGroup: 'Voksne',
  donor: { name: 'Alma Holm' },
};
const second = { ...first, id: 'donation-two', title: 'Fra frø til fællesskab', author: 'Noah Ry' };
const shelves = [
  { id: 'shelf-a', code: 'A02', genre: 'Romaner' },
  { id: 'shelf-b', code: 'B01', genre: 'Natur' },
];
let page;

function approveDonation(id, state) {
  state.pending = state.pending.filter((donation) => donation.id !== id);
  return Response.json({ id, status: 'approved', bookId: 'approved-book' });
}

function api({
  donations = [first, second],
  readShelves = () => Response.json(shelves),
  approve = (id, _options, state) => approveDonation(id, state),
  edit,
} = {}) {
  const state = { pending: [...donations] };
  const fetchApi = vi.fn(async (url, options) => {
    if (url === '/api/admin/users' || url === '/api/admin/books') return Response.json([]);
    if (url === '/api/auth/me') return Response.json({ id: 'admin', role: 'admin' });
    if (url === '/api/notifications') return Response.json([]);
    if (url === '/api/shelves') return readShelves();
    if (url === path) return Response.json(state.pending);
    if (url.startsWith(path + '/')) {
      const suffix = url.slice(path.length + 1);
      if (suffix.endsWith('/approve') && options?.method === 'PATCH') {
        return approve(suffix.slice(0, -'/approve'.length), options, state);
      }
      const donation = state.pending.find(({ id }) => id === suffix);
      if (edit && options?.method === 'PATCH') return edit(donation, options, state);
      return donation
        ? Response.json(donation)
        : Response.json({ error: 'Donation not found' }, { status: 404 });
    }
    throw new Error(`Unexpected request to ${url}`);
  });
  return { state, fetchApi };
}

async function openPage(options) {
  const server = api(options);
  page = new JSDOM(view, {
    url: 'http://localhost/api/admin/administration',
    runScripts: 'outside-only',
  });
  page.window.fetch = server.fetchApi;
  for (const asset of ['/administration.js', '/admin-books.js', '/admin-donations.js']) {
    expect(page.window.document.querySelector(`script[src="${asset}"]`)?.defer).toBe(true);
    const { text } = await request(app).get(asset).expect(200);
    page.window.eval(text);
  }
  const screen = within(page.window.document.body);
  (await screen.findByRole('button', { name: /^Donationer \(\d+\)$/ })).click();
  const panel = within(screen.getByRole('region', { name: 'Donationer' }));
  await panel.findByRole('heading', { name: first.title });
  return { screen, panel, server };
}

async function chooseShelf(panel, shelf = shelves[0]) {
  const select = await panel.findByRole('combobox', { name: 'Hyldeplads' });
  await within(select).findByRole('option', { name: `Hylde ${shelf.code} – ${shelf.genre}` });
  fireEvent.change(select, { target: { value: shelf.id } });
  const button = panel.getByRole('button', { name: 'Godkend og tilføj' });
  expect(button.disabled).toBe(false);
  return { select, button };
}

function approvalRequests(server) {
  return server.fetchApi.mock.calls.filter(([, options]) => options?.method === 'PATCH');
}

async function expectStatus(panel, text) {
  const status = await panel.findByText(text);
  expect(status.closest('[role="status"]')).toBeTruthy();
}

afterEach(() => page?.window.close());

describe('admin donation editing', () => {
  function openEditor(panel) {
    panel.getByRole('button', { name: 'Redigér oplysninger' }).click();
    return within(panel.getByRole('form', { name: 'Redigér oplysninger' }));
  }

  function enterTitle(editor, title) {
    fireEvent.input(editor.getByRole('textbox', { name: 'Titel' }), { target: { value: title } });
  }

  it('edits only changed fields, refreshes the details and preserves the shelf selection', async () => {
    const { panel, server } = await openPage({
      edit: (donation, options) => Response.json({ ...donation, ...JSON.parse(options.body) }),
    });
    const { select, button } = await chooseShelf(panel);
    const editor = openEditor(panel);
    expect(editor.getByRole('textbox', { name: 'Titel' }).value).toBe(first.title);
    expect(button.disabled).toBe(true);
    enterTitle(editor, 'Rettet titel');
    fireEvent.input(editor.getByRole('textbox', { name: 'Forside-URL' }), {
      target: { value: 'https://example.test/ny.jpg' },
    });
    editor.getByRole('button', { name: 'Gem' }).click();

    await panel.findByRole('heading', { name: 'Rettet titel' });
    expect(panel.getByRole('button', { name: /Rettet titel/ })).toBeTruthy();
    expect(select.value).toBe(shelves[0].id);
    expect(button.disabled).toBe(false);
    const [[url, options]] = approvalRequests(server);
    expect(url).toBe(`${path}/${first.id}`);
    expect(JSON.parse(options.body)).toEqual({
      title: 'Rettet titel',
      coverUrl: 'https://example.test/ny.jpg',
    });
  });

  it('cancels without saving or carrying the draft into the next edit', async () => {
    const { panel, server } = await openPage();
    const editor = openEditor(panel);
    enterTitle(editor, 'Rettet titel');
    editor.getByRole('button', { name: 'Annuller' }).click();
    expect(approvalRequests(server)).toEqual([]);
    expect(openEditor(panel).getByRole('textbox', { name: 'Titel' }).value).toBe(first.title);
  });

  it.each([400, 'network'])('preserves the draft when saving fails with %s', async (failure) => {
    const { panel } = await openPage({
      edit: () =>
        failure === 'network'
          ? Promise.reject(new Error('Unavailable'))
          : Response.json({ error: 'Invalid donation data' }, { status: 400 }),
    });
    const editor = openEditor(panel);
    enterTitle(editor, 'Rettet titel');
    editor.getByRole('button', { name: 'Gem' }).click();
    expect(await editor.findByRole('alert')).toBeTruthy();
    expect(editor.getByRole('textbox', { name: 'Titel' }).value).toBe('Rettet titel');
    expect(editor.getByRole('button', { name: 'Gem' }).disabled).toBe(false);
  });

  it('refreshes the pending list when the edited donation was already processed', async () => {
    const { panel } = await openPage({
      edit: (donation, _options, state) => {
        state.pending = state.pending.filter(({ id }) => id !== donation.id);
        return Response.json({ error: 'Donation already processed' }, { status: 409 });
      },
    });
    const editor = openEditor(panel);
    enterTitle(editor, 'Rettet titel');
    editor.getByRole('button', { name: 'Gem' }).click();
    expect((await panel.findByRole('alert')).textContent).toMatch(/allerede behandlet/i);
    await panel.findByRole('heading', { name: second.title });
    expect(panel.queryByRole('button', { name: new RegExp(first.title) })).toBeNull();
  });
});

describe('admin donation approval', () => {
  it('requires an explicit shelf choice and labels shelf options with their code and genre', async () => {
    const { panel, server } = await openPage();
    const select = await panel.findByRole('combobox', { name: 'Hyldeplads' });
    await within(select).findByRole('option', { name: 'Hylde A02 – Romaner' });
    expect(within(select).getByRole('option', { name: 'Vælg hylde' }).value).toBe('');
    expect(within(select).getByRole('option', { name: 'Hylde B01 – Natur' }).value).toBe('shelf-b');
    expect(select.value).toBe('');
    const button = panel.getByRole('button', { name: 'Godkend og tilføj' });
    expect(button.disabled).toBe(true);

    button.click();

    expect(approvalRequests(server)).toEqual([]);
    expect(server.state.pending).toHaveLength(2);
  });

  it('sends the chosen shelf and refreshes the count, list and next donation after approval', async () => {
    const { screen, panel, server } = await openPage();
    const { button } = await chooseShelf(panel);

    button.click();

    await expectStatus(panel, /godkendt/i);
    expect(await screen.findByRole('button', { name: 'Donationer (1)' })).toBeTruthy();
    expect(await panel.findByRole('heading', { name: second.title })).toBeTruthy();
    expect(panel.queryByRole('button', { name: new RegExp(first.title) })).toBeNull();
    expect(panel.getByRole('combobox', { name: 'Hyldeplads' }).value).toBe('');
    expect(panel.getByRole('button', { name: 'Godkend og tilføj' }).disabled).toBe(true);
    const [[url, options]] = approvalRequests(server);
    expect(url).toBe(`${path}/${first.id}/approve`);
    expect(options.headers['Content-Type']).toBe('application/json');
    expect(JSON.parse(options.body)).toEqual({ shelfId: shelves[0].id });
  });

  it('shows an empty state and keeps confirmation visible after approving the last donation', async () => {
    const { screen, panel } = await openPage({ donations: [first] });
    const { button } = await chooseShelf(panel);

    button.click();

    await expectStatus(panel, /godkendt/i);
    expect(await screen.findByRole('button', { name: 'Donationer (0)' })).toBeTruthy();
    expect(await panel.findByText('Ingen afventende donationer.')).toBeTruthy();
    expect(panel.queryByRole('heading', { name: first.title })).toBeNull();
    expect(panel.queryByRole('button', { name: 'Godkend og tilføj' })).toBeNull();
  });

  it('disables approval and suppresses repeat clicks while the request is pending', async () => {
    let finish;
    const response = new Promise((resolve) => {
      finish = resolve;
    });
    const { panel, server } = await openPage({
      approve: async (id, _options, state) => {
        await response;
        return approveDonation(id, state);
      },
    });
    const { button } = await chooseShelf(panel);

    button.click();
    expect(button.disabled).toBe(true);
    button.click();

    expect(approvalRequests(server)).toHaveLength(1);
    expect(server.state.pending).toHaveLength(2);
    finish();
    await expectStatus(panel, /godkendt/i);
    expect(server.state.pending).toHaveLength(1);
  });

  it('keeps the selected shelf after a server error and lets the admin retry', async () => {
    let attempts = 0;
    const { panel, server } = await openPage({
      approve: (id, _options, state) => {
        attempts += 1;
        return attempts === 1
          ? Response.json({ error: 'Internal server error' }, { status: 500 })
          : approveDonation(id, state);
      },
    });
    const { select, button } = await chooseShelf(panel);

    button.click();

    expect((await panel.findByRole('alert')).textContent).toMatch(
      /kunne ikke godkende.*prøv igen/i,
    );
    expect(select.value).toBe(shelves[0].id);
    expect(button.disabled).toBe(false);
    expect(panel.getByRole('heading', { name: first.title })).toBeTruthy();
    expect(server.state.pending).toHaveLength(2);
    button.click();
    await expectStatus(panel, /godkendt/i);
    expect(approvalRequests(server)).toHaveLength(2);
  });

  it('blocks approval after a shelf load error and retries when the donation is selected again', async () => {
    let unavailable = true;
    const { panel, server } = await openPage({
      readShelves: () =>
        unavailable
          ? Response.json({ error: 'Unavailable' }, { status: 500 })
          : Response.json(shelves),
    });

    expect((await panel.findByRole('alert')).textContent).toMatch(/kunne ikke hente hyld/i);
    const button = panel.getByRole('button', { name: 'Godkend og tilføj' });
    expect(button.disabled).toBe(true);
    button.click();
    expect(approvalRequests(server)).toEqual([]);

    unavailable = false;
    panel.getByRole('button', { name: new RegExp(first.title) }).click();
    const choice = await chooseShelf(panel);
    expect(choice.button.disabled).toBe(false);
    expect(server.state.pending).toHaveLength(2);
  });

  it('announces an already processed donation after a conflict and refreshes the pending list', async () => {
    const { screen, panel } = await openPage({
      approve: (id, _options, state) => {
        state.pending = state.pending.filter((donation) => donation.id !== id);
        return Response.json({ error: 'Donation already processed' }, { status: 409 });
      },
    });
    const { button } = await chooseShelf(panel);

    button.click();

    expect((await panel.findByRole('alert')).textContent).toMatch(/allerede behandlet/i);
    expect(await screen.findByRole('button', { name: 'Donationer (1)' })).toBeTruthy();
    expect(await panel.findByRole('heading', { name: second.title })).toBeTruthy();
    expect(panel.queryByRole('button', { name: new RegExp(first.title) })).toBeNull();
    expect(panel.getByRole('alert').textContent).toMatch(/allerede behandlet/i);
  });

  it('resets the shelf choice when another donation is selected', async () => {
    const { panel, server } = await openPage();
    await chooseShelf(panel);

    panel.getByRole('button', { name: new RegExp(second.title) }).click();

    expect(await panel.findByRole('heading', { name: second.title })).toBeTruthy();
    expect(panel.getByRole('combobox', { name: 'Hyldeplads' }).value).toBe('');
    expect(panel.getByRole('button', { name: 'Godkend og tilføj' }).disabled).toBe(true);
    expect(approvalRequests(server)).toEqual([]);
    expect(server.state.pending).toHaveLength(2);
  });
});
