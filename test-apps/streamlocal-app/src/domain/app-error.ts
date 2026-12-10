export class AppError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly retryable = false,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "AppError";
  }
}

export function toUserMessage(error: unknown): string {
  if (error instanceof AppError) return error.message;
  if (error instanceof Error) return error.message || "Something went wrong. Please try again.";
  return "Something went wrong. Please try again.";
}
