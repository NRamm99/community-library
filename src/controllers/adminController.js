import { fileURLToPath } from 'node:url';
import { changeMemberRole, getMemberDetails, listMembers } from '../services/memberService.js';
import { listAdminBooks, listLostBooks, updateBook } from '../services/adminBookService.js';
import { listIncidents, listMemberIncidents } from '../services/adminReportService.js';
import { getAdminLoan, listAdminLoans, listFollowUpLoans } from '../services/adminLoanService.js';
import {
  approveDonation,
  editDonation,
  getDonationDetails,
  listPendingDonations,
  rejectDonation,
} from '../services/donationService.js';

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

export async function listMemberReports(req, res) {
  const incidents = await listMemberIncidents({
    userId: req.params.userId,
    type: req.query.type,
  });
  res.set('Cache-Control', 'no-store').status(200).json(incidents);
}

export async function listReports(req, res) {
  const incidents = await listIncidents({ type: req.query.type });
  res.set('Cache-Control', 'no-store').status(200).json(incidents);
}

export async function listDonations(_req, res) {
  const donations = await listPendingDonations();
  res.set('Cache-Control', 'no-store').status(200).json(donations);
}

export async function showDonation(req, res) {
  const donation = await getDonationDetails(req.params.donationId);
  res.set('Cache-Control', 'no-store').status(200).json(donation);
}

export async function updateDonation(req, res) {
  const donation = await editDonation({ donationId: req.params.donationId, input: req.body });
  res.set('Cache-Control', 'no-store').status(200).json(donation);
}

export async function approvePendingDonation(req, res) {
  const donation = await approveDonation({ donationId: req.params.donationId, input: req.body });
  res.set('Cache-Control', 'no-store').status(200).json(donation);
}

export async function rejectPendingDonation(req, res) {
  const donation = await rejectDonation({ donationId: req.params.donationId });
  res.set('Cache-Control', 'no-store').status(200).json(donation);
}

export async function listLoans(_req, res) {
  const loans = await listAdminLoans();
  res.set('Cache-Control', 'no-store').status(200).json(loans);
}

export async function listLoansForFollowUp(req, res) {
  const loans = await listFollowUpLoans(req.query.minDays);
  res.set('Cache-Control', 'no-store').status(200).json(loans);
}

export async function showLoan(req, res) {
  const loan = await getAdminLoan(req.params.loanId);
  res.set('Cache-Control', 'no-store').status(200).json(loan);
}

export async function listBooks(_req, res) {
  const books = await listAdminBooks();
  res.set('Cache-Control', 'no-store').status(200).json(books);
}

export async function listLost(_req, res) {
  const books = await listLostBooks();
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
