export const bookReportType = 'not_on_shelf';

export const loanReportTypes = [
  'lost_by_borrower',
  'damaged_by_borrower',
  'damaged_at_loan',
  'worn_out',
];

export const reportTypes = [bookReportType, ...loanReportTypes];

export const maxReportNoteLength = 2000;
