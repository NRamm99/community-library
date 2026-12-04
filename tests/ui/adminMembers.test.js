import { readFileSync } from 'node:fs';
import { within } from '@testing-library/dom';
import { JSDOM } from 'jsdom';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import app from '../../src/app.js';

const administrationView = readFileSync(
  new URL('../../src/views/administration.html', import.meta.url),
  'utf8',
);
let page;

async function openPage(fetchMembers) {
  page = new JSDOM(administrationView, {
    url: 'http://localhost/api/admin/administration',
    runScripts: 'outside-only',
  });
  const script = page.window.document.querySelector('script[src="/administration.js"]');
  expect(script?.defer).toBe(true);
  const { text } = await request(app).get('/administration.js').expect(200);
  page.window.fetch = fetchMembers;
  page.window.eval(text);

  expect(fetchMembers).toHaveBeenCalledWith('/api/admin/users');
  return within(page.window.document.body);
}

function membersResponse(members) {
  return vi.fn().mockResolvedValue(Response.json(members));
}

function member(name, role = 'user', email = `${name.toLowerCase()}@example.test`) {
  return { id: `${name}-id`, name, email, role };
}

afterEach(() => page?.window.close());

describe('members and roles on the administration page', () => {
  it('shows the heading Medlemmer og roller', async () => {
    const screen = await openPage(membersResponse([]));

    expect(screen.getByRole('heading', { level: 2, name: 'Medlemmer og roller' })).toBeTruthy();
  });

  it('shows the name, e-mail and role of every member in a table', async () => {
    const screen = await openPage(
      membersResponse([
        member('Maja Lund', 'user', 'maja.lund@example.test'),
        member('Alma Holm', 'volunteer', 'alma.holm@example.test'),
        member('Liv Sørensen', 'admin', 'liv.sorensen@example.test'),
      ]),
    );

    const table = within(await screen.findByRole('table'));
    expect(table.getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual([
      'Medlem',
      'Rolle',
    ]);
    const rows = table.getAllByRole('row').slice(1);
    const cellTexts = rows.map((row) =>
      within(row)
        .getAllByRole('cell')
        .map((cell) => cell.textContent.replace(/\s+/g, ' ').trim()),
    );
    expect(cellTexts).toEqual([
      ['Maja Lund maja.lund@example.test', 'Bruger'],
      ['Alma Holm alma.holm@example.test', 'Frivillig'],
      ['Liv Sørensen liv.sorensen@example.test', 'Admin'],
    ]);
  });

  it('shows names and e-mail addresses as text, not as HTML', async () => {
    const name = '<img src=x onerror="window.hacked = true">';
    const screen = await openPage(membersResponse([member(name, 'user', 'a<b>@example.test')]));

    const table = await screen.findByRole('table');
    expect(within(table).getByText(name)).toBeTruthy();
    expect(table.querySelector('img, b')).toBeNull();
    expect(page.window.hacked).toBeUndefined();
  });

  it('shows a message instead of a table when there are no members', async () => {
    const screen = await openPage(membersResponse([]));

    expect(await screen.findByText('Ingen medlemmer endnu.')).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it.each([
    ['a 401 answer', () => Response.json({ error: 'Authentication required' }, { status: 401 })],
    ['a 403 answer', () => Response.json({ error: 'Insufficient permissions' }, { status: 403 })],
    ['a 500 answer', () => Response.json({ error: 'Internal server error' }, { status: 500 })],
    ['an answer that is not a list', () => Response.json({ members: [] })],
  ])('shows an error and no table after %s', async (_case, answer) => {
    const screen = await openPage(vi.fn().mockResolvedValue(answer()));

    expect((await screen.findByRole('alert')).textContent).toMatch(/kunne ikke hente/i);
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('shows an error and no table when the request fails', async () => {
    const screen = await openPage(vi.fn().mockRejectedValue(new Error('Network unavailable')));

    expect((await screen.findByRole('alert')).textContent).toMatch(/kunne ikke hente/i);
    expect(screen.queryByRole('table')).toBeNull();
  });
});
