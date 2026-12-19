import { Link, useNavigate } from "react-router";
import { useEffect } from "react";
import ThemeButton from "@/modules/theme/ThemeButton";

/**
 * Shows the closed, unavailable or left outcome after the admitted room ends.
 */
export default function RoomTerminal({
  state,
  reason,
  host,
}: {
  state: "closed" | "unavailable" | "left";
  reason: "EXPIRED" | "TERMINATED" | null;
  host: boolean;
}) {
  const navigate = useNavigate();
  useEffect(() => {
    if (state !== "closed" || !host) return;
    const timer = window.setTimeout(
      () => void navigate("/", { replace: true }),
      3000,
    );
    return () => window.clearTimeout(timer);
  }, [host, navigate, state]);

  return (
    <main className="room-shell">
      <ThemeButton />
      {state === "closed" ? (
        <>
          <h1>Room closed</h1>
          <p>
            {reason === "EXPIRED"
              ? "This room expired."
              : "The host ended this room."}
          </p>
          {host ? (
            <p role="status">Returning to Streamlocal in 3 seconds…</p>
          ) : (
            <Link to="/">Back to Streamlocal</Link>
          )}
        </>
      ) : state === "unavailable" ? (
        <p role="status">Returning to the join form…</p>
      ) : (
        <p role="status">Returning to Streamlocal…</p>
      )}
    </main>
  );
}
