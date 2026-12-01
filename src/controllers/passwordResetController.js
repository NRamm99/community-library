export function createPasswordResetController(service) {
  return {
    async forgotPassword(req, res) {
      const result = await service.forgotPassword(req.body);
      res.set('Cache-Control', 'no-store').status(200).json(result);
    },
    async resetPassword(req, res) {
      const result = await service.resetPassword(req.body);
      res.set('Cache-Control', 'no-store').status(200).json(result);
    },
  };
}
