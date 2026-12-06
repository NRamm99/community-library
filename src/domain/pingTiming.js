export const PING_WAIT_DAYS = 30;
const millisecondsPerDay = 24 * 60 * 60 * 1000;

export function getPingAvailableFrom(loanedAt) {
  return new Date(loanedAt.getTime() + PING_WAIT_DAYS * millisecondsPerDay);
}
