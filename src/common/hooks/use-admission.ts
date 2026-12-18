import { useContext, useEffect, useRef, useState, type FormEvent } from "react";
import { DependencyContext } from "@/app/contexts/dependency.context";
import { AdmissionChallengeError } from "@/common/services/turnstile";
import { displayNameSchema } from "@/shared/contracts/domain";
import {
  ERROR_MESSAGES,
  type AdmissionResponse,
} from "@/shared/contracts/http";

const ADMISSION_TIMEOUT_MS = 15_000;

interface Options {
  roomId?: string;
  siteKey: string | null;
  admitted: (admission: AdmissionResponse) => void;
  unavailable?: () => void;
}

/**
 * Owns the active form attempt across the provider challenge and HTTP request.
 * Route changes abort both stages and stale responses cannot claim identity.
 */
export function useAdmission(options: Options): {
  challenge: React.RefObject<HTMLDivElement | null>;
  pending: boolean;
  error: string | null;
  submit: (event: FormEvent<HTMLFormElement>) => Promise<void>;
} {
  const dependencies = useContext(DependencyContext);
  const challenge = useRef<HTMLDivElement>(null);
  const attempt = useRef<AbortController | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => () => attempt.current?.abort(), []);

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (attempt.current) return;
    const name = displayNameSchema.safeParse(
      new FormData(event.currentTarget).get("displayName"),
    );
    if (!name.success) {
      setError("Enter a display name with 1 to 30 characters.");
      return;
    }
    if (!options.siteKey || !dependencies || !challenge.current) {
      setError("The security check is unavailable.");
      return;
    }

    const controller = new AbortController();
    attempt.current = controller;
    setPending(true);
    setError(null);
    let deadline: AbortSignal | undefined;
    try {
      const turnstileToken = await dependencies.turnstile.challenge(
        challenge.current,
        options.siteKey,
        controller.signal,
      );
      const input = { displayName: name.data, turnstileToken };
      deadline = AbortSignal.timeout(ADMISSION_TIMEOUT_MS);
      const signal = AbortSignal.any([controller.signal, deadline]);
      const [admission, failure] =
        options.roomId === undefined
          ? await dependencies.roomsApi.create(input, signal)
          : await dependencies.roomsApi.join(options.roomId, input, signal);
      if (controller.signal.aborted) return;
      if (deadline.aborted)
        setError(
          "Admission timed out. Your room entry could not be confirmed.",
        );
      else if (admission) options.admitted(admission);
      else if (failure === "ROOM_UNAVAILABLE" && options.unavailable)
        options.unavailable();
      else setError(ERROR_MESSAGES[failure]);
    } catch (error: unknown) {
      if (controller.signal.aborted) return;
      if (deadline?.aborted)
        setError(
          "Admission timed out. Your room entry could not be confirmed.",
        );
      else if (error instanceof AdmissionChallengeError)
        setError(error.message);
      else {
        if (error instanceof Error)
          console.warn("Admission failed.", error.name || "Error");
        else console.error("Admission failed with an unexpected value.");
        setError(ERROR_MESSAGES.UNAVAILABLE);
      }
    } finally {
      if (attempt.current === controller) {
        attempt.current = null;
        if (!controller.signal.aborted) setPending(false);
      }
    }
  }

  return { challenge, pending, error, submit };
}
