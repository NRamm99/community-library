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

const globalAdmin = {
  id: 'global-id',
  name: 'Global Admin',
  email: 'global@example.test',
  role: 'admin',
  isGlobalAdmin: true,
};
const otherAdmin = {
  id: 'admin-id',
  name: 'Anna Admin',
  email: 'anna@example.test',
  role: 'admin',
  isGlobalAdmin: false,
};
const maja = {
  id: 'maja-id',
  name: 'Maja Lund',
  email: 'maja@example.test',
  role: 'user',
  isGlobalAdmin: false,
};

async function openPage(me) {
  page = new JSDOM(administrationView, {
    url: 'http://localhost/api/admin/administration',
    runScripts: 'outside-only',
  });
  page.window.fetch = vi.fn(async (url) => {
    if (url === '/api/admin/users') return Response.json([globalAdmin, otherAdmin, maja]);
    if (url === '/api/auth/me') return Response.json({ id: me.id, name: me.name, role: 'admin' });
    throw new Error(`Unexpected request to ${url}`);
  });
  const { text } = await request(app).get('/administration.js').expect(200);
  page.window.eval(text);
  const screen = within(page.window.document.body);
  const table = within(await screen.findByRole('table'));
  return (name) => table.getByRole('combobox', { name: `Rolle for ${name}` });
}

afterEach(() => page?.window.close());

describe('role dropdown of the global admin', () => {
  it('is locked with an explanation while other members stay editable', async () => {
    const select = await openPage(otherAdmin);

    await vi.waitFor(() => expect(select(globalAdmin.name).disabled).toBe(true));
    expect(select(globalAdmin.name).title).toBe('Den globale admin kan ikke ændre rolle');
    expect(select(globalAdmin.name).value).toBe('admin');
    expect(select(maja.name).disabled).toBe(false);
  });

  it('locks only the global admin and the signed-in admin', async () => {
    const select = await openPage(otherAdmin);

    await vi.waitFor(() => expect(select(otherAdmin.name).disabled).toBe(true));
    expect(select(globalAdmin.name).disabled).toBe(true);
    expect(select(maja.name).disabled).toBe(false);
  });

  it('locks the dropdown of the global admin when they are the signed-in admin', async () => {
    const select = await openPage(globalAdmin);

    await vi.waitFor(() => expect(select(globalAdmin.name).disabled).toBe(true));
    expect(select(globalAdmin.name).title).toBe('Den globale admin kan ikke ændre rolle');
  });
});
