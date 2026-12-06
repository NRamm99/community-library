import { fileURLToPath } from 'node:url';
import { changeMemberRole, getMemberDetails, listMembers } from '../services/memberService.js';
import { listAdminBooks, updateBook } from '../services/adminBookService.js';
import { getDonationDetails, listPendingDonations } from '../services/donationService.js';

const administrationView = fileURLToPath(new URL('../views/administration.html', import.meta.url));

export function checkAdminAccess(_req, res) {
  res.json({ status: 'ok' });
}

export function showAdministration(_req, res) {
  res.set('Cache-Control', 'no-store').sendFile(administrationView);
}

export async function listUsers(_req, res) {
  const members = await listMembers();
  res.set('Cache-Control', 'no-store').status(200).json(members);
}

export async function showUser(req, res) {
  const member = await getMemberDetails(req.params.userId);
  res.set('Cache-Control', 'no-store').status(200).json(member);
}

export async function listDonations(_req, res) {
  const donations = await listPendingDonations();
  res.set('Cache-Control', 'no-store').status(200).json(donations);
}

export async function showDonation(req, res) {
  const donation = await getDonationDetails(req.params.donationId);
  res.set('Cache-Control', 'no-store').status(200).json(donation);
}

export async function listBooks(_req, res) {
  const books = await listAdminBooks();
  res.set('Cache-Control', 'no-store').status(200).json(books);
}

export async function editBook(req, res) {
  const book = await updateBook({ bookId: req.params.bookId, input: req.body });
  res.set('Cache-Control', 'no-store').status(200).json(book);
}

export async function changeRole(req, res) {
  const member = await changeMemberRole({
    userId: req.params.userId,
    role: req.body?.role,
    actorId: req.user.id,
  });
  res.set('Cache-Control', 'no-store').status(200).json(member);
}
