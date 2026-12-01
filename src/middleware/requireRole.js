import { ForbiddenError, UnauthorizedError } from '../errors/index.js';

const roleRanks = new Map([
  ['user', 0],
  ['volunteer', 1],
  ['admin', 2],
]);

export function requireRole(minimumRole) {
  const minimumRank = roleRanks.get(minimumRole);
  if (minimumRank === undefined) throw new TypeError('Invalid minimum role');

  return (req, _res, next) => {
    if (!req.user) return next(new UnauthorizedError('Authentication required'));

    const userRank = roleRanks.get(req.user.role);
    if (userRank === undefined || userRank < minimumRank) {
      return next(new ForbiddenError('Insufficient permissions'));
    }

    next();
  };
}
