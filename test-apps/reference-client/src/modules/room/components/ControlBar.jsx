import { useState } from "react";
import {
  Hand,
  MessageSquare,
  Mic,
  MicOff,
  Monitor,
  MonitorOff,
  PhoneOff,
  Plus,
  Smile,
  Video,
  VideoOff,
} from "lucide-react";
import { IconButton } from "../../../components/ui/IconButton";
import { Tooltip } from "../../../components/ui/Tooltip";
import { cn } from "../../../lib/cn";
import { MemberStatus } from "./MemberStatus";
import { RoomInfo } from "./RoomInfo";
import ReactionFloater from "./ReactionFloater";

const reactions = ["👍", "❤️", "😂", "🎉", "👏", "😮"];

export function ControlBar({
  isAudioEnabled,
  isVideoEnabled,
  isScreenSharing,
  isHandRaised,
  raisedHandCount = 0,
  isAudioModerated = false,
  isVideoModerated = false,
  canToggleMedia,
  canRaiseHand,
  chatOpen,
  unreadCount,
  onToggleAudio,
  onToggleVideo,
  onToggleScreenShare,
  onToggleHand,
  onReaction,
  onToggleChat,
  onLeave,
}) {
  const [reactionsOpen, setReactionsOpen] = useState(false);
  const [customOpen, setCustomOpen] = useState(false);
  const [customText, setCustomText] = useState("");

  const handleCustomSubmit = (e) => {
    e.preventDefault();
    const value = customText.trim();
    if (!value) return;
    onReaction(value);
    setCustomText("");
    setCustomOpen(false);
    setReactionsOpen(false);
  };

  return (
    <div className="relative z-20 shrink-0 border-t border-white/5 bg-surface/95 px-2 py-2.5 backdrop-blur sm:px-4 sm:py-3">
      <div className="grid w-full grid-cols-1 gap-2 lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] lg:items-center lg:gap-3">
        <div className="order-2 flex min-w-0 items-center justify-between gap-2 lg:order-none lg:justify-start">
          <RoomInfo />
          <MemberStatus className="lg:hidden" />
        </div>

        <div className="order-1 flex items-center justify-center gap-1 sm:gap-2.5 lg:order-none">
          <Tooltip
            label={
              isAudioModerated
                ? "Microphone disabled by host"
                : isAudioEnabled
                  ? "Mute microphone"
                  : "Unmute microphone"
            }
          >
            <IconButton
              size="bar"
              tone={isAudioEnabled ? "default" : "muted"}
              label={isAudioEnabled ? "Mute microphone" : "Unmute microphone"}
              aria-pressed={!isAudioEnabled}
              disabled={!canToggleMedia || isAudioModerated}
              onClick={onToggleAudio}
            >
              {isAudioEnabled ? <Mic /> : <MicOff />}
            </IconButton>
          </Tooltip>

          <Tooltip
            label={
              isVideoModerated
                ? "Camera disabled by host"
                : isVideoEnabled
                  ? "Turn camera off"
                  : "Turn camera on"
            }
          >
            <IconButton
              size="bar"
              tone={isVideoEnabled ? "default" : "muted"}
              label={isVideoEnabled ? "Turn camera off" : "Turn camera on"}
              aria-pressed={!isVideoEnabled}
              disabled={!canToggleMedia || isVideoModerated}
              onClick={onToggleVideo}
            >
              {isVideoEnabled ? <Video /> : <VideoOff />}
            </IconButton>
          </Tooltip>

          <Tooltip label={isScreenSharing ? "Stop presenting" : "Present your screen"}>
            <IconButton
              size="bar"
              tone={isScreenSharing ? "active" : "default"}
              label={isScreenSharing ? "Stop presenting" : "Present your screen"}
              aria-pressed={isScreenSharing}
              onClick={onToggleScreenShare}
            >
              {isScreenSharing ? <MonitorOff /> : <Monitor />}
            </IconButton>
          </Tooltip>

          <div className="relative">
            <Tooltip label={isHandRaised ? "Lower hand" : "Raise hand"}>
              <IconButton
                size="bar"
                tone={isHandRaised ? "warning" : "default"}
                label={isHandRaised ? "Lower hand" : "Raise hand"}
                aria-pressed={isHandRaised}
                disabled={!canRaiseHand}
                onClick={onToggleHand}
              >
                <Hand className={isHandRaised ? "animate-hand-raised" : undefined} />
              </IconButton>
            </Tooltip>
            {raisedHandCount > 0 && (
              <span
                className={cn(
                  "pointer-events-none absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-warning-strong px-1 text-[10px] font-bold text-[#201a00] ring-2 ring-surface",
                  isHandRaised && "animate-reaction-pop",
                )}
              >
                {raisedHandCount > 9 ? "9+" : raisedHandCount}
              </span>
            )}
          </div>

          <div className="relative">
            {reactionsOpen && (
              <button
                type="button"
                aria-label="Close reactions"
                className="fixed inset-0 z-40 cursor-default"
                onClick={() => {
                  setReactionsOpen(false);
                  setCustomOpen(false);
                  setCustomText("");
                }}
              />
            )}

            <Tooltip label="Send a reaction">
              <IconButton
                size="bar"
                tone={reactionsOpen ? "active" : "default"}
                label="Send a reaction"
                aria-expanded={reactionsOpen}
                onClick={() => setReactionsOpen((open) => !open)}
              >
                <Smile />
              </IconButton>
            </Tooltip>

            {reactionsOpen && (
              <div className="absolute bottom-[calc(100%+12px)] left-1/2 z-50 flex -translate-x-1/2 items-center gap-1 rounded-full border border-white/10 bg-surface-raised p-1.5 shadow-elevated animate-reaction-pop">
                {reactions.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    aria-label={`React with ${emoji}`}
                    onClick={() => {
                      onReaction(emoji);
                      setReactionsOpen(false);
                      setCustomOpen(false);
                      setCustomText("");
                    }}
                    className="flex h-10 w-10 items-center justify-center rounded-full text-xl transition-transform duration-150 hover:scale-110 hover:bg-white/10 active:scale-90"
                  >
                    {emoji}
                  </button>
                ))}
                <div className="mx-0.5 h-6 w-px bg-white/10" />
                {customOpen ? (
                  <form onSubmit={handleCustomSubmit} className="flex items-center gap-1 px-1">
                    <input
                      autoFocus
                      type="text"
                      value={customText}
                      onChange={(e) => setCustomText(e.target.value)}
                      maxLength={16}
                      placeholder="Emoji or text"
                      className="h-8 w-28 rounded-md border border-white/10 bg-surface px-2 text-sm text-foreground outline-none placeholder:text-muted focus:border-accent/50"
                    />
                    <button
                      type="submit"
                      className="flex h-8 items-center justify-center rounded-md bg-accent px-2 text-xs font-semibold text-canvas hover:bg-accent-strong"
                    >
                      Send
                    </button>
                  </form>
                ) : (
                  <button
                    type="button"
                    aria-label="Custom reaction"
                    onClick={() => setCustomOpen(true)}
                    className="flex h-10 w-10 items-center justify-center rounded-full text-muted-strong transition-transform duration-150 hover:scale-110 hover:bg-white/10 hover:text-foreground active:scale-90"
                  >
                    <Plus className="h-5 w-5" />
                  </button>
                )}
              </div>
            )}

            <ReactionFloater />
          </div>

          <div className="relative">
            <Tooltip label={chatOpen ? "Close chat" : "Open chat"}>
              <IconButton
                size="bar"
                tone={chatOpen ? "active" : "default"}
                label={chatOpen ? "Close chat" : "Open chat"}
                aria-expanded={chatOpen}
                onClick={onToggleChat}
              >
                <MessageSquare />
              </IconButton>
            </Tooltip>
            {unreadCount > 0 && !chatOpen && (
              <span className="pointer-events-none absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-danger-strong px-1 text-[10px] font-bold text-white ring-2 ring-surface">
                {unreadCount > 9 ? "9+" : unreadCount}
              </span>
            )}
          </div>

          <div className={cn("mx-0.5 h-8 w-px bg-white/10 sm:mx-1.5")} />

          <Tooltip label="Leave call">
            <IconButton size="bar" tone="danger" label="Leave call" onClick={onLeave}>
              <PhoneOff />
            </IconButton>
          </Tooltip>
        </div>

        <div className="hidden justify-end lg:flex">
          <MemberStatus />
        </div>
      </div>
    </div>
  );
}
