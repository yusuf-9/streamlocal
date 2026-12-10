import { useEffect, useMemo, useState } from "react";
import { Video } from "lucide-react";
import VideoFeed from "./VideoFeed";

function feedKey(feed) {
  return `${feed.isLocal ? "local" : "remote"}:${feed.feedId || feed.id}`;
}

function gridColumns(count) {
  if (count <= 1) return "grid-cols-1";
  if (count <= 2) return "grid-cols-1 sm:grid-cols-2";
  if (count <= 4) return "grid-cols-2";
  if (count <= 6) return "grid-cols-2 md:grid-cols-3";
  if (count <= 9) return "grid-cols-3";
  if (count <= 12) return "grid-cols-3 xl:grid-cols-4";
  if (count <= 20) return "grid-cols-4 xl:grid-cols-5";
  return "grid-cols-4 xl:grid-cols-6";
}

export function VideoGrid({
  feeds,
  members,
  isHost,
  onTakeScreenshot,
  onModerateUserMedia,
  onKickUser,
  onConfigureFeed,
  onConfigureFeedSubscription,
}) {
  const [expandedKey, setExpandedKey] = useState(null);

  const screenshare = useMemo(() => feeds.find((feed) => feed.feedType === "screenshare"), [feeds]);
  const screenshareKey = screenshare ? feedKey(screenshare) : null;

  useEffect(() => {
    if (screenshareKey) {
      setExpandedKey(screenshareKey);
    }
  }, [screenshareKey]);

  const getMemberName = (feed) => {
    if (feed.isLocal) {
      return feed.feedType === "screenshare" ? "Your screen" : "You";
    }

    const member = members.find((item) => item.id === feed.userId);
    const name = member ? member.name : `User ${feed.userId}`;
    return feed.feedType === "screenshare" ? `${name}'s screen` : name;
  };

  const handleExpand = (feed) => {
    const key = feedKey(feed);
    setExpandedKey((current) => (current === key ? null : key));
  };

  if (feeds.length === 0) {
    return (
      <div className="flex h-full items-center justify-center rounded-2xl border border-dashed border-white/10 bg-surface/30">
        <div className="text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-surface-raised text-muted ring-1 ring-white/10">
            <Video className="h-6 w-6" />
          </div>
          <p className="mt-4 text-sm font-medium text-foreground">No active streams</p>
          <p className="mt-1 text-xs text-muted">Your camera will appear here once connected.</p>
        </div>
      </div>
    );
  }

  const expandedFeed = expandedKey ? feeds.find((feed) => feedKey(feed) === expandedKey) : null;
  const otherFeeds = expandedFeed ? feeds.filter((feed) => feedKey(feed) !== expandedKey) : [];
  const compact = feeds.length > 6;

  const renderFeed = (feed, variant = "grid", isExpanded = false) => (
    <VideoFeed
      key={feedKey(feed)}
      feed={feed}
      userName={getMemberName(feed)}
      isHost={isHost}
      variant={variant}
      isExpanded={isExpanded}
      compact={compact && variant === "grid" && !isExpanded}
      onExpand={() => handleExpand(feed)}
      onTakeScreenshot={onTakeScreenshot}
      onModerateUserMedia={onModerateUserMedia}
      onKickUser={onKickUser}
      onConfigureFeed={onConfigureFeed}
      onConfigureFeedSubscription={onConfigureFeedSubscription}
    />
  );

  if (expandedFeed) {
    return (
      <div className="flex h-full min-h-0 flex-col gap-2 md:flex-row">
        <div className="min-h-0 flex-1">{renderFeed(expandedFeed, "grid", true)}</div>

        {otherFeeds.length > 0 && (
          <div className="scrollbar-none flex shrink-0 gap-2 overflow-x-auto pb-1 md:w-44 md:flex-col md:overflow-y-auto md:overflow-x-hidden md:pb-0">
            {otherFeeds.map((feed) => renderFeed(feed, "thumb"))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className={`grid h-full min-h-0 auto-rows-fr gap-2 ${gridColumns(feeds.length)}`}>
      {feeds.map((feed) => renderFeed(feed))}
    </div>
  );
}
