import { fireEvent, within } from '@testing-library/dom';
import { JSDOM } from 'jsdom';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import app from '../../src/app.js';

let page;

function api({ books = [], me = Response.json({ role: 'user' }) } = {}) {
  return vi.fn((url) => {
    if (url.startsWith('/api/books')) return Promise.resolve(Response.json(books));
    if (url === '/api/auth/me') return Promise.resolve(me);
    return Promise.reject(new Error(`Unexpected request to ${url}`));
  });
}

async function openCatalog(fetchApi, search = '') {
  const response = await request(app).get('/').expect(200);
  page = new JSDOM(response.text, {
    url: `http://localhost/${search}`,
    runScripts: 'outside-only',
  });
  const navigateTo = vi.fn();
  page.window.navigateTo = navigateTo;
  const { text } = await request(app).get('/catalog.js').expect(200);
  page.window.fetch = fetchApi;
  page.window.eval(text);

  return { screen: within(page.window.document.body), navigateTo };
}

function booksUrl(fetchApi) {
  const [url] = fetchApi.mock.calls.find(([called]) => called.startsWith('/api/books'));
  return new URL(url, 'http://localhost');
}

function optionNames(screen, groupName) {
  const group = within(screen.getByRole('group', { name: groupName }));
  return group.getAllByRole('radio').map((radio) => radio.closest('label').textContent.trim());
}

function checkedOption(screen, groupName) {
  const group = within(screen.getByRole('group', { name: groupName }));
  return group.getByRole('radio', { checked: true }).closest('label').textContent.trim();
}

afterEach(() => page?.window.close());

describe('catalog filter panel', () => {
  it('has Genre, Aldersgruppe and Tilgængelighed groups with an Alle option first', async () => {
    const { screen } = await openCatalog(api());

    expect(optionNames(screen, 'Genre')).toEqual([
      'Alle genrer',
      'Billedbog',
      'Krimi',
      'Mad',
      'Natur',
      'Roman',
    ]);
    expect(optionNames(screen, 'Aldersgruppe')).toEqual([
      'Alle aldersgrupper',
      'Børn',
      'Unge',
      'Voksne',
    ]);
    expect(optionNames(screen, 'Tilgængelighed')).toEqual([
      'Alle statuser',
      'Ledig',
      'Udlånt',
      'Afventer hylde',
    ]);
  });

  it('selects the Alle option in every group when there are no filters', async () => {
    const { screen } = await openCatalog(api());

    expect(checkedOption(screen, 'Genre')).toBe('Alle genrer');
    expect(checkedOption(screen, 'Aldersgruppe')).toBe('Alle aldersgrupper');
    expect(checkedOption(screen, 'Tilgængelighed')).toBe('Alle statuser');
  });

  it.each(['volunteer', 'admin'])('offers Eftersøges to a %s', async (role) => {
    const { screen } = await openCatalog(api({ me: Response.json({ role }) }));
    const group = within(screen.getByRole('group', { name: 'Tilgængelighed' }));

    expect(await group.findByRole('radio', { name: 'Eftersøges' })).toBeTruthy();
  });

  it.each([
    ['a user', Response.json({ role: 'user' })],
    ['a member whose role cannot be read', Response.json({ error: 'x' }, { status: 401 })],
  ])('does not offer Eftersøges to %s', async (_case, me) => {
    const { screen } = await openCatalog(api({ me }));
    await new Promise(setImmediate);

    expect(screen.queryByRole('radio', { name: 'Eftersøges' })).toBeNull();
  });
});

