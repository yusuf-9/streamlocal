import { useEffect, useMemo, useRef, useState } from "react";
import { EVENTS } from "@meetrix/shared";
import useStore from "../../../store";
import { captureFeedScreenshot } from "../utils";
import { ChatDrawer } from "./ChatDrawer";
import { ControlBar } from "./ControlBar";
import { VideoGrid } from "./video-chat/components/VideoGrid";

export function CallView() {
  const {
    members,
    messages,
    user,
    roomManager,
    localFeeds,
    remoteFeeds,
    addLocalFeed,
    removeLocalFeed,
    updateLocalFeed,
    addReaction,
    addNotification,
  } = useStore();

  const [chatOpen, setChatOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const lastSeenCount = useRef(messages.length);

  const isHost = user?.isHost || false;
  const primaryLocalFeed = localFeeds.find((feed) => feed.feedType === "camera") || localFeeds[0];
  const screenFeed = localFeeds.find((feed) => feed.feedType === "screenshare");
  const isAudioEnabled = primaryLocalFeed?.audioEnabled ?? true;
  const isVideoEnabled = primaryLocalFeed?.videoEnabled ?? true;
  const isScreenSharing = Boolean(screenFeed);
  const isHandRaised = Boolean(primaryLocalFeed?.handRaised);
  const isAudioModerated = Boolean(primaryLocalFeed?.audioMutedByHost);
  const isVideoModerated = Boolean(primaryLocalFeed?.videoMutedByHost);
  const canToggleMedia = Boolean(primaryLocalFeed?.feedId);

  const allFeeds = useMemo(() => [...localFeeds, ...remoteFeeds], [localFeeds, remoteFeeds]);
  const raisedHandCount = useMemo(
    () => allFeeds.filter((feed) => feed.handRaised).length,
    [allFeeds],
  );

  useEffect(() => {
    if (chatOpen) {
      lastSeenCount.current = messages.length;
      setUnreadCount(0);
      return;
    }

    if (messages.length > lastSeenCount.current) {
      const incoming = messages
        .slice(lastSeenCount.current)
        .filter((message) => message.userId !== user?.id && !message.pending);
      if (incoming.length > 0) {
        setUnreadCount((count) => count + incoming.length);
      }
      lastSeenCount.current = messages.length;
    }
  }, [chatOpen, messages, user?.id]);

  const handleAudioToggle = () => {
    if (!primaryLocalFeed?.feedId || !roomManager) return;
    if (isAudioModerated) return;

    const nextAudioState = !isAudioEnabled;
    roomManager.sendMessage(EVENTS.TOGGLE_MEDIA_STREAM, {
      feedId: primaryLocalFeed.feedId,
      audio: nextAudioState,
      video: isVideoEnabled,
    });
    updateLocalFeed(primaryLocalFeed.feedId, { audioEnabled: nextAudioState });
  };

  const handleVideoToggle = () => {
    if (!primaryLocalFeed?.feedId || !roomManager) return;
    if (isVideoModerated) return;

    const nextVideoState = !isVideoEnabled;
    roomManager.sendMessage(EVENTS.TOGGLE_MEDIA_STREAM, {
      feedId: primaryLocalFeed.feedId,
      audio: isAudioEnabled,
      video: nextVideoState,
    });
    updateLocalFeed(primaryLocalFeed.feedId, { videoEnabled: nextVideoState });
  };

  const handleStartScreenShare = async () => {
    if (!roomManager || isScreenSharing) return;

    try {
      const screenStream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: true,
      });

      roomManager.tempScreenStream = screenStream;

      addLocalFeed({
        id: `local-screen-${Date.now()}`,
        feedId: null,
        userId: user?.id,
        feedType: "screenshare",
        audioEnabled: true,
        videoEnabled: true,
        handRaised: false,
        stream: screenStream,
        isLocal: true,
        userName: "Your screen",
      });

      roomManager.joinConferenceAsPublisher({
        feedType: "screenshare",
        audio: true,
        video: true,
      });

      screenStream.getVideoTracks()[0].onended = () => {
        handleStopScreenShare();
      };
    } catch (error) {
      if (error?.name === "NotAllowedError" || error?.name === "AbortError") return;

      console.error("❌ Failed to start screen share:", error);
      addNotification({
        type: "warning",
        title: "Screen share failed",
        message: "We couldn't start sharing your screen.",
        timestamp: Date.now(),
      });
    }
  };

  const handleStopScreenShare = () => {
    const activeScreenFeed = useStore
      .getState()
      .localFeeds.find((feed) => feed.feedType === "screenshare");
    if (!activeScreenFeed) return;

    activeScreenFeed.stream?.getTracks().forEach((track) => track.stop());

    if (activeScreenFeed.feedId && roomManager) {
      roomManager.unpublishFeed(activeScreenFeed.feedId);
    }

    removeLocalFeed(activeScreenFeed.feedId || activeScreenFeed.id);
  };

  const handleScreenShare = () => {
    if (isScreenSharing) {
      handleStopScreenShare();
    } else {
      handleStartScreenShare();
    }
  };

  const handleToggleHand = () => {
    if (!primaryLocalFeed?.feedId || !roomManager) return;

    if (primaryLocalFeed.handRaised) {
      roomManager.lowerHand(primaryLocalFeed.feedId);
      updateLocalFeed(primaryLocalFeed.feedId, { handRaised: false });
    } else {
      roomManager.raiseHand(primaryLocalFeed.feedId);
      updateLocalFeed(primaryLocalFeed.feedId, { handRaised: true });
    }
  };

  const handleReaction = (emoji) => {
    if (roomManager) {
      roomManager.sendReaction(emoji);
    }

    addReaction({
      emoji,
      userId: user?.id,
      feedId: primaryLocalFeed?.feedId || primaryLocalFeed?.id,
      timestamp: Date.now(),
    });
  };

  const handleLeaveCall = () => {
    localFeeds.forEach((feed) => {
      feed.stream?.getTracks().forEach((track) => track.stop());
    });

    if (roomManager) {
      roomManager.leaveConference();
    }

    setChatOpen(false);
  };

  const getMemberName = (userId) => {
    const member = members.find((item) => item.id === userId);
    return member ? member.name : `User ${userId}`;
  };

  const handleTakeScreenshot = async ({ feed, userName, videoElement, mirrored }) => {
    const targetName = feed?.isLocal
      ? feed.feedType === "screenshare"
        ? "your screen"
        : user?.name || "your feed"
      : userName;

    try {
      await captureFeedScreenshot(videoElement, { userName: targetName, mirrored });

      addNotification({
        type: "screenshot",
        title: "Screenshot saved",
        message: `Saved a screenshot of ${targetName}.`,
        timestamp: Date.now(),
      });

      if (roomManager) {
        try {
          await roomManager.sendScreenshotNotification();
        } catch (error) {
          console.warn("Failed to send screenshot notification:", error);
        }
      }
    } catch (error) {
      console.error("Failed to capture screenshot:", error);
      addNotification({
        type: "warning",
        title: "Screenshot failed",
        message: error?.message || "We couldn't capture this feed.",
        timestamp: Date.now(),
      });
    }
  };

  const handleModerateUserMedia = async (userId, mediaType, muted) => {
    if (!roomManager || !isHost) return;

    try {
      await roomManager.moderateUserMedia(userId, mediaType, muted);
    } catch (error) {
      console.error("Failed to moderate user media:", error);
      const label = mediaType === "audio" ? "microphone" : "camera";
      addNotification({
        type: "warning",
        title: "Moderation failed",
        message: `Failed to update ${getMemberName(userId)}'s ${label}`,
        timestamp: Date.now(),
      });
    }
  };

  const handleKickUser = async (userId) => {
    if (!roomManager || !isHost) return;

    try {
      await roomManager.kickUser(userId);
    } catch (error) {
      console.error("Failed to kick user:", error);
      addNotification({
        type: "warning",
        title: "Kick failed",
        message: `Failed to remove ${getMemberName(userId)} from the call`,
        timestamp: Date.now(),
      });
    }
  };

  const handleConfigureFeed = async (feedId, simulcast, resolutions) => {
    if (!roomManager) return;

    try {
      await roomManager.configureFeed(feedId, simulcast, resolutions);
      addNotification({
        type: "success",
        title: "Feed configured",
        message: simulcast ? "Multiple quality streams enabled" : "Single stream mode enabled",
        timestamp: Date.now(),
      });
    } catch (error) {
      console.error("Failed to configure feed:", error);
      addNotification({
        type: "warning",
        title: "Configuration failed",
        message: "Failed to update feed settings",
        timestamp: Date.now(),
      });
    }
  };

  const handleConfigureFeedSubscription = async (feedId, resolution) => {
    if (!roomManager) return;

    try {
      await roomManager.configureFeedSubscription(feedId, resolution);
      addNotification({
        type: "success",
        title: "Subscription updated",
        message: `Switched to ${
          resolution === "h" ? "high" : resolution === "m" ? "medium" : "low"
        } quality`,
        timestamp: Date.now(),
      });
    } catch (error) {
      console.error("Failed to configure feed subscription:", error);
      addNotification({
        type: "warning",
        title: "Configuration failed",
        message: "Failed to update video quality",
        timestamp: Date.now(),
      });
    }
  };

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-canvas">
      <main className="relative min-h-0 flex-1 bg-[#0a0b0d]">
        <div className="absolute inset-0 p-2 sm:p-3">
          <VideoGrid
            feeds={allFeeds}
            members={members}
            isHost={isHost}
            onTakeScreenshot={handleTakeScreenshot}
            onModerateUserMedia={handleModerateUserMedia}
            onKickUser={handleKickUser}
            onConfigureFeed={handleConfigureFeed}
            onConfigureFeedSubscription={handleConfigureFeedSubscription}
          />
        </div>

        <ChatDrawer open={chatOpen} onClose={() => setChatOpen(false)} />
      </main>

      <ControlBar
        isAudioEnabled={isAudioEnabled}
        isVideoEnabled={isVideoEnabled}
        isScreenSharing={isScreenSharing}
        isHandRaised={isHandRaised}
        raisedHandCount={raisedHandCount}
        isAudioModerated={isAudioModerated}
        isVideoModerated={isVideoModerated}
        canToggleMedia={canToggleMedia}
        canRaiseHand={canToggleMedia}
        chatOpen={chatOpen}
        unreadCount={unreadCount}
        onToggleAudio={handleAudioToggle}
        onToggleVideo={handleVideoToggle}
        onToggleScreenShare={handleScreenShare}
        onToggleHand={handleToggleHand}
        onReaction={handleReaction}
        onToggleChat={() => setChatOpen((open) => !open)}
        onLeave={handleLeaveCall}
      />
    </div>
  );
}
