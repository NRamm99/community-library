import { sendPing as send } from '../services/pingService.js';

export async function sendPing(req, res) {
  const { created, ping } = await send({
    bookId: req.params.bookId,
    userId: req.user.id,
    role: req.user.role,
  });
  res
    .set('Cache-Control', 'no-store')
    .status(created ? 201 : 200)
    .json(ping);
}
