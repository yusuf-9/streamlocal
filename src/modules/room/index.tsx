import { Link, useParams } from "react-router";
import { uuidSchema } from "@/shared/contracts/domain";
import ThemeSelect from "@/modules/theme/ThemeSelect";
import RoomStoreProvider from "./contexts/store.provider";

export default function Room() {
  const { roomId } = useParams();
  const id = uuidSchema.safeParse(roomId);
  return (
    <RoomStoreProvider key={id.success ? id.data.toLowerCase() : "invalid"}>
      <main className="room-shell">
        <ThemeSelect />
        <h1>Room unavailable</h1>
        <p>
          {id.success
            ? "Room admission is unavailable in this build."
            : "This room link is invalid."}
        </p>
        <Link to="/">Back to Streamlocal</Link>
      </main>
    </RoomStoreProvider>
  );
}
