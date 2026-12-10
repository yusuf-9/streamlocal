import { useEffect, useState } from "react";
import { Lock, MonitorPlay, MessagesSquare, Users } from "lucide-react";
import { Brand } from "./components/Brand";
import { RoomForm } from "./components/RoomForm";
import Room from "./modules/room";

const features = [
  { icon: MonitorPlay, label: "Crisp video and screen sharing" },
  { icon: MessagesSquare, label: "In-call chat and reactions" },
  { icon: Lock, label: "Self-hosted and private by design" },
];

function App() {
  const [roomData, setRoomData] = useState(null);

  // Parse URL parameters for direct room joining
  useEffect(() => {
    const urlParams = new URLSearchParams(window.location.search);
    const roomId = urlParams.get("room_id");

    if (roomId) {
      // Generate random username for URL-based joins
      const randomSuffix = Math.random().toString(36).substring(2, 8).toUpperCase();
      const guestUsername = `Guest_${randomSuffix}`;

      setRoomData({
        roomId,
        userName: guestUsername,
        mode: "join",
      });
      console.log("🔗 Auto-joining room from URL:", { roomId, username: guestUsername });
    }
  }, []);

  const handleRoomJoin = (data) => {
    setRoomData(data);
  };

  if (roomData) {
    return <Room roomParams={roomData} />;
  }

  return (
    <div className="relative min-h-dvh overflow-hidden bg-canvas">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(60%_50%_at_50%_-10%,rgba(138,180,248,0.16),transparent_70%),radial-gradient(45%_45%_at_100%_100%,rgba(129,201,149,0.08),transparent_70%)]"
      />

      <div className="relative mx-auto flex min-h-dvh w-full max-w-6xl flex-col px-5 py-6 sm:px-8">
        <header className="flex items-center justify-between gap-4">
          <Brand />
          <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface/70 px-3 py-1 text-xs font-medium text-muted backdrop-blur">
            <Users className="h-3.5 w-3.5" />
            Self-hosted meetings
          </span>
        </header>

        <main className="flex flex-1 flex-col items-center justify-center gap-10 py-10 lg:flex-row lg:gap-16 lg:py-16">
          <section className="w-full max-w-xl text-center lg:text-left">
            <span className="inline-flex items-center gap-2 rounded-full border border-accent/25 bg-accent-soft/60 px-3 py-1 text-xs font-medium text-accent">
              <span className="h-1.5 w-1.5 rounded-full bg-accent" />
              Meetings without the friction
            </span>

            <h1 className="mt-5 text-balance text-4xl font-semibold leading-[1.08] tracking-tight text-foreground sm:text-5xl">
              Meet face to face, <span className="text-accent">wherever</span> you are.
            </h1>

            <p className="mt-5 text-pretty text-base leading-relaxed text-muted-strong sm:text-lg">
              Create a room in seconds or jump into an existing one with a room ID. Share your
              screen, chat with the room, and keep the conversation moving.
            </p>

            <ul className="mt-8 grid gap-3 text-left sm:grid-cols-3 lg:max-w-lg">
              {features.map(({ icon: Icon, label }) => (
                <li
                  key={label}
                  className="flex items-start gap-2.5 rounded-xl border border-border/70 bg-surface/50 p-3 text-sm text-muted-strong backdrop-blur-sm"
                >
                  <Icon className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
                  <span>{label}</span>
                </li>
              ))}
            </ul>
          </section>

          <section className="w-full max-w-md">
            <div className="rounded-3xl border border-border/80 bg-surface/90 p-6 shadow-elevated backdrop-blur sm:p-8">
              <div className="mb-6">
                <h2 className="text-xl font-semibold tracking-tight text-foreground">
                  Get started
                </h2>
                <p className="mt-1 text-sm text-muted">Create a room or join one with an ID.</p>
              </div>

              <RoomForm onSubmit={handleRoomJoin} />
            </div>

            <p className="mt-4 text-center text-xs text-muted">
              No downloads required. Works in your browser.
            </p>
          </section>
        </main>

        <footer className="flex flex-col items-center justify-between gap-2 border-t border-border/60 py-4 text-xs text-muted sm:flex-row">
          <span>Meetrix — self-hosted video conferencing.</span>
          <span className="inline-flex items-center gap-1.5">
            <Lock className="h-3.5 w-3.5" />
            Your rooms, your infrastructure.
          </span>
        </footer>
      </div>
    </div>
  );
}

export default App;
