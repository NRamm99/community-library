import { readFileSync } from 'node:fs';
import { setImmediate } from 'node:timers/promises';
import { fireEvent, within } from '@testing-library/dom';
import { JSDOM } from 'jsdom';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import app from '../../src/app.js';

const view = readFileSync(new URL('../../src/views/administration.html', import.meta.url), 'utf8');
const followUpPath = '/api/admin/loans/follow-up';
const loan = {
  id: 'loan-1',
  book: { id: 'book-1', title: 'Brev til en ø', author: 'Iben Vang' },
  borrower: { id: 'member-1', name: 'Alma Holm', email: 'alma@example.test' },
  loanedAt: '2026-07-20T12:00:00Z',
  days: 140,
  pingCount: 2,
};
const member = {
  id: 'member-1',
  name: 'Alma Holm',
  email: 'alma@example.test',
  role: 'user',
  activeLoans: [],
};
let page;

async function openPage({ followUp = () => Response.json([loan]), hash = '' } = {}) {
  page = new JSDOM(view, {
    url: `http://localhost/api/admin/administration${hash}`,
    runScripts: 'outside-only',
  });
  page.window.fetch = vi.fn(async (url) => {
    if (url === '/api/admin/users' || url === '/api/admin/books') return Response.json([]);
    if (url === '/api/admin/loans') return Response.json([]);
    if (url.startsWith(`${followUpPath}?`)) return followUp(url);
    if (url === `/api/admin/users/${member.id}`) return Response.json(member);
    if (url.startsWith('/api/admin/users/')) {
      return Response.json({ error: 'Invalid user id' }, { status: 400 });
    }
    if (url === '/api/auth/me') return Response.json({}, { status: 401 });
    throw new Error(`Unexpected request to ${url}`);
  });
  const assets = [
    '/administration.js',
    '/admin-books.js',
    '/admin-loans.js',
    '/admin-loan-follow-up.js',
  ];
  for (const asset of assets) {
    expect(page.window.document.querySelector(`script[src="${asset}"]`)?.defer).toBe(true);
    const { text } = await request(app).get(asset).expect(200);
    page.window.eval(text);
  }
  return within(page.window.document.body);
}

function openFollowUp(screen) {
  screen.getByRole('button', { name: 'Udlån', exact: true }).click();
  return within(screen.getByRole('region', { name: 'Opfølgning på lange lån med ping' }));
}

function followUpRequests() {
  return page.window.fetch.mock.calls
    .map(([url]) => url)
    .filter((url) => url.startsWith(followUpPath));
}

afterEach(() => page?.window.close());

