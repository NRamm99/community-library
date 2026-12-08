import { reportLoanProblem, reportMissingBook, resolveReport } from '../services/reportService.js';

export async function resolveBookReport(req, res) {
  const report = await resolveReport({
    reportId: req.params.reportId,
    resolution: req.body?.resolution,
  });
  res.status(200).json(report);
}

export async function createBookReport(req, res) {
  const report = await reportMissingBook({
    bookId: req.params.bookId,
    type: req.body?.type,
    userId: req.user.id,
    role: req.user.role,
  });
  res.status(201).json(report);
}

export async function createLoanReport(req, res) {
  const report = await reportLoanProblem({
    loanId: req.params.loanId,
    type: req.body?.type,
    note: req.body?.note,
    userId: req.user.id,
  });
  res.status(201).json(report);
}
