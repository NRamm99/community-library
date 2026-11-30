import session from 'express-session';
import MongoStore from 'connect-mongo';

export const sessionCookieName = 'library.sid';
const lifetime = 8 * 60 * 60 * 1000;

export function sessionCookieOptions(secure) {
  return { httpOnly: true, sameSite: 'lax', path: '/', secure };
}

export function createSessionMiddleware(connection, secret, secure) {
  return session({
    name: sessionCookieName,
    secret,
    store: MongoStore.create({
      client: connection.getClient(),
      dbName: connection.name,
      collectionName: 'sessions',
      ttl: lifetime / 1000,
    }),
    resave: false,
    saveUninitialized: false,
    cookie: { ...sessionCookieOptions(secure), maxAge: lifetime },
  });
}
