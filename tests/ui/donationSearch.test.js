import { fireEvent, within } from '@testing-library/dom';
import { JSDOM } from 'jsdom';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import app from '../../src/app.js';

const book = {
  title: 'Brev til en ø',
  author: 'Iben Vang',
  publicationYear: 2023,
  coverUrl: 'https://covers.openlibrary.org/b/id/42-M.jpg',
};
const unavailableMessage =
  'Søgningen er midlertidigt utilgængelig. Prøv igen, eller tilføj bogen manuelt.';

let page;

function donationApi(lookup = () => Response.json([book])) {
  return vi.fn(async (url, options) => {
    const requestUrl = new URL(url, 'http://localhost');
    const method = options?.method ?? 'GET';
    if (requestUrl.pathname === '/api/book-lookup' && method === 'GET') {
      return lookup(requestUrl.searchParams.get('q'));
    }
    if (requestUrl.pathname === '/api/donations' && method === 'POST') {
      return Response.json({ id: 'donation-id', status: 'pending' }, { status: 201 });
    }
    throw new Error(`Unexpected request to ${method} ${requestUrl.pathname}`);
  });
}

async function openDonationPage(fetchApi = donationApi()) {
  const { text } = await request(app).get('/doner').expect(200);
  page = new JSDOM(text, { url: 'http://localhost/doner', runScripts: 'outside-only' });
  const script = page.window.document.querySelector('script[src="/doner.js"]');
  expect(script?.defer).toBe(true);
  const response = await request(app).get(script.getAttribute('src')).expect(200);
  page.window.fetch = fetchApi;
  page.window.eval(response.text);
  return within(page.window.document.body);
}

function search(screen, query) {
  const searchForm = within(screen.getByRole('search', { name: 'Find din bog' }));
  fireEvent.input(searchForm.getByRole('searchbox', { name: 'Titel, forfatter eller ISBN' }), {
    target: { value: query },
  });
  fireEvent.click(searchForm.getByRole('button', { name: 'Søg' }));
}

async function selectBook(screen, title = book.title) {
  const result = await screen.findByRole('button', { name: `Vælg bog: ${title}` });
  fireEvent.click(result);
}

function chooseCategories(screen) {
  fireEvent.change(screen.getByLabelText('Genre'), { target: { value: 'Roman' } });
  fireEvent.change(screen.getByLabelText('Bogtype'), { target: { value: 'fiction' } });
  fireEvent.change(screen.getByLabelText('Aldersgruppe'), { target: { value: 'Voksne' } });
}

function changeField(screen, label, value) {
  const donationForm = within(screen.getByRole('form', { name: 'Bogoplysninger' }));
  fireEvent.input(donationForm.getByLabelText(label, { exact: false }), { target: { value } });
}

function submit(screen) {
  fireEvent.click(screen.getByRole('button', { name: 'Send til godkendelse' }));
}

function openManualForm(screen) {
  fireEvent.click(screen.getByRole('button', { name: 'Udfyld manuelt' }));
}

afterEach(() => page?.window.close());

