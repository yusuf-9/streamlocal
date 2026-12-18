import { Link } from "react-router";
import ThemeButton from "@/modules/theme/ThemeButton";

/**
 * Shows the closed, unavailable or left outcome after the admitted room ends.
 */
export default function RoomTerminal({
  state,
  reason,
}: {
  state: "closed" | "unavailable" | "left";
  reason: "EXPIRED" | "TERMINATED" | null;
}) {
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
          <Link to="/">Back to Streamlocal</Link>
        </>
      ) : state === "unavailable" ? (
        <p role="status">Returning to the join form…</p>
      ) : (
        <p role="status">Returning to Streamlocal…</p>
      )}
    </main>
  );
}
