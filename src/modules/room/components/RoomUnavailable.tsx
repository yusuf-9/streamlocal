import { Link } from "react-router";

/**
 * Explains that a room link cannot be opened and returns the visitor home.
 */
export default function RoomUnavailable({ text }: { text: string }) {
  return (
    <>
      <h1>Room unavailable</h1>
      <p>{text}</p>
      <Link to="/">Back to Streamlocal</Link>
    </>
  );
}
