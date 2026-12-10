import { RoomLoader } from "./components/RoomLoader";
import useStore from "../../store";
import { CallView } from "./components/CallView";
import { Notifications } from "./components/video-chat/components/Notifications";
import { PreJoin } from "./components/PreJoin";
import { RoomStatus } from "./components/RoomStatus";
import { goHome } from "./utils";

function Room({ roomParams }) {
  const { room, user, roomLoadingStatus, conferenceState } = useStore();

  const isConnecting = roomLoadingStatus.step !== "connected-to-socket" && !roomLoadingStatus.error;

  if (isConnecting) {
    return (
      <>
        <RoomLoader roomParams={roomParams} />
        <RoomStatus
          step={roomLoadingStatus.step}
          onRetry={() => window.location.reload()}
          onHome={goHome}
        />
      </>
    );
  }

  if (roomLoadingStatus.error) {
    return (
      <RoomStatus
        error={roomLoadingStatus.error}
        onRetry={() => window.location.reload()}
        onHome={goHome}
      />
    );
  }

  if (!room || !user) {
    return (
      <RoomStatus
        error="The room data could not be loaded. Please try joining again."
        onRetry={() => window.location.reload()}
        onHome={goHome}
      />
    );
  }

  const inLobby =
    conferenceState.step === "pending" || conferenceState.step === "requesting-camera-access";

  return (
    <>
      <Notifications />
      {inLobby ? <PreJoin /> : <CallView />}
    </>
  );
}

export default Room;
