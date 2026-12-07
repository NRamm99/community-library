import { randomBytes, randomUUID } from 'node:crypto';
import { fireEvent, within } from '@testing-library/dom';
import { JSDOM } from 'jsdom';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { create as createUser, findById } from '../src/repositories/userRepository.js';
import { hashPassword } from '../src/security/passwordHash.js';
import { useTestDatabase } from './helpers/testDatabase.js';

const adminPath = '/api/admin';
const administrationPath = `${adminPath}/administration`;
const unknownAdminPath = `${adminPath}/unknown`;
const authenticationRequired = { error: 'Authentication required' };
const insufficientPermissions = { error: 'Insufficient permissions' };

describe('admin routes', () => {
  const getConnection = useTestDatabase();
  const password = randomUUID();
  let app;
  let passwordHash;

  beforeAll(async () => {
    app = createApp({
      connection: getConnection(),
      sessionSecret: randomBytes(32).toString('hex'),
    });
    passwordHash = await hashPassword(password);
  });

  async function signIn(role) {
    const email = `${randomUUID()}@example.test`;
    const member = await createUser({ email, passwordHash, role, name: 'Test Member' });
    const agent = request.agent(app);
    await agent.post('/api/auth/login').send({ email, password }).expect(200);
    return { agent, member };
  }

  it('returns 200 for an admin', async () => {
    const { agent, member } = await signIn('admin');

    await agent.get(adminPath).expect(200, { status: 'ok' });
    expect((await findById(member._id)).role).toBe('admin');
  });

  it.each(['user', 'volunteer'])('returns 403 for a %s', async (role) => {
    const { agent, member } = await signIn(role);

    await agent.get(adminPath).expect(403, insufficientPermissions);
    expect((await findById(member._id)).role).toBe(role);
  });

  it('returns 401 without a session', async () => {
    await request(app).get(adminPath).expect(401, authenticationRequired);
    expect(await getConnection().db.collection('sessions').countDocuments()).toBe(0);
  });

  it('requires login even for an unknown admin path', async () => {
    await request(app).get(unknownAdminPath).expect(401, authenticationRequired);
  });

  it.each(['user', 'volunteer'])('rejects a %s on an unknown admin path', async (role) => {
    const { agent } = await signIn(role);

    await agent.get(unknownAdminPath).expect(403, insufficientPermissions);
  });

  it('returns 404 to an admin on an unknown admin path', async () => {
    const { agent } = await signIn('admin');

    await agent.get(unknownAdminPath).expect(404, { error: 'Not found' });
  });

  it('still lets an admin access the member catalog', async () => {
    const { agent } = await signIn('admin');

    await agent.get('/api/books').expect(200, []);
  });

  describe('administration page', () => {
    it('serves the heading and six tabs in order to an admin', async () => {
      const { agent } = await signIn('admin');
      const { text } = await agent
        .get(administrationPath)
        .expect(200)
        .expect('Content-Type', /text\/html/)
        .expect('Cache-Control', 'no-store');
      const { window } = new JSDOM(text);

      const main = within(within(window.document.body).getByRole('main'));
      expect(main.getByRole('heading', { level: 1 }).textContent).toBe('Administration');
      expect(main.getAllByRole('button').map((button) => button.textContent)).toEqual([
        'Donationer',
        'Udlån',
        'Medlemmer',
        'Forsvundne',
        'Hændelser',
        'Bogsamling',
      ]);
      expect(main.getByRole('button', { pressed: true }).textContent).toBe('Medlemmer');
    });

    it('changes the selected tab without changing the URL', async () => {
      const { agent } = await signIn('admin');
      const { text } = await agent.get(administrationPath).expect(200);
      const url = `http://localhost${administrationPath}`;
      const { window } = new JSDOM(text, { url, runScripts: 'dangerously' });
      const page = within(window.document.body);

      // The header has its own buttons (search, log out), so only the tab group is checked.
      const tabs = within(page.getByRole('group', { name: 'Administrationsfaner' }));
      for (const button of tabs.getAllByRole('button')) {
        fireEvent.click(button);
        expect(tabs.getByRole('button', { pressed: true })).toBe(button);
        expect(window.location.href).toBe(url);
      }
    });

    it('requires a session to serve the administration page', async () => {
      await request(app).get(administrationPath).expect(401, authenticationRequired);
    });

    it.each(['user', 'volunteer'])('forbids a %s from viewing the page', async (role) => {
      const { agent, member } = await signIn(role);

      await agent.get(administrationPath).expect(403, insufficientPermissions);
      expect((await findById(member._id)).role).toBe(role);
    });

    it('does not expose the administration view as a public file', async () => {
      await request(app).get('/administration.html').expect(404, { error: 'Not found' });
    });
  });
});
