import { useContext, useEffect, useRef, useState, type FormEvent } from "react";
import { DependencyContext } from "@/app/contexts/dependency.context";
import {
  AdmissionService,
  reportAdmissionFailure,
} from "@/common/services/admission";
import { roomNameSchema, displayNameSchema } from "@/shared/contracts/domain";
import {
  CHALLENGE_MESSAGES,
  type AdmissionResponse,
} from "@/shared/contracts/http";

interface Options {
  roomId?: string;
  siteKey: string | null;
  admitted: (admission: AdmissionResponse) => void;
  unavailable?: () => void;
}

/**
 * Binds AdmissionService to the create/join form. React keeps the Turnstile
 * container, pending and inline error state. Unmount cancels the active
 * attempt so a stale response cannot claim identity.
 */
export function useAdmission(options: Options): {
  challenge: React.RefObject<HTMLDivElement | null>;
  pending: boolean;
  error: string | null;
  reference?: string;
  submit: (event: FormEvent<HTMLFormElement>) => Promise<void>;
} {
  const dependencies = useContext(DependencyContext);
  const challenge = useRef<HTMLDivElement>(null);
  const service = useRef<AdmissionService | null>(null);
  const [pending, setPending] = useState(false);
  const [reference, setReference] = useState<string>();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!dependencies) return;
    const admission = new AdmissionService({
      roomsApi: dependencies.roomsApi,
      turnstile: dependencies.turnstile,
      identity: dependencies.identity,
    });
    service.current = admission;
    return () => {
      admission.cancelAdmission();
      if (service.current === admission) {
        service.current = null;
        // A provider can be replaced while the same form stays mounted.
        setPending(false);
      }
    };
  }, [dependencies]);

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (pending) return;
    setReference(undefined);
    const fields = new FormData(event.currentTarget);
    const roomName = roomNameSchema.safeParse(fields.get("name"));
    if (!options.roomId && !roomName.success) {
      setError("Enter a room name with 1 to 80 characters.");
      return;
    }
    const name = displayNameSchema.safeParse(fields.get("displayName"));
    if (!name.success) {
      setError("Enter a display name with 1 to 30 characters.");
      return;
    }
    if (!options.siteKey) {
      setError(CHALLENGE_MESSAGES.configuration);
      return;
    }
    if (!dependencies || !challenge.current) {
      setError(CHALLENGE_MESSAGES.unavailable);
      return;
    }
    const admission = service.current;
    if (!admission) {
      setError(CHALLENGE_MESSAGES.unavailable);
      return;
    }

    setPending(true);
    setError(null);
    try {
      const result = await admission.admit({
        roomId: options.roomId,
        name: roomName.data,
        displayName: name.data,
        siteKey: options.siteKey,
        container: challenge.current,
      });
      if (
        service.current !== admission ||
        result.kind === "cancelled" ||
        result.kind === "busy"
      )
        return;
      setPending(false);
      if (result.kind === "timed-out") {
        setReference(result.reference);
        setError(
          "Admission timed out. Your room entry could not be confirmed.",
        );
      } else if (result.kind === "admitted") options.admitted(result.admission);
      else if (result.kind === "unavailable" && options.unavailable)
        options.unavailable();
      else if (result.kind === "failed") {
        setReference(result.reference);
        setError(result.message);
      } else setError("This room is unavailable.");
    } catch (error: unknown) {
      if (service.current !== admission) return;
      setPending(false);
      setError(reportAdmissionFailure(error));
    }
  }

  return { challenge, pending, error, reference, submit };
}
