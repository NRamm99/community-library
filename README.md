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
cp .env.example .env   # udfyld MONGODB_URI og SESSION_SECRET
npm run dev
```

Tjek at serveren kører: `GET http://localhost:3000/api/health`

### Lokal database i Docker

Udlån (`POST /api/books/:bookId/loans`) bruger en transaktion, og MongoDB tillader kun transaktioner på et replica set. Kør derfor udviklingsdatabasen i Docker, hvor den starter som replica set af sig selv:

```bash
docker compose -f compose.dev.yaml up -d --wait
```

Sæt `MONGODB_URI=mongodb://127.0.0.1:27019/community-library?replicaSet=library-dev&directConnection=true` i `.env`. Data gemmes i et Docker-volume og overlever genstart. Stop databasen med `docker compose -f compose.dev.yaml down`. Tilføj `-v` for at slette alle data og starte forfra.

## Standardhylder

Ved opstart tilføjer serveren de seks hylder med fast kode og genre fra mockupperne. Hyldekoden identificerer hylden, så genstart genbruger de hylder, der allerede findes.

`bookRepository` gemmer hyldens ID som `shelfId`. Ved opslag følger hyldens kode og genre med i feltet `shelf`. For en bog uden hylde er feltet `null`.

## Global admin

Udfyld `GLOBAL_ADMIN_NAME`, `GLOBAL_ADMIN_EMAIL` og `GLOBAL_ADMIN_PASSWORD` i `.env` for at oprette den globale admin. Kør `npm run dev` eller `npm start`. Serveren opretter kontoen efter forbindelsen til MongoDB og gemmer kun en hash af adgangskoden.

Lad alle tre felter stå tomme, hvis du vil starte serveren uden at oprette en admin. Delvis konfiguration giver en fejl ved opstart. Senere opstarter genbruger den eksisterende globale admin med dens gemte oplysninger.

## Login og Postman

Sæt `SESSION_SECRET` i `.env` til en tilfældig hemmelighed med mindst 32 bytes entropi. Du kan generere den med `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`. Alle serverinstanser skal bruge samme hemmelighed og MongoDB-database.

I produktion (`NODE_ENV=production`) kræver session-cookien HTTPS. Ved TLS-terminering i én betroet reverse proxy sættes `TRUST_PROXY=1`. Begræns adgangen til appen, så al trafik kommer gennem den proxy, og lad proxyen overskrive `X-Forwarded-Proto`.

Importér [Auth API-collectionen](postman/auth.postman_collection.json) i Postman. Sæt `baseUrl` til din lokale server og udfyld `authEmail`, `authPassword` og `wrongPassword` lokalt. Brug en konto fra testmiljøet, fx den seedede admin. Kør login-requests i deres viste rækkefølge med cookie-jar aktiveret, så den samme session bruges frem til logout.

### Nulstilling af password i udvikling

Brug en dedikeret lokal testkonto. Sæt `NODE_ENV=development` og `DEV_MAILBOX=1` for at aktivere dummy-mailboksen på `http://127.0.0.1:3001/dev/mail/latest`. Hvis du ændrer `DEV_MAILBOX_PORT`, skal du også ændre `devMailboxUrl` i Postman. Mailboksen gemmer kun den seneste mail i hukommelsen. `PASSWORD_RESET_ORIGIN` styrer, hvor nulstillingslinket peger hen, og har som standard samme port som API'et på localhost.

Kør requests i mappen **Password reset (local development)** enkeltvis i rækkefølge. Udfyld `resetEmail`, `unknownResetEmail` og `resetNewPassword` lokalt. Efter **Read latest dummy mail** kopierer du værdien efter `#token=` til den lokale variabel `resetToken`. Nulstilling ændrer testkontoens password og gør dens aktive sessioner ugyldige. Ryd den lokale `resetToken` efter testen.

## Redigering af bøger (ADM-13)

Admins kan åbne **Administration → Bogsamling**, vælge **Redigér** på en bog og
gemme ændringer i titel, forfatter, genre, bogtype, aldersgruppe, udgivelsesår og
beskrivelse. Kun ændrede felter sendes til API'et. Status, hylde og aktive lån
bevares; redigering af forsidebilledet hører til ADM-14.

`GET /api/admin/books` henter bogsamlingen, og `PATCH /api/admin/books/:bookId`
opdaterer de angivne felter. Begge endpoints kræver en adminsession. Ukendte
eller beskyttede felter afvises med 400, og en ukendt bog giver 404.

Importér [Admin Books-collectionen](postman/admin-books.postman_collection.json)
i Postman. Log først ind med Auth-collectionen og behold cookie-jar aktiveret.
Udfyld `bookId` og `updatedTitle` med lokale testdata, og kør collectionen i én
samlet kørsel med **Collection Runner**, så kontrol af uændrede felter kan genbruge
data fra den første request.
Den gyldige opdatering ændrer testbogens titel. Collectionen kontrollerer også
manglende login, ugyldige og beskyttede felter samt en ukendt bog.

## Scripts

- `npm run dev` – start med watch
- `npm start` – start server
- `npm test` – kør tests
- `npm run test:ui` – kør kun UI-testene (kræver hverken MongoDB eller Open Library)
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
public/          # statiske sider (HTML, CSS, JS), som Express serverer
tests/
  ui/            # UI-tests af siderne
docs/
```

## Beslutninger

### Frontend: statiske HTML-, CSS- og JavaScript-filer

Siderne ligger som almindelige filer i `public/`, og Express serverer dem med `express.static`. Det kræver ingen nye runtime-pakker og intet build-trin, så alle i teamet kan læse og forklare hver fil. Siderne henter data fra vores eget REST API.

### UI-tests: Vitest med jsdom og Testing Library

UI-testene henter en side fra appen med Supertest, læser HTML'en med `jsdom` og finder elementer med `@testing-library/dom`, ligesom en bruger ville finde dem (rolle og tekst). De kører i Vitest, som vi allerede bruger, og kræver hverken en browser, MongoDB eller Open Library. De tester ikke CSS eller layout i en rigtig browser.

### Navn: Bogreolen

Siden hedder "Bogreolen". Mockupperne i `docs/mockups/` viser navnet "Hylden", men opgaven har forrang.
