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
      'Mistet eller ødelagt',
      'Detaljer',
    ]);
    const rows = table.getAllByRole('row').slice(1);
    // The role cell is a dropdown, so the selected option is read instead of all option texts.
    const cellTexts = rows.map((row) =>
      within(row)
        .getAllByRole('cell')
        .map((cell) =>
          (cell.querySelector('select')?.selectedOptions[0].textContent ?? cell.textContent)
            .replace(/\s+/g, ' ')
            .trim(),
        ),
    );
    expect(cellTexts).toEqual([
      ['Maja Lund maja.lund@example.test', 'Bruger', '0', 'Vis detaljer'],
      ['Alma Holm alma.holm@example.test', 'Frivillig', '0', 'Vis detaljer'],
      ['Liv Sørensen liv.sorensen@example.test', 'Admin', '0', 'Vis detaljer'],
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

describe('member details and contact on the administration page', () => {
  const maja = member('Maja Lund', 'user', 'maja.lund@example.test');
  const loanedAt = '2026-08-01T10:00:00.000Z';

  function details(overrides = {}) {
    return {
      ...maja,
      activeLoans: [
        { id: 'loan-1', bookId: 'book-1', title: 'Stille vand', author: 'Bo Holm', loanedAt },
      ],
      ...overrides,
    };
  }

  // Answers the member list and the member details with a new response for every call.
  function routedFetch(members, detailsAnswer) {
    return vi.fn(async (url) =>
      url === '/api/admin/users' ? Response.json(members) : detailsAnswer(),
    );
  }

  async function openMember(members, detailsAnswer, name = maja.name) {
    const fetchMock = routedFetch(members, detailsAnswer);
    const screen = await openPage(fetchMock);
    const table = within(await screen.findByRole('table'));
    table.getByRole('button', { name: `Vis detaljer for ${name}` }).click();
    const panel = within(
      await screen.findByRole('region', { name: 'Medlemsdetaljer' }, { timeout: 1000 }),
    );
    return { fetchMock, panel };
  }

  it('gives every member one Vis detaljer button and no other button or link', async () => {
    const screen = await openPage(
      membersResponse([maja, member('Alma Holm', 'volunteer', 'alma.holm@example.test')]),
    );

    const table = within(await screen.findByRole('table'));
    expect(table.getAllByRole('button').map((button) => button.textContent)).toEqual([
      'Vis detaljer',
      'Vis detaljer',
    ]);
    expect(table.getByRole('button', { name: 'Vis detaljer for Alma Holm' })).toBeTruthy();
    expect(table.queryAllByRole('link')).toEqual([]);
  });

  it('opens the details of a member when Vis detaljer is clicked', async () => {
    const { fetchMock, panel } = await openMember([maja], () => Response.json(details()));

    expect(fetchMock).toHaveBeenCalledWith('/api/admin/users/Maja%20Lund-id');
    expect(await panel.findByRole('heading', { name: 'Maja Lund' })).toBeTruthy();
    expect(panel.getByText('maja.lund@example.test')).toBeTruthy();
    expect(panel.getByText('Bruger')).toBeTruthy();
    expect(panel.getByRole('link', { name: 'Kontakt' }).getAttribute('href')).toBe(
      `mailto:${encodeURIComponent('maja.lund@example.test')}`,
    );
  });

  it('lists the active loans of the member with title, author and loan date', async () => {
    const { panel } = await openMember([maja], () => Response.json(details()));

    const loans = await panel.findAllByRole('listitem');
    expect(loans.map((loan) => loan.textContent.replace(/\s+/g, ' ').trim())).toEqual([
      `Stille vand – Bo Holm, lånt ${new Date(loanedAt).toLocaleDateString('da-DK')}`,
    ]);
  });

  it('says Ingen aktive lån. when the member has no active loans', async () => {
    const { panel } = await openMember([maja], () => Response.json(details({ activeLoans: [] })));

    expect(await panel.findByText('Ingen aktive lån.')).toBeTruthy();
    expect(panel.queryAllByRole('listitem')).toEqual([]);
  });

  it.each([
    ['a 404 answer', () => Response.json({ error: 'Member not found' }, { status: 404 })],
    ['a 500 answer', () => Response.json({ error: 'Internal server error' }, { status: 500 })],
    ['a failed request', () => Promise.reject(new Error('Network unavailable'))],
  ])('shows an error in the details after %s', async (_case, answer) => {
    const { panel } = await openMember([maja], answer);

    expect((await panel.findByRole('alert')).textContent).toMatch(/kunne ikke hente medlemmet/i);
    expect(panel.queryByRole('link', { name: 'Kontakt' })).toBeNull();
  });

  it('shows the name, e-mail and book titles in the details as text, not as HTML', async () => {
    const name = '<img src=x onerror="window.hacked = true">';
    const evil = member(name, 'user', 'a<b>@example.test');
    const { panel } = await openMember(
      [evil],
      () =>
        Response.json({
          ...evil,
          activeLoans: [{ id: 'l', bookId: 'b', title: '<i>Titel</i>', author: 'X', loanedAt }],
        }),
      name,
    );

    expect(await panel.findByRole('heading', { name })).toBeTruthy();
    expect(panel.getByText('a<b>@example.test')).toBeTruthy();
    expect(
      page.window.document.querySelector(
        '#member-details img, #member-details b, #member-details i',
      ),
    ).toBeNull();
    expect(page.window.hacked).toBeUndefined();
  });
});

describe('changing roles on the administration page', () => {
  const maja = member('Maja Lund', 'user', 'maja.lund@example.test');
  const liv = member('Liv Sørensen', 'admin', 'liv.sorensen@example.test');
  const saveError = /kunne ikke ændre rollen/i;

  // Answers every request the page makes. saveRole answers the PATCH, and me is the signed-in admin.
  function roleFetch({ members = [maja, liv], me = liv, saveRole } = {}) {
    return vi.fn(async (url, options) => {
      if (url === '/api/admin/users') return Response.json(members);
      if (url === '/api/auth/me') return Response.json({ id: me.id, name: me.name, role: 'admin' });
      if (url.endsWith('/role')) return saveRole(url, options);
      const shown = members.find(({ id }) => url.endsWith(encodeURIComponent(id)));
      return Response.json({ ...shown, activeLoans: [] });
    });
  }

  function savedAs(role) {
    return (url, options) =>
      Response.json({ ...maja, role: JSON.parse(options.body).role ?? role });
  }

  async function roleSelect(screen, name = maja.name) {
    const table = within(await screen.findByRole('table'));
    return table.getByRole('combobox', { name: `Rolle for ${name}` });
  }

  function choose(select, role) {
    select.value = role;
    select.dispatchEvent(new page.window.Event('change', { bubbles: true }));
  }

  it('shows a role dropdown with Bruger, Frivillig and Admin and the current role selected', async () => {
    const screen = await openPage(roleFetch());

    const select = await roleSelect(screen);
    expect([...select.options].map(({ value, textContent }) => [value, textContent])).toEqual([
      ['user', 'Bruger'],
      ['volunteer', 'Frivillig'],
      ['admin', 'Admin'],
    ]);
    expect(select.value).toBe('user');
  });

  it('saves a new role and says Rollen er gemt.', async () => {
    const fetchMock = roleFetch({ saveRole: savedAs('volunteer') });
    const screen = await openPage(fetchMock);
    const select = await roleSelect(screen);

    choose(select, 'volunteer');

    expect(await screen.findByText('Rollen er gemt.')).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith('/api/admin/users/Maja%20Lund-id/role', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'volunteer' }),
    });
    expect(select.value).toBe('volunteer');
  });

  it.each([
    ['a 400 answer', () => Response.json({ error: 'Invalid role' }, { status: 400 })],
    [
      'a 409 answer',
      () => Response.json({ error: 'You cannot change your own role' }, { status: 409 }),
    ],
    ['a 500 answer', () => Response.json({ error: 'Internal server error' }, { status: 500 })],
    ['a failed request', () => Promise.reject(new Error('Network unavailable'))],
  ])('puts the old role back and shows an error after %s', async (_case, answer) => {
    const screen = await openPage(roleFetch({ saveRole: answer }));
    const select = await roleSelect(screen);

    choose(select, 'admin');

    expect(await screen.findByText(saveError)).toBeTruthy();
    expect(select.value).toBe('user');
    expect(screen.queryByText('Rollen er gemt.')).toBeNull();
  });

  it('locks the role dropdown of the signed-in admin', async () => {
    const screen = await openPage(roleFetch());
    const own = await roleSelect(screen, liv.name);
    const other = await roleSelect(screen, maja.name);

    await vi.waitFor(() => expect(own.disabled).toBe(true));
    expect(other.disabled).toBe(false);
  });

  it.each([
    ['a 401 answer', () => Response.json({ error: 'Authentication required' }, { status: 401 })],
    ['a failed request', () => Promise.reject(new Error('Network unavailable'))],
  ])('locks no dropdown when the signed-in admin cannot be read after %s', async (_case, me) => {
    const answers = roleFetch();
    const fetchMock = vi.fn((url, options) =>
      url === '/api/auth/me' ? me() : answers(url, options),
    );
    const screen = await openPage(fetchMock);
    const own = await roleSelect(screen, liv.name);

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/auth/me'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(own.disabled).toBe(false);
    expect(screen.queryByText(saveError)).toBeNull();
  });

  it('updates the role in Medlemsdetaljer when the same member is shown', async () => {
    const screen = await openPage(roleFetch({ saveRole: savedAs('admin') }));
    within(await screen.findByRole('table'))
      .getByRole('button', { name: 'Vis detaljer for Maja Lund' })
      .click();
    const panel = within(await screen.findByRole('region', { name: 'Medlemsdetaljer' }));
    expect(await panel.findByText('Bruger')).toBeTruthy();

    choose(await roleSelect(screen), 'admin');

    expect(await panel.findByText('Admin')).toBeTruthy();
  });
});
