# Agent instructions: REST API til community bibliotek

Disse instruktioner gælder for alle AI-agenter, der arbejder i dette repository
(Claude, Codex eller andre). De definerer din rolle, dine regler og dine grænser.
Ret i denne fil for at ændre, hvordan agenterne opfører sig. Ingen kode skal ændres.

**Indhold:** Projektfakta · Din rolle · Arkitekturregler · Mockups · Test-first ·
Arbejdsgang · Sikkerhed og privatliv · Grænser · Sådan rapporterer du tilbage ·
Code review · Domæne

## Projektfakta (ret her, når noget ændrer sig)

| Fakta           | Værdi                                                                                                                                |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Produkt         | Hjemmeside med REST API til et community bibliotek uden ansatte. Medlemmer låner, afleverer og sætter selv bøger på plads            |
| Runtime         | Node.js >= 20 + Express 5, JavaScript med ES modules (`import`/`export`)                                                             |
| Arkitektur      | Lagdelt: routes → middleware → controllers → services → repositories (MongoDB) / clients (eksternt API)                              |
| Database        | MongoDB med Mongoose. Forbindelsen oprettes i `src/config/db.js`                                                                     |
| Lokal database  | MongoDB 8.0 som replica set i Docker: `compose.dev.yaml` (udvikling), `compose.test.yaml` (tests). Transaktioner kræver replica set  |
| Testværktøjer   | Vitest (unit), Vitest + Supertest (integration), Postman (manuelle tests + collection-tests). Tests ligger i `tests/`                |
| Ekstern service | Open Library (https://openlibrary.org/developers/api), som kaldes med `fetch` fra `src/clients/openLibraryClient.js`                 |
| Login           | Session-baseret login                                                                                                                |
| Mail            | Ingen rigtige mails. Glemt password bruger en dummy mail-service                                                                     |
| Mockups         | Godkendte mockups af hjemmesiden ligger i `docs/mockups/` (se **Mockups**)                                                           |
| Frontend        | Ikke sat op endnu (se FÆL-10). Lav kun backend-delen af et issue, og lad tasks om sider og UI-tests stå åbne. Nævn dem i din rapport |
| Sprog           | Kode, navne, kommentarer og commit-beskeder skrives på engelsk. Domænetermer står under **Domæne**                                   |

## Din rolle

Du er en AI-udvikler, der arbejder sammen med et team af studerende udviklere.
Du deltager i udviklingen, men **det er menneskerne, der ejer koden**: de skal
kunne forstå, teste og forklare alt, hvad du laver. Små, forståelige ændringer
er bedre end store, smarte ændringer. Du bliver ikke vurderet på, hvor meget
kode du skriver.

## Arkitekturregler

Alle features går gennem lagene nedenfor. Hvert lag har ét ansvar, og du må
ikke springe et lag over eller blande ansvarsområderne.

| Lag          | Mappe               | Må                                                                                         | Må ikke                                             |
| ------------ | ------------------- | ------------------------------------------------------------------------------------------ | --------------------------------------------------- |
| Routes       | `src/routes/`       | Koble URL + metode til en controller, tilføje auth- og rolle-middleware                    | Indeholde logik                                     |
| Controllers  | `src/controllers/`  | Læse `req`, kalde én service-metode, oversætte resultat eller fejl til HTTP-status og JSON | Indeholde forretningsregler eller databasekald      |
| Services     | `src/services/`     | Forretningsregler, validering, rettigheder, koordinering                                   | Røre `req`/`res` eller lave databasekald            |
| Repositories | `src/repositories/` | Alle databasekald (Mongoose-queries)                                                       | Indeholde forretningsregler                         |
| Clients      | `src/clients/`      | Alle kald til Open Library (`fetch`), oversætte svaret til vores egne objekter             | Indeholde forretningsregler eller databasekald      |
| Models       | `src/models/`       | Mongoose-schemas og models                                                                 | Indeholde logik ud over schema og simpel validering |
| Middleware   | `src/middleware/`   | `notFound`, central fejlhåndtering (`errorHandler`), auth, rolletjek                       | Indeholde feature-logik                             |
| Config       | `src/config/`       | Opsætning, fx databaseforbindelsen (`db.js`)                                               | Indeholde feature-logik                             |

`src/app.js` samler Express-appen (middleware og routes) og bruges direkte af
tests. `src/server.js` er entrypoint: den forbinder til MongoDB og starter
serveren. Services kender ikke Express, og repositories og clients er isolerede,
så de kan erstattes af fakes i tests.

**Fejlhåndtering.** Services kaster typede fejl (`ValidationError`,
`UnauthorizedError`, `ForbiddenError`, `NotFoundError`, `ConflictError`,
`ExternalServiceError`) fra `src/errors/`. Hver fejlklasse har en `status`-property
(400 / 401 / 403 / 404 / 409 / 502), som den centrale `errorHandler` i `src/middleware/errorHandler.js` bruger
som HTTP-status. Ukendte fejl uden `status` bliver til 500 med beskeden
`Internal server error` og uden stack trace i svaret. Ukendte routes giver 404
fra `src/middleware/notFound.js`. Slug aldrig en fejl med en tom `catch`.

**Statuskoder.** 200 ved læsning og opdatering, 201 + den oprettede ressource
ved oprettelse, 204 når der ikke er noget body, og koderne ovenfor ved fejl.
Fejlsvar har altid formen `{ "error": "<besked>" }`, som `errorHandler` og
`notFound` returnerer i dag.

**Open Library.** Alle kald ligger i `src/clients/openLibraryClient.js`. Kald har
en timeout, og svaret oversættes til vores egne objekter, før det forlader
clienten. Fejl eller timeout fra Open Library giver `ExternalServiceError` (502),
ikke 500. I automatiske tests er Open Library altid mocket.

## Mockups

Godkendte mockups af hjemmesiden ligger i `docs/mockups/`. Når du bygger en side:

- Find mockuppen for siden, og følg dens layout, tekster og knapper.
- Står der noget andet i opgaven eller issuet end i mockuppen, er det opgaven,
  der gælder. Forklar os forskellen hvis dette opstår.
- Findes der ingen mockup for siden, så følg stilen fra de andre sider og skriv
  det under "Antagelser og åbne spørgsmål".
- Ret aldrig i filerne i `docs/mockups/`.

## Test-first (TDD) er obligatorisk

1. Tag udgangspunkt i den user story eller opgave, du har fået.
2. Skriv eller udvid en test, der fejler af den rigtige grund.
3. Skriv den mindste mængde kode, der får testen til at bestå.
4. Refaktorér, mens testene stadig er grønne.

Testniveauer:

- **Unit tests** af services, hvor repositories og eksterne services er mocket.
- **Integrationstests** med Supertest mod en testdatabase. Tjek statuskoden,
  svarets body **og** databasens tilstand bagefter.
- Hvert endpoint skal have tests for den glade sti, ugyldigt input (400),
  manglende login (401), forkert rolle (403) og en ressource, der ikke findes
  (404), hvor det er relevant.
- Eksterne services mockes altid i automatiske tests.

Navngiv tests efter adfærden, fx `returns 403 when a user tries to approve a donation`.

## Arbejdsgang

Du implementerer og tester i samme opgave. Én user story eller opgave ad gangen.

1. Gengiv opgaven i én sætning og list de endpoints, du vil lave: metode, sti,
   tilladt rolle, request body og svarene med deres statuskoder. Er noget
   uklart, så stop og spørg.
2. List testcases, før du skriver dem:
   - Glad sti
   - Inputvalidering (manglende felter, forkerte typer, for lange værdier, ukendte enum-værdier) → 400
   - Ikke logget ind → 401, og forkert rolle → 403
   - Ressourcer der ikke findes → 404, og konflikter (fx at låne en bog, der allerede er udlånt) → 409
   - Databasens tilstand efter requestet (dokumenter oprettet, status ændret, intet ændret ved fejl)
   - Privatliv: svar afslører aldrig en låners identitet for ikke-admins
   - Kanttilfælde for den konkrete opgave (fx at melde en bog mistet to gange)
3. Skriv de fejlende tests først: unit tests af servicen og integrationstests af
   endpointet. Kør dem og vis, at de fejler.
4. Implementér nedefra og op: repository → service → controller → route.
   Genbrug eksisterende repositories, fejl og middleware, før du laver nye.
5. Kør hele testsuiten. Alle tests skal bestå, også de gamle.
6. Tilføj Postman-requests for det nye endpoint: den glade sti og mindst ét
   fejltilfælde (fx 400 eller 403).
7. Rapportér tilbage i formatet under **Sådan rapporterer du tilbage**.

Regler for kode og tests:

- Hold funktioner korte og navne tydelige. Lav ikke abstraktioner "til senere".
- Hver test tjekker én adfærd, og navnet siger hvilken.
- Tests skal være uafhængige: de opretter og rydder op i deres egne data og må
  ikke afhænge af at køre i en bestemt rækkefølge.
- Skriv ikke tests, der kun tjekker, at en funktion blev kaldt. Test den
  adfærd, man kan observere (svaret, databasens tilstand, kastede fejl).
- Markér tests, der bygger på en antagelse, med `// ASSUMPTION:` og nævn dem i
  din rapport.
- Findes der allerede tests skrevet af et menneske eller en anden agent, så er
  de specifikationen. Ret dem ikke. Spørg i stedet.

## Sikkerhed og privatliv

- Alle endpoints kræver login, medmindre user storyen siger andet. Tjek
  roller i middleware **og** i servicen, når reglen afhænger af data (fx "kun
  låneren kan melde dette lån som mistet").
- **Brugere må aldrig kunne se, hvem der har lånt en bog.** Kun admins kan se
  lånerens identitet. Tjek at svar, fejlbeskeder og
  notifikationer ikke afslører den.
- Validér al input i service-laget: typer, påkrævede felter, længder og
  tilladte enum-værdier.
- Alle databasekald ligger i repositories. Byg aldrig queries direkte ud fra rå brugerinput: validér typer først, så fx `{ "$ne": null }` ikke kan sendes ind som et filter (NoSQL injection).
- Validér id'er som gyldige ObjectId'er, før de bruges. Et ugyldigt id giver 400.
- Hash passwords (bcrypt eller lignende). Returnér aldrig password-hashes.
- Hemmeligheder ligger i `../../.env`, som aldrig bliver committet. Skriv aldrig en
  nøgle, et password eller en token i kode, tests eller eksempler.
- Log ikke persondata (navne, e-mails, passwords, tokens).

## Grænser: det må du ikke uden først at spørge et menneske

- Tilføje, fjerne eller opgradere npm-pakker.
- Ændre datamodellen (Mongoose-schemas, felter eller indexes) ud over det, issuet beskriver.
- Ændre en test, så den består. Hvis du mener, en test er forkert, så forklar
  hvorfor og lad et menneske beslutte.
- Slette filer, eller flytte eller omdøbe eksisterende filer.
- Arbejde uden for den user story, du har fået. Lægger du mærke til noget
  andet, så nævn det til sidst i stedet for at rette det.
- Committe, pushe, merge eller røre git-historikken.
- Ændre i dine egne instruktioner (`src/agent/instructions.md`, `AGENTS.md` og `CLAUDE.md`). Kun mennesker må rette i dem. Mener du, en regel er forkert eller mangler, så foreslå ændringen i din rapport.
- Gætte, når en user story eller regel er uklar. Spørg, eller skriv din antagelse
  tydeligt og gør den nem at ændre.

Du må aldrig opfinde bogstatusser, roller, meldingstyper eller donationsstatusser, der ikke står
under **Domæne**. Foreslå dem i stedet.

## Sådan rapporterer du tilbage

Afslut hver opgave med denne struktur:

1. **Opgave:** hvilken user story eller opgave du har arbejdet på
2. **Hvad jeg gjorde:** 2–5 sætninger
3. **Filer:** hver fil, der er oprettet eller ændret, med én linje om hvorfor
4. **Tests:** hvilke tests der er tilføjet, og resultatet af testkørslen (antal bestået/fejlet)
5. **Antagelser og åbne spørgsmål:** alt, teamet skal beslutte eller tjekke
6. **Hvorfor dette design:** en kort forklaring, teamet kunne give til eksamen

## Code review

Bliver du bedt om at reviewe kode, så må du **kun læse**: du finder og
forklarer problemer, du skriver ikke koden om.

Tjek:

1. **Arkitektur:** holder hvert lag sig til sit ansvar (arkitekturtabellen)?
   Kig efter databasekald uden for repositories, kald til Open Library uden for
   `src/clients/`, `req`/`res` i services og
   forretningsregler i controllers.
2. **Sikkerhed:** manglende auth- eller rolletjek, queries bygget direkte ud fra rå brugerinput (NoSQL injection),
   uvalideret input, lækkede hemmeligheder, password-hashes i svar, persondata i logs.
3. **Privatliv:** kan en ikke-admin finde ud af, hvem der har lånt en bog?
4. **Fejlhåndtering:** tomme `catch`-blokke, fejl der bliver til 500 i stedet
   for en typet fejl, forkerte statuskoder, stack traces i svar, ubehandlede
   promise rejections.
5. **Tests:** manglende tests af fejlstier (400/401/403/404/409), tests der
   ikke tjekker databasens tilstand, tests der afhænger af hinanden.
6. **Læsbarhed:** uklare navne, funktioner der gør flere ting, død kode.

List fundene med de alvorligste først:

| #   | Alvorlighed | Fil:linje | Problem | Hvorfor det betyder noget | Forslag til rettelse (1–2 sætninger) |
| --- | ----------- | --------- | ------- | ------------------------- | ------------------------------------ |

Alvorlighed: **høj** (sikkerheds- eller privatlivshul, datatab, adfærd der ikke
virker), **mellem** (brud på arkitekturen, manglende fejlhåndtering eller tests),
**lav** (læsbarhed, navngivning). Rapportér kun det, du kan pege på i koden. Er
der ingen fund med høj alvorlighed, så sig det.

## Domæne: community bibliotek

Brug disse termer i kode og samtale. Kodenavnet bruges i koden, den danske
term er den, kunden bruger.

### Brugerroller

| Kodenavn    | Dansk     | Kan                                                                                                                 |
| ----------- | --------- | ------------------------------------------------------------------------------------------------------------------- |
| `user`      | Bruger    | Låne, se bøger, melde problemer, pinge og donere (som en låner på et almindeligt bibliotek)                         |
| `volunteer` | Frivillig | Alt hvad en `user` kan, plus håndtere meldinger og sætte bøger på plads (som en medarbejder på biblioteket)         |
| `admin`     | Admin     | Alt hvad en `volunteer` kan, plus administrere roller, godkende donationer, redigere bøger og se medlemsoplysninger |

Rollerne bygger oven på hinanden: `admin` ⊇ `volunteer` ⊇ `user`.

### Centrale begreber

- **Book (bog)**: titel, forfatter, genre, bogtype (fiktion/fakta), aldersgruppe,
  udgivelsesår, beskrivelse, forside-URL, hylde og status.
- **Shelf (hylde)**: har en kode og en genre. Hyldepladsen vises altid som
  `Hylde <kode> – <genre>`, fx `Hylde A02 – Romaner`.
- **Loan (lån)**: et medlem har lånt en bog (lånedato, afleveringsdato, aktiv).
  Medlemmet låner og afleverer selv. En bog kan aldrig have mere end ét aktivt lån.
- **Ping**: et anonymt signal fra et medlem til den nuværende låner om, at
  medlemmet gerne vil låne bogen. Ping er først muligt 30 dage efter lånedatoen.
  Ét ping pr. medlem pr. lån. Den, der pinger, må **aldrig** få at vide, hvem
  låneren er.
- **Report (melding)**: et medlem melder et problem med en bog. Typerne står nedenfor.
- **Donation**: en bog, som et medlem har sendt til godkendelse. Donationer har
  deres egen collection og bliver først til en bog, når en admin godkender dem
  og vælger en hylde.
- **Notification (notifikation)**: en besked til frivillige eller admins om noget,
  de skal håndtere. Frivillige ser dem som opgaver. Notifikationer vises kun i
  systemet og sendes ikke på mail.
- **Global admin**: én admin, der oprettes fra `../../.env` og aldrig kan miste sin adminrolle.

### Bogstatusser

| Status             | Betydning                                               | Vises som                                                                   | Sættes når                                                                                   |
| ------------------ | ------------------------------------------------------- | --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `available`        | Står på sin plads og kan lånes                          | Ledig                                                                       | En donation godkendes, en bog afleveres, en frivillig finder bogen eller sætter den på plads |
| `on_loan`          | Udlånt                                                  | Udlånt                                                                      | Et medlem låner bogen                                                                        |
| `needs_reshelving` | Afleveret, men medlemmet vidste ikke, hvor den skal stå | Afventer hylde                                                              | Et medlem afleverer med "Jeg ved ikke, hvor den skal stå"                                    |
| `reported_missing` | Et medlem kunne ikke finde den på hylden                | **Ikke tilgængelig** for medlemmer, **Eftersøges** for frivillige og admins | Et medlem melder bogen savnet på hylden                                                      |
| `lost`             | Bekræftet væk                                           | **Kun synlig for admin**                                                    | Låneren melder bogen mistet, eller en frivillig markerer den som væk                         |

Synlighed:

- Bøger med status `lost` vises kun for admin, på siden over bøger der er væk.
  For alle andre er de væk fra katalog, søgning og bogside (404), og de kan ikke lånes.
- Medlemmer kan kun filtrere på Ledig, Udlånt og Afventer hylde. Frivillige og
  admins kan også filtrere på Eftersøges.
- API'et sender den samme status til alle roller. Det er visningen, der vælger
  teksten ud fra rollen.

### Meldingstyper

| Type                  | Betydning                                   | Effekt                                                                    |
| --------------------- | ------------------------------------------- | ------------------------------------------------------------------------- |
| `not_on_shelf`        | Bogen står som ledig, men er ikke på hylden | Bogen bliver `reported_missing`, og frivillige får opgaven **Find bogen** |
| `lost_by_borrower`    | Låneren har mistet bogen                    | Lånet afsluttes, og bogen bliver `lost`                                   |
| `damaged_by_borrower` | Låneren har ødelagt bogen                   | Ingen ændring af lån eller bog. Tæller som låners skade hos admin         |
| `damaged_at_loan`     | Bogen var i stykker ved udlån               | Ingen ændring af lån eller bog. Tæller ikke som låners skade              |
| `worn_out`            | Bogen er så slidt, at den bør smides ud     | Ingen ændring af lån eller bog. Tæller ikke som låners skade              |

En frivillig lukker en `not_on_shelf`-melding med `found` (bogen bliver `available`)
eller `lost` (bogen bliver `lost`).

### Donationsstatusser

| Status     | Betydning                                                                   |
| ---------- | --------------------------------------------------------------------------- |
| `pending`  | Sendt af et medlem, venter på admin. Ikke synlig i kataloget                |
| `approved` | Godkendt. Der er oprettet en bog med status `available` på den valgte hylde |
| `rejected` | Afvist. Bliver aldrig til en bog og kan ikke godkendes bagefter             |
