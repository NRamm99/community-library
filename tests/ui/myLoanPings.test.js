import { within } from '@testing-library/dom';
import { JSDOM } from 'jsdom';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import app from '../../src/app.js';

let page;

function loan(id, title, pingCount) {
  return {
    id,
    bookId: `${id}-book`,
    title,
    author: 'Lea Nørgaard',
    coverUrl: null,
    loanedAt: '2026-10-29T10:00:00.000Z',
    shelf: { code: 'A04', genre: 'Romaner' },
    pingCount,
  };
}

async function openMyLoansPage(loans) {
  const response = await request(app).get('/mine-laan').expect(200);
  page = new JSDOM(response.text, {
    url: 'http://localhost/mine-laan',
    runScripts: 'outside-only',
  });
  page.window.fetch = vi.fn(async (url) => {
    if (url === '/api/me/loans') return Response.json(loans);
    if (url === '/api/auth/me') return Response.json({ id: 'member-1', name: 'Maja Lund' });
    throw new Error(`Unexpected request to ${url}`);
  });
  const { text } = await request(app).get('/mine-laan.js').expect(200);
  page.window.eval(text);
  return within(page.window.document.body);
}

async function bookCell(screen, title) {
  const link = await screen.findByRole('link', { name: title });
  return within(link.closest('td'));
}

afterEach(() => page?.window.close());

describe('pings on the my loans page', () => {
  it('says 1 medlem venter under the book that one member has pinged', async () => {
    const screen = await openMyLoansPage([loan('one', 'Natten har øjne', 1)]);

    expect((await bookCell(screen, 'Natten har øjne')).getByText('1 medlem venter')).toBeTruthy();
  });

  it('says 3 medlemmer venter when three members have pinged', async () => {
    const screen = await openMyLoansPage([loan('three', 'Stille vand', 3)]);

    expect((await bookCell(screen, 'Stille vand')).getByText('3 medlemmer venter')).toBeTruthy();
  });

  it('keeps the waiting text apart from the author for screen readers', async () => {
    const screen = await openMyLoansPage([loan('one', 'Natten har øjne', 1)]);

    const link = await screen.findByRole('link', { name: 'Natten har øjne' });
    expect(link.closest('td').textContent.replace(/\s+/g, ' ').trim()).toBe(
      'Natten har øjne Lea Nørgaard 1 medlem venter',
    );
  });

  it('shows nothing about waiting members for a loan without pings', async () => {
    const screen = await openMyLoansPage([loan('none', 'Månen over Møllegade', 0)]);

    const cell = await bookCell(screen, 'Månen over Møllegade');
    expect(cell.queryByText(/venter/)).toBeNull();
  });
});
