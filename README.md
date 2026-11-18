# Community Library

Eksamensprojekt: et bibliotek hvor et community kan dele og låne bøger.

## Tech stack

| Område      | Valg                    |
| ----------- | ----------------------- |
| Sprog       | JavaScript (ES modules) |
| Runtime     | Node.js >= 20           |
| Framework   | Express                 |
| Database    | MongoDB (Mongoose)      |
| Test        | Vitest + Supertest      |
| Lint/format | ESLint + Prettier       |

## Kom i gang

```bash
npm install
cp .env.example .env   # udfyld MONGODB_URI
npm run dev
```

Tjek at serveren kører: `GET http://localhost:3000/api/health`

## Scripts

- `npm run dev` – start med watch
- `npm start` – start server
- `npm test` – kør tests
- `npm run lint` / `npm run format` – lint og formatér

## Arbejdsmetode: XP + TDD

Vi arbejder efter Extreme Programming: test først (red-green-refactor), små iterationer og hyppige commits, simpelt design, løbende refactoring, pair programming og kontinuerlig integration. Et issue er færdigt når tests består og koden er integreret på `main`.

## Arkitektur: lagdelt (layered)

Forespørgsler flyder `routes -> middleware -> controllers -> services -> repositories / clients`. Services kender ikke Express; repositories (MongoDB) og clients (eksternt bog-API) er isolerede, så de kan erstattes af fakes i tests.

```
src/
  routes/        # Express-routes
  middleware/    # notFound, errorHandler, validering, logging
  controllers/   # HTTP ind/ud
  services/      # forretningslogik
  repositories/  # MongoDB-adgang
  clients/       # eksternt bog-API (fetch)
  config/        # db-forbindelse m.m.
  app.js         # Express-app
  server.js      # entrypoint
tests/
docs/
```
