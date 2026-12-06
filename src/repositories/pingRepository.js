import { Ping } from '../models/ping.js';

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