describe('collapsible filter groups', () => {
  it.each(['Genre', 'Aldersgruppe', 'Tilgængelighed'])(
    'has a %s toggle that starts expanded',
    async (name) => {
      const { screen } = await openCatalog(api());
      const group = within(screen.getByRole('group', { name }));

      expect(group.getByRole('button', { name }).getAttribute('aria-expanded')).toBe('true');
      expect(group.getAllByRole('radio').length).toBeGreaterThan(0);
    },
  );

  it('hides the options of a group when its toggle is clicked', async () => {
    const { screen } = await openCatalog(api());
    const group = within(screen.getByRole('group', { name: 'Genre' }));

    fireEvent.click(group.getByRole('button', { name: 'Genre' }));

    expect(group.getByRole('button', { name: 'Genre' }).getAttribute('aria-expanded')).toBe(
      'false',
    );
    expect(group.queryAllByRole('radio')).toEqual([]);
  });

  it('shows the options again when the toggle is clicked twice', async () => {
    const { screen } = await openCatalog(api());
    const group = within(screen.getByRole('group', { name: 'Genre' }));

    fireEvent.click(group.getByRole('button', { name: 'Genre' }));
    fireEvent.click(group.getByRole('button', { name: 'Genre' }));

    expect(group.getAllByRole('radio')).toHaveLength(6);
  });

  it('only collapses the group that was clicked', async () => {
    const { screen } = await openCatalog(api());

    fireEvent.click(screen.getByRole('button', { name: 'Genre' }));

    const age = within(screen.getByRole('group', { name: 'Aldersgruppe' }));
    expect(age.getAllByRole('radio')).toHaveLength(4);
  });

  it('keeps the chosen filter in the URL when a group is collapsed', async () => {
    const { screen, navigateTo } = await openCatalog(api(), '?genre=Krimi');

    fireEvent.click(screen.getByRole('button', { name: 'Genre' }));

    expect(navigateTo).not.toHaveBeenCalled();
  });
});

describe('catalog filters in the URL', () => {
  it('asks the API for the books of the selected filters and selects them in the panel', async () => {
    const fetchApi = api();
    const { screen } = await openCatalog(
      fetchApi,
      '?genre=Krimi&ageGroup=B%C3%B8rn&status=available',
    );

    const url = booksUrl(fetchApi);
    expect(url.pathname).toBe('/api/books');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      genre: 'Krimi',
      ageGroup: 'Børn',
      status: 'available',
    });
    expect(checkedOption(screen, 'Genre')).toBe('Krimi');
    expect(checkedOption(screen, 'Aldersgruppe')).toBe('Børn');
    expect(checkedOption(screen, 'Tilgængelighed')).toBe('Ledig');
  });

  it.each([
    ['Skønlitteratur', { bookType: 'fiction' }],
    ['Faglitteratur', { bookType: 'nonfiction' }],
    ['Børnebøger', { ageGroup: 'Børn' }],
    ['Ungdomsbøger', { ageGroup: 'Unge' }],
  ])('turns the %s link into the matching API filter', async (name, expected) => {
    const { screen } = await openCatalog(api());
    const href = screen.getByRole('link', { name }).getAttribute('href');
    page.window.close();

    const fetchApi = api();
    await openCatalog(fetchApi, new URL(href, 'http://localhost/').search);

    expect(Object.fromEntries(booksUrl(fetchApi).searchParams)).toEqual(expected);
  });

  it('asks for every visible book when there are no filters', async () => {
    const fetchApi = api();
    await openCatalog(fetchApi);

    expect(fetchApi).toHaveBeenCalledWith('/api/books');
  });

  it('does not pass anything but the search text and the filters on to the API', async () => {
    const fetchApi = api();
    await openCatalog(fetchApi, '?q=skov&genre=Krimi&other=x');

    expect(Object.fromEntries(booksUrl(fetchApi).searchParams)).toEqual({
      q: 'skov',
      genre: 'Krimi',
    });
  });

  it('asks the API for a search text on its own', async () => {
    const fetchApi = api();
    await openCatalog(fetchApi, '?q=skov');

    expect(Object.fromEntries(booksUrl(fetchApi).searchParams)).toEqual({ q: 'skov' });
  });

  it('says that no book matches when a search finds nothing', async () => {
    const { screen } = await openCatalog(api({ books: [] }), '?q=zzzz');

    const noMatch = screen.getByText('Ingen bøger matcher filtrene.');
    await vi.waitFor(() => expect(noMatch.hidden).toBe(false));
    expect(screen.getByText('Ingen bøger i kataloget endnu.').hidden).toBe(true);
  });

  it('goes to the URL with the chosen filter when a radio button is selected', async () => {
    const { screen, navigateTo } = await openCatalog(api());

    fireEvent.click(screen.getByRole('radio', { name: 'Krimi' }));

    expect(navigateTo).toHaveBeenCalledWith('/?genre=Krimi');
  });

  it('keeps the other filters and the search term when one filter changes', async () => {
    const { screen, navigateTo } = await openCatalog(api(), '?q=skov&bookType=fiction&genre=Krimi');

    fireEvent.click(screen.getByRole('radio', { name: 'Ledig' }));

    const url = new URL(navigateTo.mock.calls[0][0], 'http://localhost');
    expect(url.pathname).toBe('/');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      q: 'skov',
      bookType: 'fiction',
      genre: 'Krimi',
      status: 'available',
    });
  });

  it('removes a filter when its Alle option is selected', async () => {
    const { screen, navigateTo } = await openCatalog(api(), '?genre=Krimi&status=available');

    fireEvent.click(screen.getByRole('radio', { name: 'Alle genrer' }));

    expect(navigateTo).toHaveBeenCalledWith('/?status=available');
  });
});

