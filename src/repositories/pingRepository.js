import { Ping } from '../models/ping.js';

// Returns a Map from loan id (string) to the number of pings on that loan.
// Only counts leave this function, never the senders.
export async function countByLoan(loanIds) {
  const counts = await Ping.aggregate([
    { $match: { loan: { $in: loanIds } } },
    { $group: { _id: '$loan', count: { $sum: 1 } } },
  ]);
  return new Map(counts.map(({ _id, count }) => [_id.toString(), count]));
}

export async function savePing({ loan, sender }) {
  // Wait for the unique index before accepting a ping, including the first one.
  await Ping.init();
  const pair = { loan, sender };
  try {
    const ping = await Ping.create(pair);
    return { created: true, ping: ping.toObject() };
  } catch (error) {
    if (error.code !== 11000) throw error;
    const ping = await Ping.findOne(pair).lean();
    if (!ping) throw error;
    return { created: false, ping };
  }
}
