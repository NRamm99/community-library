export function createDummyMailer() {
  let latestMessage = null;
  return {
    send(message) {
      latestMessage = { ...message };
    },
    latest() {
      return latestMessage && { ...latestMessage };
    },
  };
}
