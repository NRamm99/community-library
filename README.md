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

## Kør tests med MongoDB

Brug fx Node.js 24, som den låste version af Vitest understøtter. Start MongoDB-testdatabasen med Docker Compose, kør testene, og stop containeren bagefter.

```bash
docker compose -f compose.test.yaml up -d --wait
npm test
docker compose -f compose.test.yaml down
```

Testdatabasen kører som replica set på `127.0.0.1:27018`. Kald `useTestDatabase()` i en integrationstestsuite for at koble appens Mongoose-modeller til en unik database. Hjælperen i `tests/helpers/testDatabase.js` tømmer samlingerne mellem tests og fjerner testdatabasen efter suiten.

Bruger du et andet replica set til tests, kan du sætte `MONGODB_TEST_URI` i din shell eller i `.env`. Testene læser forbindelsen til testdatabasen via den variabel eller bruger den lokale Docker-instans som standard.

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
  models/        # Mongoose-schemas og modeller
  errors/        # typede fejl til den centrale fejlbehandling
  config/        # db-forbindelse m.m.
  app.js         # Express-app
  server.js      # entrypoint
tests/
docs/
```
