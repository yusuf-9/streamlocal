const CODED_ERROR_PREFIX = "slerr:v1:";

export interface CodedFailure {
  status: number;
  code: string;
  message: string;
}

/** Encodes a failure so its code survives Durable Object RPC, which keeps only Error.message. */
export function encodeCodedFailure(failure: CodedFailure): string {
  return `${CODED_ERROR_PREFIX}${JSON.stringify(failure)}`;
}

export function decodeCodedFailure(value: string): CodedFailure | null {
  if (!value.startsWith(CODED_ERROR_PREFIX)) return null;

  try {
    const parsed: unknown = JSON.parse(value.slice(CODED_ERROR_PREFIX.length));
    if (
      !parsed ||
      typeof parsed !== "object" ||
      typeof (parsed as CodedFailure).status !== "number" ||
      typeof (parsed as CodedFailure).code !== "string" ||
      typeof (parsed as CodedFailure).message !== "string"
    ) {
      return null;
    }
    return {
      status: (parsed as CodedFailure).status,
      code: (parsed as CodedFailure).code,
      message: (parsed as CodedFailure).message,
    };
  } catch {
    return null;
  }
}
