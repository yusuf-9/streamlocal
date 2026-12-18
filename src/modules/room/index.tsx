import { useParams } from "react-router";
import type { PublicSettings } from "@/shared/config/settings";
import { uuidSchema } from "@/shared/contracts/domain";
import ThemeButton from "@/modules/theme/ThemeButton";
import RoomStoreProvider from "./contexts/store.provider";
import RoomEntry from "./components/RoomEntry";
import RoomUnavailable from "./components/RoomUnavailable";

/**
 * Scopes admission and connection resources to the canonical room ID. A
 * direct link needs a new admission unless this application already holds it.
 */
export default function Room({ settings }: { settings: PublicSettings }) {
  const { roomId } = useParams();
  const id = uuidSchema.safeParse(roomId);
  if (!id.success)
    return (
      <main className="room-shell">
        <ThemeButton />
        <RoomUnavailable text="This room link is invalid." />
      </main>
    );
  const canonicalId = id.data.toLowerCase();
  return (
    <RoomStoreProvider key={canonicalId}>
      <RoomEntry roomId={canonicalId} settings={settings} />
    </RoomStoreProvider>
  );
}