describe('donation book search', () => {
  it('groups the labelled search field and the manual action in the same card', async () => {
    const screen = await openDonationPage();
    const card = within(screen.getByRole('region', { name: 'Find din bog' }));
    const searchForm = within(card.getByRole('search'));
    const input = searchForm.getByRole('searchbox', { name: 'Titel, forfatter eller ISBN' });

    expect(searchForm.getByText('Titel, forfatter eller ISBN')).toBeTruthy();
    expect(input.placeholder).toBe('F.eks. Den lille prins');
    expect(searchForm.getByRole('button', { name: 'Søg' })).toBeTruthy();
    expect(card.getByRole('button', { name: 'Udfyld manuelt' })).toBeTruthy();
  });

  it('looks up an ISBN entered with hyphens', async () => {
    const lookup = vi.fn(() => Response.json([book]));
    const screen = await openDonationPage(donationApi(lookup));

    search(screen, '978-0-15-601219-5');

    await screen.findByRole('button', { name: `Vælg bog: ${book.title}` });
    expect(lookup).toHaveBeenCalledExactlyOnceWith('9780156012195');
  });

  it('searches by the trimmed query and shows cover, title and author', async () => {
    const lookup = vi.fn(() => Response.json([book]));
    const screen = await openDonationPage(donationApi(lookup));

    search(screen, '  Øer & hav #2  ');

    const results = within(await screen.findByRole('list', { name: 'Søgeresultater' }));
    expect(lookup).toHaveBeenCalledExactlyOnceWith('Øer & hav #2');
    expect(results.getByText(book.title)).toBeTruthy();
    expect(results.getByText(book.author)).toBeTruthy();
    expect(results.getByRole('img', { name: `Forside til ${book.title}` }).src).toBe(book.coverUrl);
  });

  it('opens the shared form and fills the four details from a selected result', async () => {
    const screen = await openDonationPage();

    search(screen, book.title);
    await selectBook(screen);

    expect(screen.getByRole('button', { name: 'Send til godkendelse' })).toBeTruthy();
    expect(screen.getByLabelText('Titel').value).toBe(book.title);
    expect(screen.getByLabelText('Forfatter').value).toBe(book.author);
    expect(screen.getByLabelText('Udgivelsesår', { exact: false }).value).toBe('2023');
    expect(screen.getByLabelText('Forside', { exact: false }).value).toBe(book.coverUrl);
    expect(screen.getByText('Tilføj billede').closest('details').open).toBe(true);
  });

  it('lets the member reveal the optional cover link from the manual form', async () => {
    const screen = await openDonationPage();
    openManualForm(screen);
    const addCover = screen.getByText('Tilføj billede');
    const coverDetails = addCover.closest('details');
    expect(coverDetails.open).toBe(false);

    fireEvent.click(addCover);

    expect(coverDetails.open).toBe(true);
    expect(within(coverDetails).getByLabelText('Link til forside').value).toBe('');
  });

  it('keeps genre, type and age group blank and requires them before sending the selected book', async () => {
    const fetchApi = donationApi(() =>
      Response.json([{ ...book, genre: 'Roman', type: 'fiction', ageGroup: 'Voksne' }]),
    );
    const screen = await openDonationPage(fetchApi);
    search(screen, book.title);
    await selectBook(screen);

    const categoryFields = ['Genre', 'Bogtype', 'Aldersgruppe'].map((label) =>
      screen.getByRole('combobox', { name: label }),
    );
    expect(categoryFields.map((field) => field.value)).toEqual(['', '', '']);

    submit(screen);

    expect(categoryFields.map((field) => field.getAttribute('aria-invalid'))).toEqual([
      'true',
      'true',
      'true',
    ]);
    expect(fetchApi.mock.calls.some(([, options]) => options?.method === 'POST')).toBe(false);
  });

  it('leaves missing author, year and cover details blank', async () => {
    const fetchApi = donationApi(() =>
      Response.json([{ ...book, author: null, publicationYear: null, coverUrl: null }]),
    );
    const screen = await openDonationPage(fetchApi);

    search(screen, book.title);
    await selectBook(screen);

    expect(screen.getByLabelText('Forfatter').value).toBe('');
    expect(screen.getByLabelText('Udgivelsesår', { exact: false }).value).toBe('');
    expect(screen.getByLabelText('Forside', { exact: false }).value).toBe('');
  });

  it('sends the edited result through the donations endpoint and shows the shared confirmation', async () => {
    const fetchApi = donationApi();
    const screen = await openDonationPage(fetchApi);
    search(screen, book.title);
    await selectBook(screen);

    chooseCategories(screen);
    changeField(screen, 'Titel', 'Et redigeret brev');
    changeField(screen, 'Forfatter', 'Iben Bach');
    changeField(screen, 'Udgivelsesår', '2022');
    changeField(screen, 'Forside', 'https://example.com/ny-forside.jpg');
    submit(screen);

    const message = screen.getByText('Sendt til godkendelse');
    await vi.waitFor(() => expect(message.hidden).toBe(false));
    const [url, options] = fetchApi.mock.calls.find(([, call]) => call?.method === 'POST');
    expect(url).toBe('/api/donations');
    expect(JSON.parse(options.body)).toEqual({
      title: 'Et redigeret brev',
      author: 'Iben Bach',
      publicationYear: 2022,
      coverUrl: 'https://example.com/ny-forside.jpg',
      genre: 'Roman',
      type: 'fiction',
      ageGroup: 'Voksne',
      description: null,
    });
  });

  it('offers manual entry after an empty search and shows the same confirmation', async () => {
    const screen = await openDonationPage(donationApi(() => Response.json([])));
    search(screen, book.title);

    await screen.findByText('Ingen bøger fundet.');
    openManualForm(screen);
    expect(screen.getByLabelText('Titel').value).toBe('');
    changeField(screen, 'Titel', book.title);
    changeField(screen, 'Forfatter', book.author);
    chooseCategories(screen);
    submit(screen);

    const message = screen.getByText('Sendt til godkendelse');
    await vi.waitFor(() => expect(message.hidden).toBe(false));
  });

  it.each([
    ['the lookup endpoint reports an upstream timeout', () => Response.json({}, { status: 502 })],
    [
      'the request fails',
      () => {
        throw new Error('Network unavailable');
      },
    ],
  ])('offers manual entry when %s', async (_case, lookup) => {
    const screen = await openDonationPage(donationApi(lookup));
    search(screen, book.title);

    await screen.findByText(unavailableMessage);
    openManualForm(screen);

    expect(screen.getByRole('button', { name: 'Send til godkendelse' })).toBeTruthy();
    expect(screen.getByLabelText('Titel').value).toBe('');
  });

  it('keeps the newer search result when a previous request completes later', async () => {
    let finishEarlierSearch;
    const earlierSearch = new Promise((resolve) => {
      finishEarlierSearch = resolve;
    });
    const fetchApi = donationApi((query) =>
      query === 'Tidligere' ? earlierSearch : Response.json([book]),
    );
    const screen = await openDonationPage(fetchApi);

    search(screen, 'Tidligere');
    search(screen, book.title);
    await screen.findByRole('button', { name: `Vælg bog: ${book.title}` });
    finishEarlierSearch(Response.json([{ ...book, title: 'Forældet resultat' }]));
    await new Promise(setImmediate);

    expect(screen.getByRole('button', { name: `Vælg bog: ${book.title}` })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Vælg bog: Forældet resultat' })).toBeNull();
  });
});
