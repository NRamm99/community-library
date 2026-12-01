import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { createDummyMailer } from '../src/services/dummyMailer.js';
import { startDevMailbox } from '../src/config/devMailbox.js';

describe('dev mailbox listener', () => {
  let server;

  afterEach(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    server = undefined;
  });

  it.each([
    { NODE_ENV: 'development' },
    { NODE_ENV: 'production', DEV_MAILBOX: '1' },
    { DEV_MAILBOX: '1' },
  ])('does not start without explicit development opt-in (%j)', async (env) => {
    expect(await startDevMailbox({ env, mailer: createDummyMailer() })).toBeUndefined();
  });

  it('serves the latest message on loopback with an exact Host and no caching', async () => {
    const mailer = createDummyMailer();
    server = await startDevMailbox({
      env: { NODE_ENV: 'development', DEV_MAILBOX: '1', DEV_MAILBOX_PORT: '0' },
      mailer,
    });
    const { address, port } = server.address();
    expect(address).toBe('127.0.0.1');
    const client = request(`http://${address}:${port}`);
    await client.get('/dev/mail/latest').expect('Cache-Control', 'no-store').expect(404);
    const first = {
      to: 'first@example.test',
      resetUrl: 'https://library.example.test/reset-password',
    };
    const latest = { ...first, to: 'latest@example.test' };
    mailer.send(first);
    mailer.send(latest);
    await client.get('/dev/mail/latest').expect('Cache-Control', 'no-store').expect(200, latest);
    await client.get('/dev/mail/latest').set('Host', 'untrusted.example.test').expect(404);
  });
});
