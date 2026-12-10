import { z } from "zod";

const CODED_ERROR_PREFIX = "slerr:v1:";
const codedFailureSchema = z.object({
  status: z.number(),
  code: z.string(),
  message: z.string(),
});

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
    const parsed = codedFailureSchema.safeParse(
      JSON.parse(value.slice(CODED_ERROR_PREFIX.length)),
    );
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
