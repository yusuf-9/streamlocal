import {
  BrowserRouter,
  Navigate,
  Route,
  Routes,
  useParams,
} from "react-router-dom";
import DependencyProvider from "./contexts/dependency.provider";
import PublicConfigProvider from "./providers/public-config.provider";
import { isRoomId, routes } from "./config/routes";
import Landing from "@/modules/landing";
import Room from "@/modules/room";

function RoomRoute() {
  const { roomId } = useParams<{ roomId: string }>();
  if (!roomId || !isRoomId(roomId)) {
    return <Navigate to={routes.home} replace />;
  }
  return <Room key={roomId.toLowerCase()} roomId={roomId.toLowerCase()} />;
}

export default function App() {
  return (
    <DependencyProvider>
      <PublicConfigProvider>
        <BrowserRouter>
          <Routes>
            <Route path={routes.home} element={<Landing />} />
            <Route path="/rooms/:roomId" element={<RoomRoute />} />
            <Route path="*" element={<Landing />} />
          </Routes>
        </BrowserRouter>
      </PublicConfigProvider>
    </DependencyProvider>
  );
}
