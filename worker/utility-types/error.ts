import { encodeCodedFailure } from "./coded-error";

export default class CustomError extends Error {
  readonly detail: string;

  constructor(
    public statusCode: number,
    public code: string,
    detail: string,
  ) {
    super(encodeCodedFailure({ status: statusCode, code, message: detail }));
    this.detail = detail;
    this.name = "CustomError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}
