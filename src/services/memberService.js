import { findAll } from '../repositories/userRepository.js';

export async function listMembers() {
  const users = await findAll();
  return users.map(({ _id, name, email, role }) => ({ id: _id.toString(), name, email, role }));
}
