export default class ApiRequestError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    Object.setPrototypeOf(this, ApiRequestError.prototype);
  }
}
