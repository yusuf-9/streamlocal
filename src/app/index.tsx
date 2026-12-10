import DependencyProvider from "./contexts/dependency.provider";
import NavigationProvider from "./contexts/navigation.provider";
import { useNavigation } from "./contexts/navigation.context";
import PublicConfigProvider from "./providers/public-config.provider";
import { parseRoomId } from "./config/routes";
import Landing from "@/modules/landing";
import Room from "@/modules/room";

function Router() {
  const { path } = useNavigation();
  const roomId = parseRoomId(path);
  return roomId ? <Room key={roomId} roomId={roomId} /> : <Landing />;
}

export default function App() {
  return (
    <DependencyProvider>
      <PublicConfigProvider>
        <NavigationProvider>
          <Router />
        </NavigationProvider>
      </PublicConfigProvider>
    </DependencyProvider>
  );
}
