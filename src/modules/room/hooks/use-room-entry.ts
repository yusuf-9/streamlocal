import { useCallback, useEffect, useMemo, useState } from "react";
import { useDependencies } from "@/app/contexts/dependency.context";
import { AdmissionService } from "@/common/services/admission";
import type { AdmissionResponse } from "@/shared/contracts/http";

export const REJOIN_REJECTED_NOTICE =
  "Your previous room session could not be restored. Join again to continue.";

const INVITATION_TIMEOUT_MS = 15_000;

export type RoomEntryState =
  | { kind: "checking"; admission: Readonly<AdmissionResponse> }
  | { kind: "loading"; notice: string | null }
  | { kind: "admitted"; admission: Readonly<AdmissionResponse> }
  | { kind: "join"; unavailable: boolean; notice: string | null };

/**
 * Binds stored-session revalidation and invitation lookup to room-entry
 * presentation. Checking, loading, join, unavailable and admitted views stay
 * in React. Unmount aborts pending revalidation and invitation requests so a
 * stale response cannot change the route or leave a permanent spinner.
 */
export function useRoomEntry(roomId: string): {
  roomName?: string;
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
      : { kind: "loading", notice: null };
  });

  useEffect(() => {
    if (entry.kind !== "checking") return;
    let active = true;
    const admission = entry.admission;
    void service
      .revalidateStoredAdmission(roomId)
      .then((result) => {
        if (!active || result.kind === "cancelled") return;
        if (result.kind === "admitted") {
          setEntry({ kind: "admitted", admission: result.admission });
          return;
        }
        if (result.kind === "rejected") {
          setEntry({ kind: "loading", notice: REJOIN_REJECTED_NOTICE });
          return;
        }
        if (result.kind === "unavailable") {
          setEntry({ kind: "join", unavailable: true, notice: null });
          return;
        }
        setEntry({ kind: "loading", notice: null });
      })
      .catch((error: unknown) => {
        if (!active) return;
        void error;
        console.warn("Room session could not be revalidated.");
        setEntry({ kind: "admitted", admission });
      });
    return () => {
      active = false;
      service.cancelRevalidation();
    };
  }, [entry, roomId, service]);

  const [roomName, setRoomName] = useState<string>();
  useEffect(() => {
    if (entry.kind !== "loading") return;
    const notice = entry.notice;
    const controller = new AbortController();
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(INVITATION_TIMEOUT_MS),
    ]);
    void roomsApi
      .invitation(roomId, signal)
      .then(([invitation, error]) => {
        if (controller.signal.aborted) return;
        if (invitation) setRoomName(invitation.name);
        if (error === "ROOM_UNAVAILABLE") {
          setEntry({ kind: "join", unavailable: true, notice: null });
          return;
        }
        setEntry({ kind: "join", unavailable: false, notice });
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        console.warn("Room title unavailable.");
        setEntry({ kind: "join", unavailable: false, notice });
      });
    return () => controller.abort();
  }, [entry, roomId, roomsApi]);

  const admit = useCallback((admission: AdmissionResponse) => {
    setEntry({ kind: "admitted", admission });
  }, []);

  const showUnavailable = useCallback(() => {
    setEntry({ kind: "join", unavailable: true, notice: null });
  }, []);

  const handleUnavailable = useCallback(() => {
    service.rejectUnavailableSession(roomId);
    setEntry({ kind: "loading", notice: REJOIN_REJECTED_NOTICE });
  }, [roomId, service]);

  return { roomName, entry, admit, showUnavailable, handleUnavailable };
}