describe('admin follow-up on long loans with pings', () => {
  it('waits for the admin to ask before loading the list', async () => {
    const screen = await openPage();
    const panel = openFollowUp(screen);

    expect(panel.getByLabelText('Lånt i mindst (dage)').value).toBe('120');
    expect(followUpRequests()).toEqual([]);
  });

  it('shows book, loan date, days, ping count and borrower contact for the chosen limit', async () => {
    const screen = await openPage();
    const panel = openFollowUp(screen);
    fireEvent.input(panel.getByLabelText('Lånt i mindst (dage)'), { target: { value: '90' } });
    panel.getByRole('button', { name: 'Vis lån' }).click();

    const table = within(await panel.findByRole('table'));
    expect(followUpRequests()).toEqual([`${followUpPath}?minDays=90`]);
    const cells = table.getAllByRole('cell').map((cell) => cell.textContent);
    expect(cells[0]).toContain('Brev til en ø');
    expect(cells[0]).toContain('Iben Vang');
    expect(cells[1]).toBe('20. jul. 2026');
    expect(cells[2]).toBe('140');
    expect(cells[3]).toBe('2');
    expect(cells[4]).toContain('Alma Holm');
    expect(cells[4]).toContain('alma@example.test');
    expect(table.getByRole('link', { name: 'Kontakt Alma Holm' }).href).toBe(
      'mailto:alma%40example.test',
    );
  });

  it('shows an empty message when no loans need follow-up', async () => {
    const screen = await openPage({ followUp: () => Response.json([]) });
    const panel = openFollowUp(screen);
    panel.getByRole('button', { name: 'Vis lån' }).click();

    await vi.waitFor(() =>
      expect(panel.getByText('Ingen lån har varet så længe og fået ping.').hidden).toBe(false),
    );
    expect(panel.queryByRole('table')).toBeNull();
  });

  it.each(['0', '2.5', '3651', ''])(
    'explains the limit without asking the server when the admin types %j',
    async (value) => {
      const screen = await openPage();
      const panel = openFollowUp(screen);
      fireEvent.input(panel.getByLabelText('Lånt i mindst (dage)'), { target: { value } });
      panel.getByRole('button', { name: 'Vis lån' }).click();

      expect((await panel.findByRole('alert')).textContent).toBe(
        'Skriv et helt antal dage fra 1 til 3650.',
      );
      expect(followUpRequests()).toEqual([]);
    },
  );

  it('shows the limit message when the server rejects the limit', async () => {
    const screen = await openPage({
      followUp: () => Response.json({ error: 'minDays must be a whole number' }, { status: 400 }),
    });
    const panel = openFollowUp(screen);
    panel.getByRole('button', { name: 'Vis lån' }).click();

    expect((await panel.findByRole('alert')).textContent).toBe(
      'Skriv et helt antal dage fra 1 til 3650.',
    );
  });

  it('ignores a slower earlier answer after the admin types an invalid limit', async () => {
    let answerFirst;
    const slow = new Promise((resolve) => {
      answerFirst = resolve;
    });
    const screen = await openPage({ followUp: () => slow });
    const panel = openFollowUp(screen);
    const show = panel.getByRole('button', { name: 'Vis lån' });

    show.click();
    fireEvent.input(panel.getByLabelText('Lånt i mindst (dage)'), { target: { value: '0' } });
    show.click();
    answerFirst(Response.json([loan]));
    await setImmediate();

    expect(panel.queryByRole('table')).toBeNull();
    expect(panel.queryByRole('status')).toBeNull();
    expect(panel.getByRole('alert').textContent).toBe('Skriv et helt antal dage fra 1 til 3650.');
  });

  it('shows an error and lets the admin try again when the list cannot be loaded', async () => {
    const followUp = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ error: 'Internal server error' }, { status: 500 }))
      .mockImplementation(() => Response.json([loan]));
    const screen = await openPage({ followUp });
    const panel = openFollowUp(screen);
    const show = panel.getByRole('button', { name: 'Vis lån' });

    show.click();
    expect((await panel.findByRole('alert')).textContent).toBe(
      'Kunne ikke hente lånene. Prøv igen.',
    );
    show.click();
    expect(await panel.findByRole('table')).toBeTruthy();
    expect(panel.queryByRole('alert')).toBeNull();
  });

  it('opens the borrower in the members tab from the member details link', async () => {
    const screen = await openPage();
    const panel = openFollowUp(screen);
    panel.getByRole('button', { name: 'Vis lån' }).click();

    const link = await panel.findByRole('link', { name: 'Medlemsdetaljer for Alma Holm' });
    expect(link.getAttribute('href')).toBe('#medlem/member-1');
    link.click();

    const details = within(await screen.findByRole('region', { name: 'Medlemsdetaljer' }));
    expect(await details.findByRole('heading', { name: 'Alma Holm' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Udlån' })).toBeNull();
    expect(page.window.location.hash).toBe('#medlem/member-1');
  });

  it('opens member details directly from a #medlem link', async () => {
    const screen = await openPage({ hash: '#medlem/member-1' });

    const details = within(await screen.findByRole('region', { name: 'Medlemsdetaljer' }));
    expect(await details.findByRole('heading', { name: 'Alma Holm' })).toBeTruthy();
  });

  it('shows the member error instead of throwing for a broken #medlem link', async () => {
    const screen = await openPage({ hash: '#medlem/%E0' });

    const details = within(await screen.findByRole('region', { name: 'Medlemsdetaljer' }));
    expect((await details.findByRole('alert')).textContent.trim()).toBe(
      'Kunne ikke hente medlemmet. Prøv igen senere.',
    );
  });
});
