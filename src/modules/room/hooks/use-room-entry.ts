import { useCallback, useEffect, useMemo, useState } from "react";
import { useDependencies } from "@/app/contexts/dependency.context";
import { AdmissionService } from "@/common/services/admission";
import type { AdmissionResponse } from "@/shared/contracts/http";

export const REJOIN_REJECTED_NOTICE =
  "Your previous room session could not be restored. Join again to continue.";

export type RoomEntryState =
  | { kind: "checking"; admission: Readonly<AdmissionResponse> }
  | { kind: "admitted"; admission: Readonly<AdmissionResponse> }
  | { kind: "join"; unavailable: boolean; notice: string | null };

/**
 * Binds stored-session revalidation to room-entry presentation. Checking,
 * join and unavailable views stay in React. Unmount aborts membership
 * revalidation so a stale response cannot change the route.
 */
export function useRoomEntry(roomId: string): {
  entry: RoomEntryState;
  admit: (admission: AdmissionResponse) => void;
  showUnavailable: () => void;
  handleUnavailable: () => void;
} {
  const { identity, roomsApi, turnstile } = useDependencies();
  const service = useMemo(
    () =>
      new AdmissionService({
        roomsApi,
        turnstile,
        identity,
      }),
    [identity, roomsApi, turnstile],
  );
  const [entry, setEntry] = useState<RoomEntryState>(() => {
    const stored = service.storedAdmission(roomId);
    return stored
      ? { kind: "checking", admission: stored }
      : { kind: "join", unavailable: false, notice: null };
  });

  useEffect(() => {
    if (entry.kind !== "checking") return;
    let active = true;
    void service
      .revalidateStoredAdmission(roomId)
      .then((result) => {
        if (!active || result.kind === "cancelled") return;
        if (result.kind === "admitted") {
          setEntry({ kind: "admitted", admission: result.admission });
          return;
        }
        if (result.kind === "rejected") {
          setEntry({
            kind: "join",
            unavailable: false,
            notice: REJOIN_REJECTED_NOTICE,
          });
          return;
        }
        if (result.kind === "unavailable") {
          setEntry({ kind: "join", unavailable: true, notice: null });
          return;
        }
        setEntry({ kind: "join", unavailable: false, notice: null });
      })
      .catch((error: unknown) => {
        if (!active) return;
        void error;
        console.warn("Room session could not be revalidated.");
        setEntry({ kind: "admitted", admission: entry.admission });
      });
    return () => {
      active = false;
      service.cancelRevalidation();
    };
  }, [entry, roomId, service]);

  const admit = useCallback((admission: AdmissionResponse) => {
    setEntry({ kind: "admitted", admission });
  }, []);

  const showUnavailable = useCallback(() => {
    setEntry({ kind: "join", unavailable: true, notice: null });
  }, []);

  const handleUnavailable = useCallback(() => {
    service.rejectUnavailableSession(roomId);
    setEntry({
      kind: "join",
      unavailable: false,
      notice: REJOIN_REJECTED_NOTICE,
    });
  }, [roomId, service]);

  return { entry, admit, showUnavailable, handleUnavailable };
}
