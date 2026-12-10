import CustomError from "../../utility-types/error";
import { jsonResponse } from "../../utils";

/** Single place where unexpected and expected request failures become responses. */
export function errorResponse(error: unknown): Response {
  if (error instanceof CustomError) {
    return jsonResponse(
      {
        version: 1,
        error: { code: error.code, message: error.message },
      },
      error.statusCode,
    );
  }

  console.error("Unhandled request error", error);
  return jsonResponse(
    {
      version: 1,
      error: { code: "INTERNAL", message: "An unexpected error occurred." },
    },
    500,
  );
}
