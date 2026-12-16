/** An error whose message is safe to show to the family (Korean) and carries an HTTP status. */
export class UserError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
export const fail = (status, message) => { throw new UserError(status, message); };
export const need = (condition, message, status = 400) => { if (!condition) fail(status, message); };