describe('header search and filters', () => {
  function submittedFields(screen) {
    const form = screen.getByRole('search', { name: 'Søg i kataloget' });
    const searchBox = within(form).getByRole('searchbox');
    searchBox.value = 'skov';
    return Object.fromEntries(new page.window.FormData(form));
  }

  it('sends the chosen filters along with the search text', async () => {
    const { screen } = await openCatalog(api(), '?genre=Krimi&bookType=fiction&status=available');

    expect(submittedFields(screen)).toEqual({
      q: 'skov',
      genre: 'Krimi',
      bookType: 'fiction',
      status: 'available',
    });
  });

  it('sends only the search text when no filter is chosen', async () => {
    const { screen } = await openCatalog(api());

    expect(submittedFields(screen)).toEqual({ q: 'skov' });
  });

  it('does not send the old search text as a hidden field', async () => {
    const { screen } = await openCatalog(api(), '?q=gammel&genre=Krimi');

    expect(submittedFields(screen)).toEqual({ q: 'skov', genre: 'Krimi' });
  });
});

describe('catalog filter results', () => {
  it('says that no book matches when filters are on and nothing is found', async () => {
    const { screen } = await openCatalog(api({ books: [] }), '?genre=Krimi');

    // The messages are in the page from the start and only hidden, so wait until one is shown.
    const noMatch = screen.getByText('Ingen bøger matcher filtrene.');
    await vi.waitFor(() => expect(noMatch.hidden).toBe(false));
    expect(screen.getByText('Ingen bøger i kataloget endnu.').hidden).toBe(true);
    expect(screen.queryByRole('list')).toBeNull();
  });

  it('shows the filter panel even when nothing matches, so the filters can be changed', async () => {
    const { screen } = await openCatalog(api({ books: [] }), '?genre=Krimi');
    const noMatch = screen.getByText('Ingen bøger matcher filtrene.');
    await vi.waitFor(() => expect(noMatch.hidden).toBe(false));

    expect(screen.getByRole('group', { name: 'Genre' })).toBeTruthy();
  });

  it('shows an error when the API rejects a filter value', async () => {
    const fetchApi = vi.fn((url) =>
      url.startsWith('/api/books')
        ? Promise.resolve(Response.json({ error: 'Unknown genre' }, { status: 400 }))
        : Promise.resolve(Response.json({ role: 'user' })),
    );
    const { screen } = await openCatalog(fetchApi, '?genre=Fantasy');

    expect((await screen.findByRole('alert')).textContent).toMatch(/kunne ikke hente/i);
    expect(screen.queryByRole('list')).toBeNull();
  });
});
