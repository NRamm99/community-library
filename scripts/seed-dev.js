// Fills a LOCAL development database with test data, so the site can be tried by hand.
// Run with: npm run seed:dev
// Passwords come from SEED_PASSWORD in .env. If it is not set, a random one is printed once.
import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import { connectMongo } from '../src/config/db.js';
import { create as createBook } from '../src/repositories/bookRepository.js';
import { create as createDonation } from '../src/repositories/donationRepository.js';
import { create as createLoan } from '../src/repositories/loanRepository.js';
import { findByCode } from '../src/repositories/shelfRepository.js';
import { create as createUser, findByEmail } from '../src/repositories/userRepository.js';
import { hashPassword } from '../src/security/passwordHash.js';
import { borrowBook, returnLoan } from '../src/services/loanService.js';
import { notifyDonation } from '../src/services/notificationService.js';
import { reportMissingBook } from '../src/services/reportService.js';
import { seedDefaultShelves } from '../src/services/shelfSeedService.js';

const day = 24 * 60 * 60 * 1000;
const users = [
  { name: 'Seed Admin', email: 'admin@seed.test', role: 'admin' },
  { name: 'Seed Frivillig', email: 'frivillig@seed.test', role: 'volunteer' },
  { name: 'Seed Medlem Maja', email: 'maja@seed.test', role: 'user' },
  { name: 'Seed Medlem Noah', email: 'noah@seed.test', role: 'user' },
];

// shelf is the shelf code. status 'on_loan', 'needs_reshelving' and 'reported_missing' are
// reached through the real flows below, so the notifications are created the normal way.
const books = [
  ['Havet imellem os', 'Alma Beck', 'Roman', 'fiction', 'Voksne', 2023, 'A02', 'available'],
  ['Stille vand', 'Bo Holm', 'Roman', 'fiction', 'Voksne', 2020, 'A02', 'on_loan-old'],
  ['Natten før stormen', 'Karen Vestergaard', 'Roman', 'fiction', 'Unge', 2021, 'A03', 'available'],
  ['Skyggen i kælderen', 'Jens Lund', 'Krimi', 'fiction', 'Voksne', 2019, 'A04', 'on_loan-new'],
  ['Mordet på Strandvejen', 'Hanne Roed', 'Krimi', 'fiction', 'Voksne', 2022, 'A04', 'available'],
  ['Danmarks fugle', 'Mikkel Dam', 'Natur', 'nonfiction', 'Voksne', 2018, 'B01', 'available'],
  [
    'Skovens hemmeligheder',
    'Ida Brandt',
    'Natur',
    'nonfiction',
    'Børn',
    2020,
    'B01',
    'needs_reshelving',
  ],
  ['Fra frø til fællesskab', 'Noah Ry', 'Mad', 'nonfiction', 'Voksne', 2024, 'C02', 'available'],
  ['Brød med surdej', 'Lise Aaby', 'Mad', 'nonfiction', 'Voksne', 2021, 'C02', 'reported_missing'],
  ['Bamse og den store sky', 'Tina Skov', 'Billedbog', 'fiction', 'Børn', 2022, 'D01', 'available'],
  ['Lille Ulrik på eventyr', 'Tina Skov', 'Billedbog', 'fiction', 'Børn', 2023, 'D01', 'available'],
  ['Den forsvundne bog', 'Ukendt', 'Roman', 'fiction', 'Voksne', 2015, 'A02', 'lost'],
];

const donations = [
  ['Brev til en ø', 'Iben Vang', 'Roman', 'fiction', 'Voksne', 2023],
  ['Insekternes verden', 'Peter Mørk', 'Natur', 'nonfiction', 'Børn', 2019],
  ['Hygge i køkkenet', 'Sofie Bang', 'Mad', 'nonfiction', 'Voksne', 2022],
];

function assertLocalDatabase(uri) {
  const host = new URL(uri).hostname;
  if (!['localhost', '127.0.0.1', '[::1]', '::1'].includes(host)) {
    throw new Error(`Refusing to seed ${host}: only a local database may be seeded`);
  }
}

const uri = process.env.MONGODB_URI;
if (!uri) throw new Error('MONGODB_URI is not set');
assertLocalDatabase(uri);
const connection = await connectMongo(uri);

try {
  // Borrowing, returning and reporting use transactions, which need a replica set.
  const { setName } = await connection.db.admin().command({ hello: 1 });
  if (!setName) {
    throw new Error(
      'The database is not a replica set, so loans cannot work. Start the Docker database ' +
        '(docker compose -f compose.dev.yaml up -d --wait) and point MONGODB_URI at it. ' +
        'See README.md.',
    );
  }
  if (await findByEmail(users[0].email)) {
    console.log('The database is already seeded (admin@seed.test exists). Nothing changed.');
  } else {
    const password = process.env.SEED_PASSWORD?.trim() || randomBytes(9).toString('base64url');
    const passwordHash = await hashPassword(password);
    await seedDefaultShelves();

    const created = {};
    for (const user of users) created[user.email] = await createUser({ ...user, passwordHash });
    const [maja, noah] = [created['maja@seed.test'], created['noah@seed.test']];

    const stored = {};
    for (const [title, author, genre, type, ageGroup, year, code, status] of books) {
      const shelf = await findByCode(code);
      const startsAvailable = ['available', 'needs_reshelving', 'reported_missing'].includes(
        status,
      );
      stored[title] = await createBook({
        title,
        author,
        genre,
        type,
        ageGroup,
        publicationYear: year,
        description: `Testbog til udvikling: ${title}.`,
        shelfId: shelf._id,
        status: startsAvailable ? 'available' : status.startsWith('on_loan') ? 'on_loan' : status,
      });
    }
    const bookWith = (status) => stored[books.find((book) => book[7] === status)[0]];

    // An old loan lets Noah try the anonymous ping, which opens after 30 days.
    await createLoan({
      book: bookWith('on_loan-old')._id,
      borrower: maja._id,
      loanedAt: new Date(Date.now() - 35 * day),
    });
    await createLoan({
      book: bookWith('on_loan-new')._id,
      borrower: noah._id,
      loanedAt: new Date(Date.now() - 2 * day),
    });

    // Returned with "I don't know where it belongs": creates the Sæt på plads task.
    const reshelve = bookWith('needs_reshelving');
    const loan = await borrowBook({
      bookId: reshelve._id.toString(),
      userId: noah._id,
      role: 'user',
    });
    await returnLoan({ loanId: loan.id, userId: noah._id, placement: 'unknown' });

    // Reported missing: creates the Find bogen task.
    await reportMissingBook({
      bookId: bookWith('reported_missing')._id.toString(),
      userId: maja._id,
      type: 'not_on_shelf',
      role: 'user',
    });

    for (const [title, author, genre, type, ageGroup, publicationYear] of donations) {
      const donation = await createDonation({
        title,
        author,
        genre,
        type,
        ageGroup,
        publicationYear,
        donor: maja._id,
      });
      await notifyDonation({ id: donation._id.toString(), title });
    }

    console.log(
      `Seeded ${users.length} users, ${books.length} books and ${donations.length} donations.`,
    );
    console.log(`Log in with any of: ${users.map(({ email }) => email).join(', ')}`);
    console.log(
      process.env.SEED_PASSWORD?.trim()
        ? 'Password: the value of SEED_PASSWORD in .env'
        : `Password (shown once): ${password}`,
    );
  }
} finally {
  await connection.close();
}
