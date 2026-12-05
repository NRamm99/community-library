import { fireEvent, within } from '@testing-library/dom';
import { JSDOM } from 'jsdom';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import app from '../../src/app.js';

let page;

function api(answer = Response.json({ id: 'donation-id', status: 'pending' }, { status: 201 })) {
  return vi.fn((url, options) => {
    if (url === '/api/donations' && options?.method === 'POST') {
      return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
    }
    return Promise.reject(new Error(`Unexpected request to ${url}`));
  });
}

async function openDonationPage(fetchApi = api()) {
  const response = await request(app).get('/doner').expect(200);
  page = new JSDOM(response.text, { url: 'http://localhost/doner', runScripts: 'outside-only' });
  const script = page.window.document.querySelector('script[src="/doner.js"]');
  expect(script?.defer).toBe(true);
  const { text } = await request(app).get('/doner.js').expect(200);
  page.window.fetch = fetchApi;
  page.window.eval(text);

  return within(page.window.document.body);
}

function form() {
  return page.window.document.querySelector('#donation-form');
}

function openForm(screen) {
  fireEvent.click(screen.getByRole('button', { name: 'Udfyld manuelt' }));
}

function fillRequired(screen) {
  fireEvent.input(screen.getByLabelText('Titel'), { target: { value: 'Brev til en ø' } });
  fireEvent.input(screen.getByLabelText('Forfatter'), { target: { value: 'Iben Vang' } });
  fireEvent.change(screen.getByLabelText('Genre'), { target: { value: 'Roman' } });
  fireEvent.change(screen.getByLabelText('Aldersgruppe'), { target: { value: 'Voksne' } });
  fireEvent.change(screen.getByLabelText('Bogtype'), { target: { value: 'fiction' } });
}

function send(screen) {
  fireEvent.click(screen.getByRole('button', { name: 'Send til godkendelse' }));
}

// The message is in the page from the start and only hidden, so wait until it is shown.
async function waitForSentMessage(screen) {
  const message = screen.getByText('Sendt til godkendelse');
  await vi.waitFor(() => expect(message.hidden).toBe(false));
  return message;
}

afterEach(() => page?.window.close());

describe('donation page', () => {
  it('hides the form until the member clicks Udfyld manuelt', async () => {
    const screen = await openDonationPage();

    expect(screen.getByRole('heading', { name: 'Donér en bog' })).toBeTruthy();
    expect(form().hidden).toBe(true);

    openForm(screen);

    expect(form().hidden).toBe(false);
    expect(screen.getByLabelText('Titel').value).toBe('');
  });

  it('offers the same genres, age groups and book types as the catalog', async () => {
    const screen = await openDonationPage();
    openForm(screen);
    const values = (label) =>
      [...screen.getByLabelText(label).options].map(({ value }) => value).filter(Boolean);

    expect(values('Genre')).toEqual(['Billedbog', 'Krimi', 'Mad', 'Natur', 'Roman']);
    expect(values('Aldersgruppe')).toEqual(['Børn', 'Unge', 'Voksne']);
    expect(values('Bogtype')).toEqual(['fiction', 'nonfiction']);
  });

  it('marks every missing required field and sends nothing', async () => {
    const fetchApi = api();
    const screen = await openDonationPage(fetchApi);
    openForm(screen);

    send(screen);

    for (const label of ['Titel', 'Forfatter', 'Genre', 'Aldersgruppe', 'Bogtype']) {
      const field = screen.getByLabelText(label);
      expect(field.getAttribute('aria-invalid')).toBe('true');
      const error = page.window.document.getElementById(field.getAttribute('aria-describedby'));
      expect(error.hidden).toBe(false);
      expect(error.textContent).toMatch(/^(Udfyld|Vælg)/);
    }
    expect(fetchApi).not.toHaveBeenCalled();
  });

  it.each([
    ['Udgivelsesår', '2020.5', 'Skriv et helt årstal, der ikke ligger i fremtiden.'],
    [
      'Udgivelsesår',
      String(new Date().getFullYear() + 1),
      'Skriv et helt årstal, der ikke ligger i fremtiden.',
    ],
    ['Forside', 'forside.jpg', 'Skriv en webadresse, der starter med http:// eller https://.'],
  ])('shows an error when %s is %s', async (label, value, message) => {
    const fetchApi = api();
    const screen = await openDonationPage(fetchApi);
    openForm(screen);
    fillRequired(screen);
    fireEvent.input(screen.getByLabelText(label, { exact: false }), { target: { value } });

    send(screen);

    expect(screen.getByText(message)).toBeTruthy();
    expect(fetchApi).not.toHaveBeenCalled();
  });

  it('removes the mark from a field once it is valid', async () => {
    const screen = await openDonationPage();
    openForm(screen);
    send(screen);

    fillRequired(screen);
    send(screen);

    expect(screen.getByLabelText('Titel').getAttribute('aria-invalid')).toBeNull();
    await waitForSentMessage(screen);
  });

  it('sends the donation as JSON and says it was sent for approval', async () => {
    const fetchApi = api();
    const screen = await openDonationPage(fetchApi);
    openForm(screen);
    fillRequired(screen);
    fireEvent.input(screen.getByLabelText('Udgivelsesår', { exact: false }), {
      target: { value: '2023' },
    });
    fireEvent.input(screen.getByLabelText('Beskrivelse', { exact: false }), {
      target: { value: ' En roman. ' },
    });

    send(screen);

    const message = await waitForSentMessage(screen);
    expect(message.getAttribute('role')).toBe('status');
    expect(form().hidden).toBe(true);
    const [url, options] = fetchApi.mock.calls[0];
    expect(url).toBe('/api/donations');
    expect(options.method).toBe('POST');
    expect(options.headers['Content-Type']).toBe('application/json');
    expect(JSON.parse(options.body)).toEqual({
      title: 'Brev til en ø',
      author: 'Iben Vang',
      genre: 'Roman',
      type: 'fiction',
      ageGroup: 'Voksne',
      publicationYear: 2023,
      description: 'En roman.',
      coverUrl: null,
    });
  });

  it('opens an empty form again after a donation was sent', async () => {
    const screen = await openDonationPage();
    openForm(screen);
    fillRequired(screen);
    send(screen);
    const message = await waitForSentMessage(screen);

    openForm(screen);

    expect(form().hidden).toBe(false);
    expect(screen.getByLabelText('Titel').value).toBe('');
    expect(message.hidden).toBe(true);
  });

  it.each([
    [
      'a 400 answer',
      () => Response.json({ error: 'Unknown genre' }, { status: 400 }),
      'Tjek oplysningerne og prøv igen.',
    ],
    [
      'a 401 answer',
      () => Response.json({ error: 'Authentication required' }, { status: 401 }),
      'Du skal være logget ind for at donere en bog.',
    ],
    [
      'a 500 answer',
      () => Response.json({ error: 'Internal server error' }, { status: 500 }),
      'Kunne ikke sende donationen. Prøv igen senere.',
    ],
    [
      'a failed request',
      () => new Error('Network unavailable'),
      'Kunne ikke sende donationen. Prøv igen senere.',
    ],
  ])('keeps the form and shows an error after %s', async (_case, answer, text) => {
    const screen = await openDonationPage(api(answer()));
    openForm(screen);
    fillRequired(screen);

    send(screen);

    const message = await screen.findByText(text);
    expect(message.getAttribute('role')).toBe('alert');
    expect(form().hidden).toBe(false);
    expect(screen.getByRole('button', { name: 'Send til godkendelse' }).disabled).toBe(false);
  });
});
