import { memo, useEffect, useRef, useState } from "react";
import {
  Camera,
  Check,
  Hand,
  Loader2,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  MoreVertical,
  SlidersHorizontal,
  UserX,
  Video,
  VideoOff,
  X,
} from "lucide-react";
import { Avatar } from "../../../../../components/ui/Avatar";
import { IconButton } from "../../../../../components/ui/IconButton";
import { Tooltip } from "../../../../../components/ui/Tooltip";
import { cn } from "../../../../../lib/cn";

const resolutionLabels = {
  h: "High",
  m: "Medium",
  l: "Low",
};

function MenuItem({ icon: Icon, children, onClick, destructive = false }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm transition-colors hover:bg-white/10",
        destructive ? "text-danger" : "text-foreground",
      )}
    >
      <Icon className="h-4 w-4 shrink-0" />
      {children}
    </button>
  );
}

const VideoFeed = memo(function VideoFeed({
  feed,
  userName,
  isHost = false,
  variant = "grid",
  isExpanded = false,
  compact = false,
  onExpand = null,
  onTakeScreenshot = null,
  onModerateUserMedia = null,
  onKickUser = null,
  onConfigureFeed = null,
  onConfigureFeedSubscription = null,
}) {
  const videoRef = useRef(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [qualityOpen, setQualityOpen] = useState(false);
  const [tempResolutions, setTempResolutions] = useState(feed.simulcastResolutions || []);
  const [tempSubscriptionResolution, setTempSubscriptionResolution] = useState(
    feed.subscribedResolution || "h",
  );

  const {
    feedId,
    userId,
    feedType,
    stream,
    audioEnabled,
    videoEnabled,
    audioMutedByHost = false,
    videoMutedByHost = false,
    handRaised,
    talking = false,
    audioLevel = 0,
    isLocal,
    simulcastResolutions = [],
  } = feed;

  const isScreenShare = feedType === "screenshare";
  const showVideo = Boolean(stream) && videoEnabled;
  const mirror = isLocal && !isScreenShare;
  const availableResolutions = isLocal ? ["h", "m", "l"] : simulcastResolutions;
  const isThumb = variant === "thumb";

  useEffect(() => {
    const videoElement = videoRef.current;
    if (!videoElement || !stream) return;

    if (videoElement.srcObject !== stream) {
      videoElement.srcObject = stream;
    }

    if (!isLocal) {
      videoElement.play().catch((error) => {
        console.warn("Video play failed:", error);
      });
    }
  }, [stream, isLocal]);

  useEffect(() => {
    setTempResolutions(feed.simulcastResolutions || []);
    setTempSubscriptionResolution(feed.subscribedResolution || "h");
  }, [feed.simulcastResolutions, feed.subscribedResolution]);

  const closeMenu = () => {
    setMenuOpen(false);
    setQualityOpen(false);
  };

  const handleSaveSimulcast = () => {
    if (isLocal && onConfigureFeed && feedId) {
      onConfigureFeed(feedId, true, tempResolutions.length > 0 ? tempResolutions : null);
    }
    closeMenu();
  };

  const handleSubscriptionChange = (resolution) => {
    setTempSubscriptionResolution(resolution);
    if (!isLocal && onConfigureFeedSubscription && feedId) {
      onConfigureFeedSubscription(feedId, resolution);
    }
    closeMenu();
  };

  const handleTakeScreenshot = () => {
    closeMenu();
    if (!onTakeScreenshot) return;
    onTakeScreenshot({
      feed,
      userName,
      videoElement: videoRef.current,
      mirrored: mirror,
    });
  };

  const handleTileClick = () => {
    if (isThumb && onExpand) onExpand();
  };

  const handleTileKeyDown = (event) => {
    if (!isThumb || !onExpand) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onExpand();
    }
  };

  return (
    <div
      role={isThumb ? "button" : undefined}
      tabIndex={isThumb ? 0 : undefined}
      onClick={handleTileClick}
      onKeyDown={handleTileKeyDown}
      className={cn(
        "group relative min-h-0 bg-[#101214]",
        variant === "thumb"
          ? "aspect-video w-36 shrink-0 cursor-pointer rounded-lg border border-white/10 transition-[border-color,box-shadow] duration-200 ease-out hover:border-accent/60 md:w-full"
          : "h-full w-full rounded-xl border border-white/10 shadow-tile transition-[border-color,box-shadow] duration-200 ease-out hover:border-white/25",
        isExpanded && "rounded-2xl border-white/15",
        talking && audioEnabled && showVideo && "border-accent",
      )}
      style={
        talking && audioEnabled && showVideo
          ? {
              boxShadow: `0 0 0 ${1 + audioLevel * 3}px color-mix(in srgb, var(--color-accent) ${35 + audioLevel * 45}%, transparent), 0 0 ${8 + audioLevel * 20}px color-mix(in srgb, var(--color-accent) ${20 + audioLevel * 30}%, transparent)`,
            }
          : undefined
      }
    >
      <div className="absolute inset-0 overflow-hidden rounded-[inherit]">
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted={isLocal}
          controls={false}
          className={cn(
            "h-full w-full object-cover transition-opacity duration-200",
            showVideo ? "opacity-100" : "opacity-0",
            mirror && "scale-x-[-1]",
          )}
        />

        {!showVideo && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[radial-gradient(circle_at_center,rgba(255,255,255,0.05),transparent_65%)]">
            {stream ? (
              <>
                <span className="relative inline-flex items-center justify-center">
                  <span
                    aria-hidden="true"
                    className="absolute rounded-full border-2 border-accent transition-[transform,opacity] duration-200 ease-out"
                    style={{
                      inset: "-6px",
                      opacity: talking && audioEnabled ? 0.55 + audioLevel * 0.45 : 0,
                      transform: `scale(${talking && audioEnabled ? 1 + audioLevel * 0.5 : 0.8})`,
                      boxShadow:
                        "0 0 12px color-mix(in srgb, var(--color-accent) 55%, transparent)",
                    }}
                  />
                  <Avatar
                    name={userName}
                    size={variant === "thumb" ? "md" : "xl"}
                    className="relative z-10"
                  />
                </span>
                <p
                  className={cn(
                    "max-w-[85%] truncate font-medium text-muted",
                    variant === "thumb" ? "text-[10px]" : "text-sm",
                  )}
                >
                  {userName}
                </p>
              </>
            ) : (
              <>
                <Avatar name={userName} size={variant === "thumb" ? "sm" : "lg"} />
                <div className="flex items-center gap-1.5 text-muted">
                  <Loader2
                    className={cn("animate-spin", variant === "thumb" ? "h-3 w-3" : "h-4 w-4")}
                  />
                  <span className={variant === "thumb" ? "text-[10px]" : "text-xs"}>
                    Connecting…
                  </span>
                </div>
              </>
            )}
          </div>
        )}

        {isScreenShare && !isThumb && (
          <div className="absolute left-2 top-2 rounded-full border border-white/10 bg-black/60 px-2.5 py-1 text-[11px] font-medium text-white backdrop-blur">
            Presenting
          </div>
        )}

        <div
          className={cn(
            "absolute inset-x-0 bottom-0 flex items-end justify-between gap-2 bg-gradient-to-t from-black/70 via-black/20 to-transparent",
            isThumb ? "p-1.5" : "p-2.5",
          )}
        >
          <span
            className={cn(
              "max-w-[70%] truncate rounded-md bg-black/60 font-medium text-white backdrop-blur-sm",
              isThumb ? "px-1.5 py-0.5 text-[10px]" : "px-2 py-1 text-xs",
            )}
          >
            {userName}
          </span>

          <div className="flex shrink-0 items-center gap-1">
            {handRaised && (
              <span
                className={cn(
                  "inline-flex items-center justify-center rounded-full bg-warning-strong text-[#201a00] border-2 border-white",
                  isThumb ? "h-5 w-5" : "h-6 w-6",
                )}
                title="Hand raised"
              >
                <Hand className={cn(isThumb ? "h-4 w-4" : "h-5 w-5", "animate-hand-raised")} />
              </span>
            )}
            {!audioEnabled && (
              <span
                className={cn(
                  "inline-flex items-center justify-center rounded-full bg-danger-strong text-white",
                  isThumb ? "h-5 w-5" : "h-6 w-6",
                )}
                title={audioMutedByHost ? "Microphone muted by host" : "Microphone off"}
              >
                <MicOff className={isThumb ? "h-3 w-3" : "h-3.5 w-3.5"} />
              </span>
            )}
            {!videoEnabled && (
              <span
                className={cn(
                  "inline-flex items-center justify-center rounded-full bg-surface-hover text-foreground",
                  isThumb ? "h-5 w-5" : "h-6 w-6",
                )}
                title={videoMutedByHost ? "Camera turned off by host" : "Camera off"}
              >
                <VideoOff className={isThumb ? "h-3 w-3" : "h-3.5 w-3.5"} />
              </span>
            )}
          </div>
        </div>
      </div>

      {!isThumb && onExpand && (
        <div
          className={cn(
            "absolute right-2 top-2 flex items-center gap-1 transition-opacity",
            isExpanded || menuOpen || qualityOpen
              ? "opacity-100"
              : "opacity-0 focus-within:opacity-100 group-hover:opacity-100",
          )}
        >
          <Tooltip label={isExpanded ? "Back to grid" : "Expand"}>
            <IconButton
              size="sm"
              tone="ghost"
              label={isExpanded ? "Back to grid" : "Expand"}
              className="border border-white/10 bg-black/60 text-white backdrop-blur hover:bg-black/80"
              onClick={(event) => {
                event.stopPropagation();
                onExpand();
              }}
            >
              {isExpanded ? <Minimize2 /> : <Maximize2 />}
            </IconButton>
          </Tooltip>

          {!compact && (
            <div className="relative">
              <Tooltip label="More options">
                <IconButton
                  size="sm"
                  tone="ghost"
                  label="More options"
                  className="border border-white/10 bg-black/60 text-white backdrop-blur hover:bg-black/80"
                  onClick={(event) => {
                    event.stopPropagation();
                    setMenuOpen((open) => !open);
                  }}
                >
                  <MoreVertical />
                </IconButton>
              </Tooltip>

              {menuOpen && (
                <div className="absolute right-0 top-[calc(100%+6px)] z-30 w-60 animate-fade-in overflow-hidden rounded-xl border border-white/10 bg-surface-raised py-1 shadow-elevated">
                  {onTakeScreenshot && showVideo && (
                    <MenuItem icon={Camera} onClick={handleTakeScreenshot}>
                      Take screenshot
                    </MenuItem>
                  )}

                  {!isLocal && isHost && !isScreenShare && (onModerateUserMedia || onKickUser) && (
                    <>
                      <div className="my-1 h-px bg-white/10" />

                      {onModerateUserMedia && (
                        <MenuItem
                          icon={audioMutedByHost ? Mic : MicOff}
                          onClick={() => {
                            onModerateUserMedia(userId, "audio", !audioMutedByHost);
                            closeMenu();
                          }}
                        >
                          {audioMutedByHost ? "Allow microphone" : "Mute microphone"}
                        </MenuItem>
                      )}

                      {onModerateUserMedia && (
                        <MenuItem
                          icon={videoMutedByHost ? Video : VideoOff}
                          onClick={() => {
                            onModerateUserMedia(userId, "video", !videoMutedByHost);
                            closeMenu();
                          }}
                        >
                          {videoMutedByHost ? "Allow camera" : "Turn off camera"}
                        </MenuItem>
                      )}

                      {onKickUser && (
                        <MenuItem
                          icon={UserX}
                          destructive
                          onClick={() => {
                            onKickUser(userId);
                            closeMenu();
                          }}
                        >
                          Kick user
                        </MenuItem>
                      )}
                    </>
                  )}

                  {feedId && (isLocal ? onConfigureFeed : onConfigureFeedSubscription) && (
                    <>
                      <div className="my-1 h-px bg-white/10" />
                      {isLocal ? (
                        <>
                          <MenuItem
                            icon={SlidersHorizontal}
                            onClick={() => setQualityOpen((open) => !open)}
                          >
                            Quality settings
                          </MenuItem>
                          {qualityOpen && (
                            <div className="px-3 pb-2 pt-1">
                              <p className="mb-1.5 text-xs text-muted">
                                Select the quality levels to publish.
                              </p>
                              <div className="space-y-1">
                                {["h", "m", "l"].map((resolution) => (
                                  <label
                                    key={resolution}
                                    className="flex cursor-pointer items-center gap-2 rounded-md px-1 py-0.5 text-sm text-muted-strong hover:bg-white/5"
                                  >
                                    <input
                                      type="checkbox"
                                      checked={tempResolutions.includes(resolution)}
                                      onChange={() =>
                                        setTempResolutions((current) =>
                                          current.includes(resolution)
                                            ? current.filter((value) => value !== resolution)
                                            : [...current, resolution],
                                        )
                                      }
                                      className="accent-accent"
                                    />
                                    {resolutionLabels[resolution]} quality
                                  </label>
                                ))}
                              </div>
                              <div className="mt-2 flex gap-1.5">
                                <button
                                  type="button"
                                  onClick={handleSaveSimulcast}
                                  className="inline-flex flex-1 items-center justify-center gap-1 rounded-md bg-accent px-2 py-1.5 text-xs font-semibold text-canvas hover:bg-accent-strong"
                                >
                                  <Check className="h-3.5 w-3.5" />
                                  Save
                                </button>
                                <button
                                  type="button"
                                  onClick={closeMenu}
                                  className="inline-flex flex-1 items-center justify-center gap-1 rounded-md bg-surface-hover px-2 py-1.5 text-xs font-semibold text-foreground hover:bg-white/10"
                                >
                                  <X className="h-3.5 w-3.5" />
                                  Cancel
                                </button>
                              </div>
                            </div>
                          )}
                        </>
                      ) : (
                        <div className="px-3 py-1.5">
                          <p className="mb-1.5 text-xs font-medium text-muted">Video quality</p>
                          {availableResolutions.length > 0 ? (
                            <div className="space-y-1">
                              {availableResolutions.map((resolution) => (
                                <label
                                  key={resolution}
                                  className="flex cursor-pointer items-center gap-2 rounded-md px-1 py-0.5 text-sm text-muted-strong hover:bg-white/5"
                                >
                                  <input
                                    type="radio"
                                    name={`quality-${feedId}`}
                                    value={resolution}
                                    checked={tempSubscriptionResolution === resolution}
                                    onChange={() => handleSubscriptionChange(resolution)}
                                    className="accent-accent"
                                  />
                                  {resolutionLabels[resolution]} quality
                                </label>
                              ))}
                            </div>
                          ) : (
                            <p className="text-xs italic text-muted">
                              No quality options available
                            </p>
                          )}
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {(menuOpen || qualityOpen) && (
        <button
          type="button"
          aria-label="Close menu"
          className="fixed inset-0 z-20 cursor-default"
          onClick={(event) => {
            event.stopPropagation();
            closeMenu();
          }}
        />
      )}
    </div>
  );
});

export default VideoFeed;
