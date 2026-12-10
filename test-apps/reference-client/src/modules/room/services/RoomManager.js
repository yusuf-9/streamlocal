import {
  EVENTS,
  ClientToServerMessageSchema,
  ServerToClientMessageSchema,
  roomIdParamSchema,
} from "@meetrix/shared";
import useStore from "../../../store";
import { goHome } from "../utils";
import { wrapRTCStatsWithDefaultOptions } from "../../../lib/rtcstats-js/rtcstats.js";
import {
  playPositiveAlert,
  playPositiveAlertSelf,
  playNegativeAlert,
  playMessageNotification,
} from "../../../lib/sounds.js";

class RoomManager {
  constructor() {
    // ============================================================================
    // 🎚️ SIMULCAST TOGGLE - Easy Testing Configuration
    // ============================================================================
    // Comment/uncomment ONE of the lines below to disable/enable simulcast:

    this.ENABLE_SIMULCAST = true; // ← SIMULCAST ENABLED (comment this to disable)
    // this.ENABLE_SIMULCAST = false;  // ← SIMULCAST DISABLED (uncomment this to disable)

    // ============================================================================

    this.webSocket = null;
    this.pendingMessages = new Map(); // Track pending messages by temp ID
    this.simulcastMonitors = new Map(); // Track simulcast monitoring intervals
    this.audioLevelMonitors = new Map(); // Track local and remote audio analysers by feed key
    this.audioContext = null;
    this.pauseAudioLevelSync = false;
    this.audioFeedStoreUnsubscribe = useStore.subscribe((state, previousState) => {
      if (
        (!this.pauseAudioLevelSync && state.localFeeds !== previousState.localFeeds) ||
        state.remoteFeeds !== previousState.remoteFeeds
      ) {
        this.syncAudioLevelMonitors(state.localFeeds, state.remoteFeeds);
      }
    });
    this.videoTransceiver = null; // Store reference to video transceiver for simulcast control
    this.simulcastDebugMode = false; // Enable/disable detailed simulcast logging

    this.forceRelayIce = window.location.search.includes("forceRelayIce");
    console.log("🔌 Relay ICE:", this.forceRelayIce);
    this.iceServers = null;
    this.syncAudioLevelMonitors();
  }

  async initializePeerStats() {}

  async connectToWebSocket(userToken) {
    return new Promise((resolve, reject) => {
      try {
        // Construct WebSocket URL with query parameters for authentication
        const rawBase = import.meta.env.VITE_WS_URL || window.location.origin;
        const baseUrl = rawBase.replace(/^http/, "ws");
        const wsUrl = `${baseUrl}/api/socket/?access_token=${encodeURIComponent(userToken)}`;

        console.log(
          "🔌 Connecting to WebSocket:",
          wsUrl.replace(/access_token=[^&]+/, "access_token=***"),
        );

        const ws = new WebSocket(wsUrl);

        const timeout = setTimeout(() => {
          ws.close();
          reject(new Error("WebSocket connection timed out after 10 seconds"));
        }, 10000);

        ws.onopen = () => {
          clearTimeout(timeout);
          console.log("✅ WebSocket connected successfully");
          this.webSocket = ws;
          const trace = wrapRTCStatsWithDefaultOptions();
          // trace.connect(ws);
          resolve(ws);
        };

        ws.onerror = (error) => {
          clearTimeout(timeout);
          console.error("❌ WebSocket error:", error);
          reject(new Error("Failed to connect to WebSocket"));
        };

        ws.onclose = (event) => {
          clearTimeout(timeout);
          console.log(`🔌 WebSocket closed: ${event.code} - ${event.reason}`);
          this.webSocket = null;
        };

        ws.onmessage = (event) => {
          this.handleWebSocketMessage(event);
        };
      } catch (error) {
        console.error("❌ Error creating WebSocket connection:", error);
        reject(error);
      }
    });
  }

  handleWebSocketMessage(event) {
    try {
      const message = JSON.parse(event.data);
      console.log("📨 WebSocket message received:", message);

      const parsed = ServerToClientMessageSchema.safeParse(message);
      if (!parsed.success) {
        console.warn("⚠️ Invalid server WebSocket message:", parsed.error.issues);
      }

      // Handle different message types
      this.routeMessage(parsed.success ? parsed.data : message);
    } catch (error) {
      console.error("❌ Failed to parse WebSocket message:", error);
    }
  }

  routeMessage(message) {
    console.log(`🔄 Routing message:`, { type: message.type });

    switch (message.type) {
      // Connection events
      case EVENTS.CONNECTED:
        this.handleConnected(message.data);
        break;
      case EVENTS.ERROR:
        this.handleError(message.error);
        break;
      case EVENTS.PONG:
        this.handlePong(message.data);
        break;

      // Room events
      case EVENTS.USER_CONNECTED:
        this.handleUserConnected(message.data);
        break;
      case EVENTS.USER_DISCONNECTED:
        this.handleUserDisconnected(message.data);
        break;
      case EVENTS.USER_JOINED_ROOM:
        this.handleUserJoinedRoom(message.data);
        break;
      case EVENTS.USER_LEFT_ROOM:
        this.handleUserLeftRoom(message.data);
        break;

      // Chat events
      case EVENTS.MESSAGE_SENT:
        this.handleMessageSent(message.data);
        break;
      case EVENTS.MESSAGE_RECEIVED:
        this.handleMessageReceived(message.data);
        break;

      // Media/Conference events
      case EVENTS.JOINED_CONFERENCE_AS_PUBLISHER:
        this.handleJoinedConferenceAsPublisher(message.data);
        break;
      case EVENTS.PUBLISHER_WEBRTC_CONNECTION_ESTABLISHED:
        this.handlePublisherWebRTCConnectionEstablished(message.data);
        break;
      case EVENTS.SUBSCRIBER_WEBRTC_CONNECTION_ESTABLISHED:
        this.handleSubscriberWebRTCConnectionEstablished(message.data);
        break;
      case EVENTS.RECEIVE_ANSWER_FOR_PUBLISHING:
        this.handleReceiveAnswerForPublishing(message.data);
        break;
      case EVENTS.SUBSCRIBED_TO_USER_FEED:
        this.handleSubscribedToUserFeed(message.data);
        break;
      case EVENTS.PUBLISHER_LIST:
        this.handlePublisherList(message.data);
        break;
      case EVENTS.PUBLISHER_JOINED_CONFERENCE:
        this.handlePublisherJoinedConference(message.data);
        break;
      case EVENTS.USER_JOINED_CALL:
        this.handleUserJoinedCall(message.data);
        break;
      case EVENTS.USER_LEFT_CALL:
        this.handleUserLeftCall(message.data);
        break;
      case EVENTS.MEDIA_STREAM_TOGGLED:
        this.handleMediaStreamToggled(message.data);
        break;
      case EVENTS.PUBLISHER_TOGGLED_MEDIA_STREAM:
        this.handlePublisherToggledMediaStream(message.data);
        break;
      case EVENTS.FEED_UNPUBLISHED:
        this.handleFeedUnpublished(message.data);
        break;
      case EVENTS.PUBLISHER_UNPUBLISHED_FEED:
        this.handlePublisherUnpublishedFeed(message.data);
        break;
      case EVENTS.LEFT_CONFERENCE:
        this.handleLeftConference(message.data);
        break;
      case EVENTS.USER_LEFT_CONFERENCE:
        this.handleUserLeftConference(message.data);
        break;

      // Interaction events
      case EVENTS.SCREENSHOT_TAKEN:
        this.handleScreenshotTaken(message.data);
        break;
      case EVENTS.SCREENSHOT_TAKEN_BY_USER:
        this.handleScreenshotTakenByUser(message.data);
        break;
      case EVENTS.REACTION_SENT:
        this.handleReactionSent(message.data);
        break;
      case EVENTS.REACTION_RECEIVED:
        this.handleReactionReceived(message.data);
        break;
      case EVENTS.HAND_RAISED:
        this.handleHandRaised(message.data);
        break;
      case EVENTS.HAND_RAISED_BY_USER:
        this.handleHandRaisedByUser(message.data);
        break;
      case EVENTS.HAND_LOWERED:
        this.handleHandLowered(message.data);
        break;
      case EVENTS.HAND_LOWERED_BY_USER:
        this.handleHandLoweredByUser(message.data);
        break;

      // Moderation events
      case EVENTS.KICKED_FROM_CALL:
        this.handleKickedFromCall(message.data);
        break;
      case EVENTS.USER_KICKED_FROM_CALL:
        this.handleUserKickedFromCall(message.data);
        break;
      case EVENTS.USER_MEDIA_MODERATED:
        this.handleUserMediaModerated(message.data);
        break;
      case EVENTS.USER_MEDIA_MODERATED_BY_HOST:
        this.handleUserMediaModeratedByHost(message.data);
        break;

      // Simulcast events
      case EVENTS.FEED_CONFIGURED:
        this.handleFeedConfigured(message.data);
        break;
      case EVENTS.FEED_SUBSCRIPTION_CONFIGURED:
        this.handleFeedSubscriptionConfigured(message.data);
        break;
      case EVENTS.PUBLISHER_CONFIGURED_FEED:
        this.handlePublisherConfiguredFeed(message.data);
        break;

      default:
        console.warn(`❓ Unknown message type: ${message.type}`);
    }
  }

  // Connection event handlers
  handleConnected(data) {
    console.log("✅ Connection confirmed by server:", data);
    // Update user connection status in store
    this.updateUserConnectionStatus(data);
  }

  handleError(errorMessage) {
    console.error("❌ Server error:", errorMessage);
    const { addNotification, conferenceState, updateConferenceState } = useStore.getState();
    const message =
      typeof errorMessage === "string" && errorMessage ? errorMessage : "Something went wrong.";

    if (conferenceState.joinRequestState?.isLoading) {
      updateConferenceState({
        step: "pending",
        joinedConference: false,
        joinRequestState: { isLoading: false, error: message },
      });
      return;
    }

    addNotification({
      type: "warning",
      title: "Action failed",
      message,
      timestamp: Date.now(),
    });
  }

  handlePong(data) {
    console.log("🏓 Pong received:", data);
    // Handle ping/pong for keepalive
  }

  // Room event handlers
  handleUserConnected(data) {
    console.log("👤 User connected:", data);
    // data is UserSchema - update member connection status in store
    this.updateMemberConnectionStatus(data.id, true);
  }

  handleUserDisconnected(data) {
    console.log("👤 User disconnected:", data);
    // data is just the user ID (string)
    this.updateMemberConnectionStatus(data, false);
  }

  handleUserJoinedRoom(data) {
    console.log("🚪 User joined room:", data);
    // data is UserSchema - add new member to store
    this.addMemberToRoom(data);
  }

  handleUserLeftRoom(data) {
    console.log("🚪 User left room:", data);
    // data is just the user ID (string)
    this.removeMemberFromRoom(data);
  }

  // Chat event handlers
  handleMessageSent(data) {
    console.log("📨 Message sent confirmation:", data);
    // Handle message sent confirmation - remove pending status
    this.handleMessageSentConfirmation(data);
  }

  handleMessageReceived(data) {
    console.log("📨 New message received:", data);

    if (data.userId !== useStore.getState().user?.id) {
      playMessageNotification();
    }

    // Add message to store
    this.addMessageToStore(data);
  }

  // Media/Conference event handlers

  handlePublisherWebRTCConnectionEstablished(data) {
    console.log("🔗 Publisher WebRTC connection established:", data);
    // Publisher WebRTC connection is ready
    const store = useStore.getState();
    store.updateConferenceState({ joinRequestState: { isLoading: false, error: null } });
  }

  handleSubscriberWebRTCConnectionEstablished(data) {
    console.log("🔗 Subscriber WebRTC connection established:", data);
    // Subscriber WebRTC connection is ready - stream should be flowing
  }

  handleReceiveAnswerForPublishing(data) {
    console.log("📞 Received answer for publishing:", data);

    // Find the most recent local feed that doesn't have a completed WebRTC connection
    const store = useStore.getState();

    // Look for a feed that has a peer connection but is in "have-local-offer" state
    let targetFeed = null;
    let targetPeerData = null;

    for (const feed of store.localFeeds) {
      if (feed.feedId) {
        const peerData = store.peers.get(feed.feedId);
        if (peerData && peerData.peerConnection && data.jsep) {
          const connectionState = peerData.peerConnection.signalingState;
          console.log(
            `🔍 Feed ${feed.feedId} (${feed.feedType}) connection state: ${connectionState}`,
          );

          // Look for peer connection in "have-local-offer" state (waiting for answer)
          if (connectionState === "have-local-offer") {
            targetFeed = feed;
            targetPeerData = peerData;
            break;
          }
        }
      }
    }

    // Fallback: use the most recent feed with a feedId if no "have-local-offer" found
    if (!targetFeed) {
      // Get the most recently added feed (last in array)
      const feedsWithId = store.localFeeds.filter((f) => f.feedId);
      targetFeed = feedsWithId[feedsWithId.length - 1];
      if (targetFeed) {
        targetPeerData = store.peers.get(targetFeed.feedId);
      }
    }

    if (targetFeed && targetPeerData && targetPeerData.peerConnection && data.jsep) {
      console.log(
        `🎯 Applying answer to ${targetFeed.feedType} feed (feedId: ${targetFeed.feedId})`,
      );
      targetPeerData.peerConnection
        .setRemoteDescription(data.jsep)
        .then(() => {
          console.log(`✅ Set remote description for ${targetFeed.feedType} publisher`);
          store.updateConferenceState({ joinRequestState: { isLoading: false, error: null } });
        })
        .catch((error) => {
          console.error(`❌ Error setting remote description for ${targetFeed.feedType}:`, error);
          store.updateConferenceState({
            joinRequestState: { isLoading: false, error: error.message },
          });
        });
    } else {
      console.error("No suitable local feed found for answer or missing peer connection data");
    }
  }

  handleSubscribedToUserFeed(data) {
    console.log("📺 Subscribed to user feed:", data);

    // Store iceServers from subscription event (may be refreshed)
    if (data.iceServers) {
      this.iceServers = data.iceServers;
      console.log("📡 Stored ICE servers from subscription:", this.iceServers);
    }

    const feedId = data.feedId;
    const handleId = data.handleId;

    // Create subscriber peer connection now that we have the handleId
    // This returns the peerData with the peerConnection
    const peerData = this.createSubscriberPeerConnection(feedId, handleId);
    console.log("📡 Debug: peerData from createSubscriberPeerConnection:", peerData);

    if (peerData && peerData.peerConnection && data.jsep) {
      // Set remote description from server
      peerData.peerConnection
        .setRemoteDescription(data.jsep)
        .then(() => {
          // Create answer
          return peerData.peerConnection.createAnswer();
        })
        .then((answer) => {
          // Set local description
          return peerData.peerConnection.setLocalDescription(answer);
        })
        .then(() => {
          // Send answer to server
          this.sendMessage(EVENTS.SEND_ANSWER_FOR_SUBSCRIBING, {
            feedId,
            jsep: peerData.peerConnection.localDescription,
          });
        })
        .catch((error) => {
          console.error("❌ Error handling subscription:", error);
        });
    } else {
      console.error("Missing peer connection or jsep for feedId:", feedId);
    }
  }

  handlePublisherList(data) {
    console.log("📋 Publisher list received:", data);
    // Update publishers in store
    this.updatePublishersInStore(data);
  }

  handlePublisherJoinedConference(data) {
    console.log("🎥 Publisher joined conference:", data);

    // Add new publisher to remote feeds
    const publisher = data.publisher;
    if (publisher) {
      const store = useStore.getState();
      const publisherId = publisher.id;
      const publisherUserId = publisher.userId;

      console.log("🔍 Processing publisher:", {
        publisherId,
        publisherUserId,
        currentUserId: store.user?.id,
        publisher,
      });

      if (publisherId && publisherUserId) {
        // Check if this is the current user's publisher
        if (publisherUserId !== store.user?.id) {
          console.log("➕ Adding remote publisher:", publisherId);
          // Add userId to publisher object since server doesn't include it
          this.addPublisherToStore({ ...publisher, userId: publisherUserId });
          // Subscribe to the new publisher's feed
          this.subscribeToUserFeed(publisherId);
        } else {
          console.log("⏭️ Skipping own publisher (already handled as local feed):", publisherId);
        }
      } else {
        console.warn("❌ Invalid publisher data:", { publisherId, publisherUserId, publisher });
      }
    } else {
      console.warn("❌ No publishers in PUBLISHER_JOINED_CONFERENCE event:", data);
    }
  }

  handleUserJoinedCall(data) {
    console.log("📞 User joined call:", data);
    // data is { userId: string }
    this.updateMemberCallStatus(data.userId, true);

    if (data.userId !== useStore.getState().user?.id) {
      playPositiveAlert();
    }
  }

  handleUserLeftCall(data) {
    console.log("📞 User left call:", data);
    // data is { userId: string }
    this.updateMemberCallStatus(data.userId, false);
    // Negative alert is now played on USER_LEFT_CONFERENCE
  }

  handleMediaStreamToggled(data) {
    console.log("🎵 Media stream toggled:", data);
    this.updatePublisherMediaStatus(data);
  }

  handlePublisherToggledMediaStream(data) {
    console.log("🎵 Publisher toggled media stream:", data);
    // Update publisher media status in store
    this.updatePublisherMediaStatus(data);
  }

  getAudioLevelMonitorKey(feed) {
    return `${feed.isLocal ? "local" : "remote"}:${feed.feedId ?? feed.id}`;
  }

  updateFeedAudioLevel(feed, updates) {
    const store = useStore.getState();
    if (feed.isLocal) {
      store.updateLocalFeed(feed.feedId ?? feed.id, updates);
    } else if (feed.feedId) {
      store.updateRemoteFeed(feed.feedId, updates);
    }
  }

  syncAudioLevelMonitors(
    localFeeds = useStore.getState().localFeeds,
    remoteFeeds = useStore.getState().remoteFeeds,
  ) {
    if (this.pauseAudioLevelSync) return;

    const store = useStore.getState();
    const activeMonitorKeys = new Set();

    [...localFeeds, ...remoteFeeds].forEach((feed) => {
      if (feed.feedType === "screenshare") return;
      const monitorKey = this.getAudioLevelMonitorKey(feed);
      activeMonitorKeys.add(monitorKey);

      if (feed.audioEnabled === false) {
        if (this.audioLevelMonitors.has(monitorKey)) this.stopAudioLevelMonitor(monitorKey);
        else if (feed.talking || feed.audioLevel) {
          this.updateFeedAudioLevel(feed, { talking: false, audioLevel: 0 });
        }
        return;
      }

      const peerStream = feed.isLocal ? null : store.peers.get(`sub-${feed.feedId}`)?.remoteStream;
      const monitorStream = this.audioLevelMonitors.get(monitorKey)?.stream;
      const stream = feed.stream || peerStream || monitorStream;
      if (stream) {
        if (feed.stream !== stream) {
          this.updateFeedAudioLevel(feed, { stream });
        }
        this.startAudioLevelMonitor(monitorKey, feed, stream);
      } else if (this.audioLevelMonitors.has(monitorKey)) {
        this.stopAudioLevelMonitor(monitorKey);
      }
    });

    for (const monitorKey of this.audioLevelMonitors.keys()) {
      if (!activeMonitorKeys.has(monitorKey)) this.stopAudioLevelMonitor(monitorKey);
    }
  }

  startAudioLevelMonitor(monitorKey, feed, stream) {
    const audioTracks = stream?.getAudioTracks?.() || [];
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!audioTracks.length || !AudioContextClass) {
      this.stopAudioLevelMonitor(monitorKey);
      return;
    }

    const existingMonitor = this.audioLevelMonitors.get(monitorKey);
    if (existingMonitor?.stream === stream) {
      existingMonitor.feed = feed;
      return;
    }
    this.stopAudioLevelMonitor(monitorKey);

    try {
      this.audioContext ||= new AudioContextClass();
      const context = this.audioContext;
      const source = context.createMediaStreamSource(stream);
      const analyser = context.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.5;
      const silentGain = context.createGain();
      silentGain.gain.value = 0;
      source.connect(analyser);
      analyser.connect(silentGain);
      silentGain.connect(context.destination);

      const monitor = {
        feed,
        stream,
        source,
        analyser,
        silentGain,
        samples: new Float32Array(analyser.fftSize),
        animationFrame: 0,
        lastSampleAt: 0,
        aboveThresholdSince: null,
        belowThresholdSince: null,
        talking: false,
        audioLevel: 0,
        lastStoreUpdateAt: 0,
      };
      this.audioLevelMonitors.set(monitorKey, monitor);
      console.log(`🎚️ Started client audio analysis for feed ${monitorKey}`);

      context.resume().catch((error) => {
        console.warn("Could not resume audio analysis context:", error);
      });

      const sampleAudio = (timestamp) => {
        if (this.audioLevelMonitors.get(monitorKey) !== monitor) return;

        if (timestamp - monitor.lastSampleAt >= 50) {
          monitor.lastSampleAt = timestamp;
          const currentTracks = stream.getAudioTracks();
          let audioLevel = 0;
          if (
            !currentTracks.length ||
            currentTracks.every((track) => !track.enabled || track.readyState !== "live")
          ) {
            monitor.aboveThresholdSince = null;
            monitor.belowThresholdSince = timestamp;
          } else {
            analyser.getFloatTimeDomainData(monitor.samples);
            let sumSquares = 0;
            for (const sample of monitor.samples) sumSquares += sample * sample;
            const rms = Math.sqrt(sumSquares / monitor.samples.length);
            const decibels = 20 * Math.log10(Math.max(rms, 0.00001));
            audioLevel = Math.max(0, Math.min(1, (decibels + 60) / 40));
            monitor.audioLevel = audioLevel;

            if (decibels >= -45) {
              monitor.belowThresholdSince = null;
              monitor.aboveThresholdSince ??= timestamp;
            } else if (decibels <= -52) {
              monitor.aboveThresholdSince = null;
              monitor.belowThresholdSince ??= timestamp;
            } else {
              monitor.aboveThresholdSince = null;
              monitor.belowThresholdSince = null;
            }
          }

          if (
            !monitor.talking &&
            monitor.aboveThresholdSince !== null &&
            timestamp - monitor.aboveThresholdSince >= 120
          ) {
            monitor.talking = true;
            monitor.lastStoreUpdateAt = timestamp;
            this.updateFeedAudioLevel(monitor.feed, { talking: true, audioLevel });
          } else if (
            monitor.talking &&
            monitor.belowThresholdSince !== null &&
            timestamp - monitor.belowThresholdSince >= 300
          ) {
            monitor.talking = false;
            this.updateFeedAudioLevel(monitor.feed, { talking: false, audioLevel: 0 });
            monitor.audioLevel = 0;
          }

          if (monitor.talking && timestamp - monitor.lastStoreUpdateAt >= 100) {
            monitor.lastStoreUpdateAt = timestamp;
            this.updateFeedAudioLevel(monitor.feed, { audioLevel });
          }
        }

        monitor.animationFrame = requestAnimationFrame(sampleAudio);
      };

      monitor.animationFrame = requestAnimationFrame(sampleAudio);
    } catch (error) {
      console.warn(`Could not start audio analysis for feed ${monitorKey}:`, error);
    }
  }

  stopAudioLevelMonitor(monitorKey) {
    const monitor = this.audioLevelMonitors.get(monitorKey);
    if (!monitor) return;

    cancelAnimationFrame(monitor.animationFrame);
    monitor.source.disconnect();
    monitor.analyser.disconnect();
    monitor.silentGain.disconnect();
    this.audioLevelMonitors.delete(monitorKey);
    console.log(`🎚️ Stopped client audio analysis for feed ${monitorKey}`);
    this.updateFeedAudioLevel(monitor.feed, { talking: false, audioLevel: 0 });
  }

  stopAllAudioLevelMonitors() {
    this.pauseAudioLevelSync = true;
    try {
      for (const monitorKey of this.audioLevelMonitors.keys()) {
        this.stopAudioLevelMonitor(monitorKey);
      }

      if (this.audioContext && this.audioContext.state !== "closed") {
        this.audioContext.close().catch((error) => {
          console.warn("Could not close audio analysis context:", error);
        });
      }
      this.audioContext = null;
    } finally {
      this.pauseAudioLevelSync = false;
    }
  }

  handleFeedUnpublished(data) {
    console.log("📺 Feed unpublished:", data);
    const feedId = data.feedId;
    const store = useStore.getState();

    // Find and remove the local feed
    const localFeed = store.localFeeds.find((f) => f.feedId === feedId);
    if (localFeed) {
      // Close the peer connection
      const peerData = store.peers.get(feedId);
      if (peerData && peerData.peerConnection) {
        peerData.peerConnection.close();
        store.removePeer(feedId);
      }

      // Remove the local feed from store
      store.removeLocalFeed(feedId);
      console.log(`🗑️ Removed local ${localFeed.feedType} feed:`, feedId);
    }
  }

  handlePublisherUnpublishedFeed(data) {
    console.log("📺 Publisher unpublished feed:", data);
    // Remove publisher from store
    this.removePublisherFromStore(data.feedId);
  }

  handleLeftConference(data) {
    console.log("🚪 Left conference:", data);

    const store = useStore.getState();

    // Clean up simulcast monitoring
    this.cleanupSimulcastMonitoring();
    this.stopAllAudioLevelMonitors();

    // Clean up all peer connections
    store.peers.forEach((peerData) => {
      if (peerData.peerConnection) {
        peerData.peerConnection.close();
      }
    });

    // Stop any local media tracks so camera/microphone don't stay active after removal
    store.localFeeds.forEach((feed) => {
      feed.stream?.getTracks?.().forEach((track) => track.stop());
    });

    // Reset all conference-related state
    store.setPeers(new Map());
    store.setLocalFeeds([]);
    store.setRemoteFeeds([]);
    store.updateConferenceState({
      step: "pending",
      joinedConference: false,
      joinRequestState: { isLoading: false, error: null },
    });

    // Clean up transceiver references
    this.videoTransceiver = null;
  }

  handleUserLeftConference(data) {
    console.log("🚪 User left conference:", data);

    const store = useStore.getState();
    const userId = data.userId;

    // Update user conference status
    this.updateMemberCallStatus(userId, false);

    // Play negative alert for other users in the room (excluding the leaver)
    if (userId !== useStore.getState().user?.id) {
      playNegativeAlert();
    }

    // Find and remove all feeds belonging to this user
    const userFeeds = store.remoteFeeds.filter((feed) => feed.userId === userId);

    userFeeds.forEach((feed) => {
      if (feed.feedId) {
        // Close and remove subscriber peer connection
        const subscriberPeerData = store.peers.get(`sub-${feed.feedId}`);
        if (subscriberPeerData && subscriberPeerData.peerConnection) {
          console.log(`🔌 Closing subscriber peer connection for feedId: ${feed.feedId}`);
          subscriberPeerData.peerConnection.close();
          store.removePeer(`sub-${feed.feedId}`);
        }

        // Remove the remote feed
        console.log(`🗑️ Removing remote feed for user ${userId}, feedId: ${feed.feedId}`);
        store.removeRemoteFeed(feed.feedId);
      }
    });

    console.log(`✅ Cleaned up ${userFeeds.length} feeds for user ${userId} who left conference`);
  }

  // Interaction event handlers
  handleScreenshotTaken(data) {
    console.log("📸 Screenshot taken:", data);
    // Handle screenshot notification response
  }

  handleScreenshotTakenByUser(data) {
    console.log("📸 Screenshot taken by user:", data);
    const { addNotification, members } = useStore.getState();

    // Find user name
    const user = members.find((m) => m.id === data.userId);
    const userName = user ? user.name : `User ${data.userId}`;

    // Show screenshot notification to all users in the room
    addNotification({
      type: "screenshot",
      title: "Screenshot Taken",
      message: `${userName} took a screenshot`,
      timestamp: Date.now(),
    });
  }

  handleReactionSent(data) {
    console.log("😀 Reaction sent:", data);
    // Handle reaction sent response
  }

  handleReactionReceived(data) {
    console.log("😀 Reaction received:", data);
    const { addReaction, localFeeds, remoteFeeds } = useStore.getState();

    // Find the primary feed for this user (prefer camera feed over screenshare)
    const allFeeds = [...localFeeds, ...remoteFeeds];
    let userFeed = allFeeds.find((f) => f.userId === data.userId && f.feedType === "camera");

    // If no camera feed, use any feed from this user
    if (!userFeed) {
      userFeed = allFeeds.find((f) => f.userId === data.userId);
    }

    // Add reaction to store with the found feedId
    addReaction({
      emoji: data.reaction,
      userId: data.userId,
      feedId: userFeed?.feedId || null,
      timestamp: Date.now(),
    });
  }

  handleHandRaised(data) {
    console.log("✋ Hand raised:", data);
    // Handle hand raise response
  }

  handleHandRaisedByUser(data) {
    console.log("✋ Hand raised by user:", data);
    // Update member hand raised status
    this.updateMemberHandRaisedStatus(data.userId, true);
  }

  handleHandLowered(data) {
    console.log("👇 Hand lowered:", data);
    // Handle hand lower response
  }

  handleHandLoweredByUser(data) {
    console.log("👇 Hand lowered by user:", data);
    // Update member hand raised status
    this.updateMemberHandRaisedStatus(data.userId, false);
  }

  // Moderation event handlers
  updateFeedsMediaModeration(feeds, data, updateFeed) {
    const affectedFeeds = feeds.filter((feed) =>
      data.feedId ? feed.feedId === data.feedId : feed.userId === data.userId,
    );

    affectedFeeds.forEach((feed) => {
      updateFeed(feed.feedId, {
        audioEnabled: data.audio,
        videoEnabled: data.video,
        audioMutedByHost: data.audioMutedByHost,
        videoMutedByHost: data.videoMutedByHost,
      });

      if (data.mediaType === "audio") {
        feed.stream?.getAudioTracks?.().forEach((track) => {
          track.enabled = !data.audioMutedByHost;
        });
      } else if (data.mediaType === "video") {
        feed.stream?.getVideoTracks?.().forEach((track) => {
          track.enabled = !data.videoMutedByHost;
        });
      }
    });

    return affectedFeeds;
  }

  handleUserMediaModerated(data) {
    console.log("🎛️ Your media was moderated:", data);
    const { addNotification, localFeeds, updateLocalFeed } = useStore.getState();

    this.updateFeedsMediaModeration(localFeeds, data, updateLocalFeed);

    const isAudio = data.mediaType === "audio";
    const isMuted = isAudio ? data.audioMutedByHost : data.videoMutedByHost;
    const mediaName = isAudio ? "microphone" : "camera";
    const MediaName = isAudio ? "Microphone" : "Camera";

    addNotification({
      type: isMuted ? "moderation" : "success",
      title: isMuted ? `${MediaName} disabled by host` : `${MediaName} allowed by host`,
      message: isMuted
        ? isAudio
          ? `The host muted your ${mediaName}. You can't unmute it until the host allows it.`
          : `The host turned off your ${mediaName}. You can't turn it back on until the host allows it.`
        : isAudio
          ? `The host allowed you to unmute your ${mediaName}.`
          : `The host allowed you to turn your ${mediaName} back on.`,
      timestamp: Date.now(),
    });
  }

  handleUserMediaModeratedByHost(data) {
    console.log("🎛️ User media moderated by host:", data);
    const { addNotification, remoteFeeds, updateRemoteFeed, members, user } = useStore.getState();

    this.updateFeedsMediaModeration(remoteFeeds, data, updateRemoteFeed);

    const member = members.find((item) => item.id === data.userId);
    const userName = member ? member.name : `User ${data.userId}`;
    const isAudio = data.mediaType === "audio";
    const isMuted = isAudio ? data.audioMutedByHost : data.videoMutedByHost;
    const mediaName = isAudio ? "microphone" : "camera";
    const MediaName = isAudio ? "Microphone" : "Camera";
    const isHost = user?.id === data.hostId;

    let title;
    let message;

    if (isMuted) {
      title = `${MediaName} ${isAudio ? "muted" : "turned off"}`;
      message = isHost
        ? isAudio
          ? `You muted ${userName}'s ${mediaName}.`
          : `You turned off ${userName}'s ${mediaName}.`
        : isAudio
          ? `The host muted ${userName}'s ${mediaName}.`
          : `The host turned off ${userName}'s ${mediaName}.`;
    } else {
      title = `${MediaName} allowed`;
      message = isHost
        ? isAudio
          ? `You allowed ${userName} to unmute their ${mediaName}.`
          : `You allowed ${userName} to turn their ${mediaName} back on.`
        : isAudio
          ? `The host allowed ${userName} to unmute their ${mediaName}.`
          : `The host allowed ${userName} to turn their ${mediaName} back on.`;
    }

    addNotification({
      type: isMuted ? "moderation" : "success",
      title,
      message,
      timestamp: Date.now(),
    });
  }

  handleKickedFromCall(data) {
    console.log("👢 Kicked from call:", data);
    const { addNotification } = useStore.getState();

    addNotification({
      type: "warning",
      title: "Removed by host",
      message: "You were removed from the room by the host and can't rejoin.",
      timestamp: Date.now(),
    });
  }

  handleUserKickedFromCall(data) {
    console.log("👢 User kicked from call:", data);
    const { addNotification, members, user } = useStore.getState();

    const member = members.find((item) => item.id === data.userId);
    const userName = member ? member.name : `User ${data.userId}`;
    const isHost = user?.id === data.hostId;

    addNotification({
      type: "moderation",
      title: "User kicked",
      message: isHost
        ? `You kicked ${userName} from the room.`
        : `${userName} was kicked from the room by the host.`,
      timestamp: Date.now(),
    });
  }

  // Simulcast event handlers
  handleFeedConfigured(data) {
    console.log("⚙️ Feed configured:", data);
    // data: { feedId: number, simulcast: boolean, resolutions: Array<"h"|"m"|"l"> | null }
    const { feedId, simulcast, resolutions } = data;
    const store = useStore.getState();

    // Update local feed with new simulcast configuration
    store.updateLocalFeed(feedId, {
      simulcastEnabled: simulcast,
      simulcastResolutions: resolutions,
    });

    console.log(`🔄 Updated local feed ${feedId} simulcast config:`, { simulcast, resolutions });
  }

  handleFeedSubscriptionConfigured(data) {
    console.log("📺 Feed subscription configured:", data);
    // data: { feedId: number, resolution: "h"|"m"|"l" }
    const { feedId, resolution } = data;

    // Update subscription state - this could be stored in a separate subscription map
    // For now, we'll just log the confirmation
    console.log(`✅ Subscription to feed ${feedId} configured to resolution: ${resolution}`);
  }

  handlePublisherConfiguredFeed(data) {
    console.log("🎥 Publisher configured feed:", data);
    // data: { feedId: number, userId: string, simulcast: boolean, resolutions: Array<"h"|"m"|"l"> | null }
    const { feedId, userId, simulcast, resolutions } = data;
    const store = useStore.getState();

    // Update remote feed with new simulcast configuration
    store.updateRemoteFeed(feedId, {
      simulcastEnabled: simulcast,
      simulcastResolutions: resolutions,
    });

    console.log(`🔄 Updated remote feed ${feedId} (user: ${userId}) simulcast config:`, {
      simulcast,
      resolutions,
    });
  }

  // Helper methods to interact with store (these will be implemented later)
  updateUserConnectionStatus(userData) {
    const store = useStore.getState();

    // Update the current user's connected status
    store.setUser({ ...store.user, connected: true });

    // Also update the user in members array
    store.updateMember(userData.id, { connected: true });

    console.log("🔄 Updated user connection status:", userData);
  }

  updateMemberConnectionStatus(userId, connected) {
    const store = useStore.getState();
    store.updateMember(userId, { connected });
    console.log(`🔄 Updated member ${userId} connection status:`, connected);
  }

  addMemberToRoom(memberData) {
    const store = useStore.getState();
    // memberData is UserSchema - add isHost property based on room host
    const memberWithHostFlag = {
      ...memberData,
      isHost: memberData.id === store.room?.hostId,
    };
    store.addMember(memberWithHostFlag);
    console.log("🔄 Added member to room:", memberData);
  }

  removeMemberFromRoom(userId) {
    const store = useStore.getState();
    store.removeMember(userId);
    console.log("🔄 Removed member from room:", userId);
  }

  addMessageToStore(messageData) {
    // Ensure dates are ISO strings for consistency
    const normalizedMessage = {
      ...messageData,
      createdAt:
        messageData.createdAt instanceof Date
          ? messageData.createdAt.toISOString()
          : messageData.createdAt,
      updatedAt:
        messageData.updatedAt instanceof Date
          ? messageData.updatedAt.toISOString()
          : messageData.updatedAt,
    };
    useStore.getState().addMessage(normalizedMessage);
    console.log("🔄 Adding message to store:", normalizedMessage);
  }

  updatePublishersInStore(publishersData) {
    // Convert StandardizedPublisher schema to feed format for remote feeds only
    const store = useStore.getState();
    const currentUserId = store.user?.id;

    const feeds = publishersData
      .filter((publisher) => publisher.userId !== currentUserId) // Exclude self
      .map((publisher) => ({
        id: `handle-${publisher.id}`,
        feedId: publisher.id,
        userId: publisher.userId,
        feedType: publisher.feedType,
        audioEnabled: publisher.audio,
        videoEnabled: publisher.video,
        talking: false,
        audioMutedByHost: publisher.audioMutedByHost ?? false,
        videoMutedByHost: publisher.videoMutedByHost ?? false,
        handRaised: publisher.handRaised,
        simulcastEnabled: publisher.simulcastEnabled,
        simulcastResolutions: publisher.simulcastResolutions,
        stream: null, // Will be set when WebRTC connection is established
        isLocal: false, // These are remote publishers
        userName: this.getUserNameById(publisher.userId),
      }));

    store.setRemoteFeeds(feeds);
    console.log("🔄 Updated remote feeds in store:", feeds);
  }

  addPublisherToStore(publisherData) {
    if (!publisherData) {
      console.error("Cannot add publisher: publisherData is null");
      return;
    }

    const feedId = publisherData.feed || publisherData.feedId || publisherData.id;
    const USERID = publisherData.userId || publisherData.display;

    if (!feedId || !USERID) {
      console.error("Cannot add publisher: missing feedId or userId", publisherData);
      return;
    }

    const feed = {
      id: publisherData.id || `handle-${feedId}`,
      feedId,
      userId: USERID,
      feedType: publisherData.feedType || "camera",
      audioEnabled: publisherData.audio !== false, // Use audio property, default to true
      videoEnabled: publisherData.video !== false, // Use video property, default to true
      talking: false,
      audioMutedByHost: publisherData.audioMutedByHost ?? false,
      videoMutedByHost: publisherData.videoMutedByHost ?? false,
      handRaised: publisherData.handRaised || false,
      simulcastEnabled: publisherData.simulcastEnabled || false,
      simulcastResolutions: publisherData.simulcastResolutions || null,
      stream: null, // Will be set when WebRTC connection establishes
      isLocal: false,
      userName: this.getUserNameById(USERID),
    };

    useStore.getState().addRemoteFeed(feed);
    console.log("🔄 Added remote feed to store:", feed);
  }

  removePublisherFromStore(feedId) {
    useStore.getState().removeRemoteFeed(feedId);
    console.log("🔄 Removed remote feed from store:", feedId);
  }

  updateMemberCallStatus(userId, inCall) {
    const store = useStore.getState();
    store.updateMember(userId, { joinedCall: inCall });
    console.log(`🔄 Updated member ${userId} call status:`, inCall);
  }

  updatePublisherMediaStatus(data) {
    const { feedId, audio, video } = data;

    // Check if it's a local feed or remote feed
    const store = useStore.getState();
    const isLocalFeed = store.localFeeds.some((f) => f.feedId === feedId);

    const updates = {
      audioEnabled: audio,
      videoEnabled: video,
    };

    if (isLocalFeed) {
      store.updateLocalFeed(feedId, updates);
      console.log("🔄 Updated local feed media status:", { feedId, ...updates });
    } else {
      store.updateRemoteFeed(feedId, { ...updates, ...(!audio ? { talking: false } : {}) });
      console.log("🔄 Updated remote feed media status:", { feedId, ...updates });
    }
  }

  updateMemberHandRaisedStatus(userId, handRaised) {
    // Update member status
    useStore.getState().updateMember(userId, { handRaised });

    // Also update any feeds for this user
    const store = useStore.getState();

    // Update local feeds
    store.localFeeds.forEach((feed) => {
      if (feed.userId === userId) {
        store.updateLocalFeed(feed.feedId, { handRaised });
      }
    });

    // Update remote feeds
    store.remoteFeeds.forEach((feed) => {
      if (feed.userId === userId) {
        store.updateRemoteFeed(feed.feedId, { handRaised });
      }
    });

    console.log(`🔄 Updated user ${userId} hand raised status:`, handRaised);
  }

  handleMessageSentConfirmation(confirmedMessage) {
    // Find the pending message by content
    const tempMessageId = this.pendingMessages.get(confirmedMessage.content.trim());
    if (tempMessageId) {
      // Normalize dates to ISO strings for consistency
      const normalizedMessage = {
        ...confirmedMessage,
        createdAt:
          confirmedMessage.createdAt instanceof Date
            ? confirmedMessage.createdAt.toISOString()
            : confirmedMessage.createdAt,
        updatedAt:
          confirmedMessage.updatedAt instanceof Date
            ? confirmedMessage.updatedAt.toISOString()
            : confirmedMessage.updatedAt,
        pending: false,
      };
      // Remove pending status and update with server data
      useStore.getState().removeMessagePendingStatus(tempMessageId, normalizedMessage);
      // Clean up pending messages map
      this.pendingMessages.delete(confirmedMessage.content.trim());
      console.log("✅ Message confirmation processed:", { tempMessageId, normalizedMessage });
    }
  }

  // Helper method to get user name by ID from store
  getUserNameById(userId) {
    const store = useStore.getState();
    const member = store.members.find((m) => m.id === userId);
    return member ? member.name : `User ${userId}`;
  }

  // Conference-specific handlers
  handleJoinedConferenceAsPublisher(data) {
    console.log("🎥 Joined conference as publisher:", data);

    const store = useStore.getState();

    // Set joinedConference to true
    store.updateConferenceState({ joinedConference: true });

    // Extract feed info from new schema format
    const { feed, publishers, iceServers, handleId } = data;

    // Store iceServers for use in peer connections
    if (iceServers) {
      this.iceServers = iceServers;
      console.log("📡 Stored ICE servers:", this.iceServers);
    }

    const feedId = feed.id;
    const feedType = feed.feedType;

    if (feedType === "camera") {
      playPositiveAlertSelf();
    }

    // Find the local feed that matches this response based on feedType from server
    let targetLocalFeed;
    if (feedType === "screenshare") {
      targetLocalFeed = store.localFeeds.find((f) => f.feedType === "screenshare");
    } else {
      targetLocalFeed = store.localFeeds.find((f) => f.feedType === "camera");
    }

    // Fallback to any feed without feedId
    if (!targetLocalFeed) {
      targetLocalFeed =
        store.localFeeds.find((f) => !f.feedId) || store.localFeeds[store.localFeeds.length - 1];
    }

    if (targetLocalFeed) {
      // Create updated feed with actual feedId and server data
      const updatedFeed = {
        ...targetLocalFeed,
        feedId: feedId,
        id: handleId,
        feedType: feedType,
        audioEnabled: feed.audio,
        videoEnabled: feed.video,
        audioMutedByHost: feed.audioMutedByHost ?? false,
        videoMutedByHost: feed.videoMutedByHost ?? false,
        handRaised: feed.handRaised,
        simulcastEnabled: feed.simulcastEnabled,
        simulcastResolutions: feed.simulcastResolutions,
      };

      // Update the specific feed in the array
      const updatedFeeds = store.localFeeds.map((feed) =>
        feed.id === targetLocalFeed.id ? updatedFeed : feed,
      );
      store.setLocalFeeds(updatedFeeds);

      // Create publisher peer connection with the appropriate stream
      const localStream = feedType === "screenshare" ? this.tempScreenStream : this.tempLocalStream;

      if (localStream) {
        this.createPublisherPeerConnection(feedId, localStream, handleId);

        // Clean up the temporary stream reference
        if (feedType === "screenshare") {
          this.tempScreenStream = null;
        } else {
          this.tempLocalStream = null;
        }
      } else {
        console.error("No local stream available for publisher connection");
      }
    }

    // For screenshare feeds, do NOT subscribe to other publishers
    // Only negotiate the WebRTC connection for publishing
    const isScreenshare = feedType === "screenshare";

    if (!isScreenshare && publishers && publishers.length > 0) {
      // Only subscribe to other publishers for camera feeds
      this.updatePublishersInStore(publishers);

      // Create subscriber connections for each existing publisher
      publishers.forEach((publisher) => {
        const publisherId = publisher.id;
        if (publisherId && publisher.userId !== store.user?.id) {
          this.subscribeToUserFeed(publisherId);
        }
      });
    }

    console.log(
      `🔄 Set up WebRTC connections for ${isScreenshare ? "screenshare" : "camera"} conference`,
    );
  }

  // WebSocket message sending methods
  sendMessage(type, data) {
    if (this.webSocket && this.webSocket.readyState === WebSocket.OPEN) {
      const message = { type };
      if (data !== undefined) {
        message.data = data;
      }

      const parsed = ClientToServerMessageSchema.safeParse(message);
      if (!parsed.success) {
        console.error("❌ Invalid client WebSocket message:", parsed.error.issues, { type, data });
        return false;
      }

      console.log("📤 Sending WebSocket message:", parsed.data);
      this.webSocket.send(JSON.stringify(parsed.data));
      return true;
    } else {
      console.error("❌ WebSocket not connected, cannot send message:", { type, data });
      return false;
    }
  }

  // Client-to-server message methods
  sendChatMessage(content, tempMessageId) {
    // Store the temp message ID for later confirmation
    if (tempMessageId) {
      this.pendingMessages.set(content.trim(), tempMessageId);
    }
    return this.sendMessage(EVENTS.SEND_MESSAGE, content);
  }

  joinConferenceAsPublisher(options = {}) {
    const { feedType = "camera", audio = true, video = true } = options;

    // Always enable simulcast by default with all quality levels
    const payload = {
      feedType,
      audio,
      video,
      simulcast: true,
      resolutions: ["h", "m", "l"],
    };

    console.log(`🎥 Joining conference as publisher with simulcast enabled:`, payload);
    return this.sendMessage(EVENTS.JOIN_CONFERENCE_AS_PUBLISHER, payload);
  }

  sendOfferForPublishing(offer) {
    return this.sendMessage(EVENTS.SEND_OFFER_FOR_PUBLISHING, offer);
  }

  sendAnswerForSubscribing(answer) {
    return this.sendMessage(EVENTS.SEND_ANSWER_FOR_SUBSCRIBING, answer);
  }

  sendIceCandidates(candidates) {
    return this.sendMessage(EVENTS.SEND_ICE_CANDIDATES, candidates);
  }

  sendIceCandidateCompleted(feedId) {
    return this.sendMessage(EVENTS.SEND_ICE_CANDIDATE_COMPLETED, { feedId });
  }

  subscribeToUserFeed(feedId) {
    if (!feedId) {
      console.error("Cannot subscribe to feed: feedId is null or undefined");
      return;
    }

    console.log("📡 Subscribing to user feed:", feedId);

    // Send subscription request - peer connection will be created in handleSubscribedToUserFeed
    // after we receive the handleId from the server
    return this.sendMessage(EVENTS.SUBSCRIBE_TO_USER_FEED, {
      feedId: feedId,
    });
  }

  getPublisherList() {
    return this.sendMessage(EVENTS.GET_PUBLISHER_LIST, {});
  }

  toggleMediaStream(feedId, mediaType, enabled) {
    const feed = useStore.getState().getFeedByFeedId(feedId);
    const audio = mediaType === "audio" ? enabled : (feed?.audioEnabled ?? true);
    const video = mediaType === "video" ? enabled : (feed?.videoEnabled ?? true);
    return this.sendMessage(EVENTS.TOGGLE_MEDIA_STREAM, { feedId, audio, video });
  }

  leaveConference() {
    return this.sendMessage(EVENTS.LEAVE_CONFERENCE);
  }

  sendScreenshotNotification() {
    return this.sendMessage(EVENTS.SEND_SCREENSHOT_NOTIFICATION, {});
  }

  sendReaction(reaction) {
    return this.sendMessage(EVENTS.SEND_REACTION, reaction);
  }

  raiseHand(feedId) {
    return this.sendMessage(EVENTS.RAISE_HAND, { feedId });
  }

  lowerHand(feedId) {
    return this.sendMessage(EVENTS.LOWER_HAND, { feedId });
  }

  moderateUserMedia(userId, mediaType, muted) {
    return this.sendMessage(EVENTS.MODERATE_USER_MEDIA, { userId, mediaType, muted });
  }

  kickUser(userId) {
    return this.sendMessage(EVENTS.KICK_USER, { userId });
  }

  // Simulcast configuration methods
  async configureFeed(feedId, simulcast, resolutions = null) {
    console.log(`⚙️ Configuring feed ${feedId}:`, { simulcast, resolutions });

    // Update WebRTC sender parameters for simulcast layers
    await this.updateSimulcastParameters(feedId, resolutions);

    // Payload: { feedId: number, simulcast: boolean, resolutions?: Array<"h"|"m"|"l"> }
    const payload = { feedId, simulcast };
    if (resolutions) {
      payload.resolutions = resolutions;
    }
    return this.sendMessage(EVENTS.CONFIGURE_FEED, payload);
  }

  configureFeedSubscription(feedId, resolution) {
    console.log(`📺 Configuring subscription to feed ${feedId}:`, { resolution });
    // Payload: { feedId: number, resolution: "h"|"m"|"l" }
    return this.sendMessage(EVENTS.CONFIGURE_FEED_SUBSCRIPTION, { feedId, resolution });
  }

  ping() {
    return this.sendMessage(EVENTS.PING, {});
  }

  disconnect() {
    return this.sendMessage(EVENTS.DISCONNECT, {});
  }

  unpublishFeed(feedId) {
    return this.sendMessage(EVENTS.UNPUBLISH_FEED, { feedId });
  }

  // WebRTC Helper Methods
  createPublisherPeerConnection(feedId, localStream) {
    if (!localStream) {
      console.error("No local stream available for publisher");
      return;
    }

    const iceServers = this.iceServers?.iceServers;
    console.log("📡 Creating publisher peer connection with ICE servers:", iceServers);
    const peerConnection = new RTCPeerConnection({
      iceServers,
      iceTransportPolicy: this.forceRelayIce ? "relay" : "all",
    });

    // Add local stream tracks (with or without simulcast based on configuration)
    console.log(`🎚️ SIMULCAST MODE: ${this.ENABLE_SIMULCAST ? "ENABLED" : "DISABLED"}`);
    this.addTracksWithSimulcast(peerConnection, localStream);

    const store = useStore.getState();

    // Store peer connection with ICE candidate collection
    store.addPeer(feedId, {
      peerConnection,
      candidates: [],
      iceCompleted: false,
      type: "publisher",
    });

    // Handle ICE candidates (collect in bulk)
    peerConnection.onicecandidate = (event) => {
      const currentStore = useStore.getState();
      const peerData = currentStore.peers.get(feedId);

      if (event.candidate) {
        // Collect candidates
        if (peerData) {
          peerData.candidates.push(event.candidate);
        }
      } else {
        // ICE gathering complete - send all candidates
        if (peerData && !peerData.iceCompleted) {
          peerData.iceCompleted = true;

          // Send candidates in bulk
          this.sendMessage(EVENTS.SEND_ICE_CANDIDATES, {
            feedId,
            type: "publisher",
            candidates: peerData.candidates,
          });

          // Send completion notification
          this.sendMessage(EVENTS.SEND_ICE_CANDIDATE_COMPLETED, {
            feedId,
            type: "publisher",
          });
        }
      }
    };

    // Create and send offer
    peerConnection
      .createOffer()
      .then((offer) => {
        return peerConnection.setLocalDescription(offer);
      })
      .then(() => {
        this.sendMessage(EVENTS.SEND_OFFER_FOR_PUBLISHING, {
          feedId,
          jsep: peerConnection.localDescription,
        });
      })
      .catch((error) => {
        console.error("Error creating publisher offer:", error);
      });

    console.log("📡 Created publisher peer connection for feedId:", feedId);
  }

  // Simulcast Helper Methods
  getSimulcastEncodings() {
    return [
      {
        rid: "high",
        maxBitrate: 1000000, // 1 Mbps
        scaleResolutionDownBy: 1.0,
        maxFramerate: 30,
      },
      {
        rid: "medium",
        maxBitrate: 500000, // 500 kbps
        scaleResolutionDownBy: 2.0,
        maxFramerate: 15,
      },
      {
        rid: "low",
        maxBitrate: 200000, // 200 kbps
        scaleResolutionDownBy: 4.0,
        maxFramerate: 15,
      },
    ];
  }

  detectSimulcastSupport() {
    try {
      // Check if addTransceiver is available
      const pc = new RTCPeerConnection();
      const hasAddTransceiver = typeof pc.addTransceiver === "function";
      pc.close();

      // Basic browser detection
      const userAgent = navigator.userAgent.toLowerCase();
      const isChrome = userAgent.includes("chrome") && !userAgent.includes("edg");
      const isFirefox = userAgent.includes("firefox");
      const isEdge = userAgent.includes("edg");
      const isSafari = userAgent.includes("safari") && !userAgent.includes("chrome");

      // Chrome and Edge have good simulcast support
      if ((isChrome || isEdge) && hasAddTransceiver) {
        return { supported: true, browser: isChrome ? "chrome" : "edge" };
      }

      // Firefox has partial simulcast support
      if (isFirefox && hasAddTransceiver) {
        return { supported: true, browser: "firefox", limited: true };
      }

      // Safari has limited simulcast support
      if (isSafari && hasAddTransceiver) {
        return { supported: false, browser: "safari", reason: "Limited simulcast support" };
      }

      return { supported: false, reason: "No addTransceiver support" };
    } catch (error) {
      console.warn("Error detecting simulcast support:", error);
      return { supported: false, reason: "Detection failed" };
    }
  }

  addTracksWithSimulcast(peerConnection, localStream) {
    // Check if simulcast is enabled via configuration flag
    if (!this.ENABLE_SIMULCAST) {
      console.log("🚫 Simulcast disabled by configuration - using single stream mode");
      return this.addTracksWithoutSimulcast(peerConnection, localStream);
    }

    const simulcastSupport = this.detectSimulcastSupport();
    console.log("🔍 Simulcast support detection:", simulcastSupport);

    const videoTrack = localStream.getVideoTracks()[0];
    const audioTrack = localStream.getAudioTracks()[0];

    // Add audio track (no simulcast needed)
    if (audioTrack) {
      try {
        peerConnection.addTransceiver(audioTrack, {
          direction: "sendonly",
          streams: [localStream],
        });
        console.log("✅ Added audio transceiver");
      } catch (error) {
        console.warn("⚠️ Fallback to addTrack for audio:", error);
        peerConnection.addTrack(audioTrack, localStream);
      }
    }

    // Add video track with simulcast if supported
    if (videoTrack) {
      if (simulcastSupport.supported) {
        try {
          const encodings = this.getSimulcastEncodings();

          // Firefox needs special handling
          if (simulcastSupport.browser === "firefox") {
            // Use only 2 layers for Firefox
            encodings.splice(1, 1); // Remove medium layer
          }

          const videoTransceiver = peerConnection.addTransceiver(videoTrack, {
            direction: "sendonly",
            streams: [localStream],
            sendEncodings: encodings,
          });

          // Store transceiver reference for later control
          this.videoTransceiver = videoTransceiver;

          console.log(
            `✅ Added video transceiver with ${encodings.length} simulcast layers:`,
            encodings.map((e) => e.rid),
          );
        } catch (error) {
          console.warn("⚠️ Simulcast setup failed, falling back to single stream:", error);
          this.fallbackToSingleStream(peerConnection, videoTrack, localStream);
        }
      } else {
        console.log(`⚠️ Simulcast not supported (${simulcastSupport.reason}), using single stream`);
        this.fallbackToSingleStream(peerConnection, videoTrack, localStream);
      }
    }
  }

  fallbackToSingleStream(peerConnection, videoTrack, localStream) {
    try {
      peerConnection.addTransceiver(videoTrack, {
        direction: "sendonly",
        streams: [localStream],
      });
      console.log("✅ Added single video stream via addTransceiver");
    } catch (error) {
      console.warn("⚠️ Final fallback to legacy addTrack:", error);
      peerConnection.addTrack(videoTrack, localStream);
    }
  }

  // Simple method for adding tracks without simulcast (for easy testing)
  addTracksWithoutSimulcast(peerConnection, localStream) {
    console.log("📡 Adding tracks in SINGLE STREAM mode (simulcast disabled)");

    const videoTrack = localStream.getVideoTracks()[0];
    const audioTrack = localStream.getAudioTracks()[0];

    // Add audio track
    if (audioTrack) {
      try {
        peerConnection.addTransceiver(audioTrack, {
          direction: "sendonly",
          streams: [localStream],
        });
        console.log("✅ Added audio transceiver (single stream)");
      } catch (error) {
        console.warn("⚠️ Fallback to addTrack for audio:", error);
        peerConnection.addTrack(audioTrack, localStream);
      }
    }

    // Add video track (single stream only)
    if (videoTrack) {
      try {
        peerConnection.addTransceiver(videoTrack, {
          direction: "sendonly",
          streams: [localStream],
        });
        console.log("✅ Added video transceiver (single stream)");
      } catch (error) {
        console.warn("⚠️ Fallback to addTrack for video:", error);
        peerConnection.addTrack(videoTrack, localStream);
      }
    }

    console.log("🔄 Single stream setup completed - no simulcast layers");
  }

  // Dynamic simulcast layer control
  async toggleSimulcastLayer(feedId, rid, enabled) {
    const store = useStore.getState();
    const peerData = store.peers.get(feedId);

    if (!peerData || !peerData.peerConnection) {
      console.error(`No peer connection found for feedId: ${feedId}`);
      return false;
    }

    try {
      const senders = peerData.peerConnection.getSenders();
      const videoSender = senders.find((sender) => sender.track && sender.track.kind === "video");

      if (!videoSender) {
        console.error("No video sender found");
        return false;
      }

      const params = videoSender.getParameters();
      const encoding = params.encodings?.find((enc) => enc.rid === rid);

      if (encoding) {
        encoding.active = enabled;
        await videoSender.setParameters(params);
        console.log(
          `✅ Simulcast layer ${rid} ${enabled ? "enabled" : "disabled"} for feedId: ${feedId}`,
        );
        return true;
      } else {
        console.warn(`Simulcast layer ${rid} not found for feedId: ${feedId}`);
        return false;
      }
    } catch (error) {
      console.error(`Error toggling simulcast layer ${rid}:`, error);
      return false;
    }
  }

  // Helper method to extract codec name from stats
  extractCodecName(stat) {
    if (stat.mimeType) {
      const parts = stat.mimeType.split("/");
      return parts[1] ? parts[1].toUpperCase() : "Unknown";
    }
    return "Unknown";
  }

  // Helper method to get current simulcast configuration
  getSimulcastConfiguration(feedId) {
    const store = useStore.getState();
    const peerData = store.peers.get(feedId);

    if (!peerData || !peerData.peerConnection) {
      return null;
    }

    try {
      const senders = peerData.peerConnection.getSenders();
      const videoSender = senders.find((sender) => sender.track && sender.track.kind === "video");

      if (!videoSender) {
        return null;
      }

      const params = videoSender.getParameters();
      return {
        encodings: params.encodings || [],
        transactionId: params.transactionId,
      };
    } catch (error) {
      console.error("Error getting simulcast configuration:", error);
      return null;
    }
  }

  createSubscriberPeerConnection(feedId, handleId) {
    console.log("glorious handle ID", handleId);
    const iceServers = this.iceServers?.iceServers;
    console.log(
      "📡 Creating subscriber peer connection with ICE servers:",
      iceServers,
      "handleId:",
      handleId,
    );
    const peerConnection = new RTCPeerConnection({
      iceServers,
      iceTransportPolicy: this.forceRelayIce ? "relay" : "all",
    });

    const store = useStore.getState();

    // Store peer connection with handleId available from the start
    const peerData = {
      peerConnection,
      candidates: [],
      iceCompleted: false,
      type: "subscriber",
      feedId,
      handleId,
    };
    store.addPeer(`sub-${feedId}`, peerData);

    console.log("📡 Debug: Added peer with key:", `sub-${feedId}`, "peerData:", peerData);

    // Handle incoming stream - THIS IS CRITICAL!
    peerConnection.ontrack = (event) => {
      console.log("📺 Received remote stream for feedId:", feedId);
      peerData.remoteStream ||= new MediaStream();
      const remoteStream = peerData.remoteStream;
      const incomingTracks = event.streams?.[0]?.getTracks?.() || [event.track];
      incomingTracks.forEach((track) => {
        if (!remoteStream.getTracks().some((existingTrack) => existingTrack.id === track.id)) {
          remoteStream.addTrack(track);
        }
      });

      if (remoteStream) {
        // Update remote feed with the stream
        const currentStore = useStore.getState();
        currentStore.updateRemoteFeed(feedId, { stream: remoteStream });
        console.log("✅ Updated remote feed stream for feedId:", feedId);
      }
    };

    peerConnection.oniceconnectionstatechange = (event) => {
      console.log(`📡 ICE connection state changed for feedId: ${feedId}`, event);
    };

    peerConnection.onsignalingstatechange = (event) => {
      console.log(`📡 Signaling state changed for feedId: ${feedId}`, event);
    };

    peerConnection.onconnectionstatechange = (event) => {
      console.log(`📡 Connection state changed for feedId: ${feedId}`, event);
    };

    // Handle ICE candidates
    peerConnection.onicecandidate = (event) => {
      const currentStore = useStore.getState();
      const peerData = currentStore.peers.get(`sub-${feedId}`);

      if (event.candidate) {
        // Collect candidates
        if (peerData) {
          peerData.candidates.push(event.candidate);
        }
      } else {
        // ICE gathering complete - send all candidates
        if (peerData && !peerData.iceCompleted) {
          peerData.iceCompleted = true;

          // Send candidates in bulk
          this.sendMessage(EVENTS.SEND_ICE_CANDIDATES, {
            feedId,
            type: "subscriber",
            candidates: peerData.candidates,
          });

          // Send completion notification
          this.sendMessage(EVENTS.SEND_ICE_CANDIDATE_COMPLETED, {
            feedId,
            type: "subscriber",
          });
        }
      }
    };

    console.log("📡 Created subscriber peer connection for feedId:", feedId);
    return peerData;
  }

  // Helper method to get local stream
  getLocalStream() {
    return this.tempLocalStream || useStore.getState().localFeeds[0]?.stream;
  }

  // Convenience methods for simulcast control
  async enableHighQuality(feedId) {
    return this.toggleSimulcastLayer(feedId, "high", true);
  }

  async disableHighQuality(feedId) {
    return this.toggleSimulcastLayer(feedId, "high", false);
  }

  async enableMediumQuality(feedId) {
    return this.toggleSimulcastLayer(feedId, "medium", true);
  }

  async disableMediumQuality(feedId) {
    return this.toggleSimulcastLayer(feedId, "medium", false);
  }

  async enableLowQuality(feedId) {
    return this.toggleSimulcastLayer(feedId, "low", true);
  }

  async disableLowQuality(feedId) {
    return this.toggleSimulcastLayer(feedId, "low", false);
  }

  // Adaptive quality control based on network conditions
  async adaptQualityToNetwork(feedId, networkCondition = "auto") {
    try {
      switch (networkCondition) {
        case "poor":
          await this.toggleSimulcastLayer(feedId, "high", false);
          await this.toggleSimulcastLayer(feedId, "medium", false);
          await this.toggleSimulcastLayer(feedId, "low", true);
          console.log("📉 Adapted to poor network: low quality only");
          break;

        case "moderate":
          await this.toggleSimulcastLayer(feedId, "high", false);
          await this.toggleSimulcastLayer(feedId, "medium", true);
          await this.toggleSimulcastLayer(feedId, "low", true);
          console.log("📊 Adapted to moderate network: medium + low quality");
          break;

        case "good":
          await this.toggleSimulcastLayer(feedId, "high", true);
          await this.toggleSimulcastLayer(feedId, "medium", true);
          await this.toggleSimulcastLayer(feedId, "low", true);
          console.log("📈 Adapted to good network: all quality layers");
          break;

        case "auto":
        default:
          // Let browser/SFU handle quality selection automatically
          console.log("🔄 Using automatic quality adaptation");
          break;
      }
      return true;
    } catch (error) {
      console.error("Error adapting quality to network:", error);
      return false;
    }
  }

  // Stop monitoring simulcast for a specific feed
  stopSimulcastMonitoring(feedId) {
    if (this.simulcastMonitors && this.simulcastMonitors.has(feedId)) {
      clearInterval(this.simulcastMonitors.get(feedId));
      this.simulcastMonitors.delete(feedId);
      console.log(`🛑 Stopped simulcast monitoring for feedId: ${feedId}`);
      return true;
    }
    return false;
  }

  // Clean up all simulcast monitoring
  cleanupSimulcastMonitoring() {
    if (this.simulcastMonitors) {
      this.simulcastMonitors.forEach((interval, feedId) => {
        clearInterval(interval);
        console.log(`🛑 Cleaned up simulcast monitoring for feedId: ${feedId}`);
      });
      this.simulcastMonitors.clear();
    }
  }

  // Update simulcast parameters for a specific feed
  async updateSimulcastParameters(feedId, resolutions) {
    try {
      const store = useStore.getState();
      const peerData = store.peers.get(feedId);

      if (!peerData || !peerData.peerConnection) {
        console.warn(`No peer connection found for feedId: ${feedId}`);
        return;
      }

      const senders = peerData.peerConnection.getSenders();
      const videoSender = senders.find((sender) => sender.track && sender.track.kind === "video");

      if (!videoSender) {
        console.warn(`No video sender found for feedId: ${feedId}`);
        return;
      }

      const params = videoSender.getParameters();
      if (!params.encodings || params.encodings.length === 0) {
        console.warn(`No encodings found for feedId: ${feedId}`);
        return;
      }

      // Map resolutions to encoding indices: h=0, m=1, l=2 (high to low)
      const resolutionMap = { h: 0, m: 1, l: 2 };

      // Enable/disable encodings based on selected resolutions
      params.encodings.forEach((encoding, index) => {
        const resolution = Object.keys(resolutionMap).find((key) => resolutionMap[key] === index);
        if (resolution) {
          encoding.active = resolutions ? resolutions.includes(resolution) : true;
        }
      });

      await videoSender.setParameters(params);
      console.log(`✅ Updated simulcast parameters for feedId ${feedId}:`, {
        resolutions,
        encodings: params.encodings.map((enc, i) => ({
          index: i,
          rid: enc.rid,
          active: enc.active,
        })),
      });
    } catch (error) {
      console.error(`❌ Failed to update simulcast parameters for feedId ${feedId}:`, error);
    }
  }

  // Debug methods for simulcast troubleshooting
  enableSimulcastDebug() {
    this.simulcastDebugMode = true;
    console.log("🐛 Simulcast debug mode enabled");
  }

  disableSimulcastDebug() {
    this.simulcastDebugMode = false;
    console.log("🐛 Simulcast debug mode disabled");
  }

  async debugSimulcast(feedId) {
    if (!feedId) {
      console.error("❌ debugSimulcast: feedId is required");
      return null;
    }

    console.log(`🔍 === SIMULCAST DEBUG REPORT FOR FEED ${feedId} ===`);

    // 1. Check simulcast support
    const support = this.detectSimulcastSupport();
    console.log("1. Browser Support:", support);

    // 2. Check peer connection
    const store = useStore.getState();
    const peerData = store.peers.get(feedId);
    console.log("2. Peer Connection:", peerData ? "Found" : "Not Found");

    if (!peerData || !peerData.peerConnection) {
      console.log("❌ Cannot debug: No peer connection found");
      return null;
    }

    // 3. Check transceivers
    const transceivers = peerData.peerConnection.getTransceivers();
    console.log("3. Transceivers:", transceivers.length);

    transceivers.forEach((transceiver, index) => {
      if (
        transceiver.sender &&
        transceiver.sender.track &&
        transceiver.sender.track.kind === "video"
      ) {
        console.log(`   Video Transceiver ${index}:`, {
          direction: transceiver.direction,
          currentDirection: transceiver.currentDirection,
          stopped: transceiver.stopped,
        });

        // 4. Check encodings
        const params = transceiver.sender.getParameters();
        console.log(`   Encoding Parameters:`, params.encodings || []);
      }
    });

    // 5. Get current stats
    const stats = await this.getSimulcastStats(feedId);
    console.log("4. Current Stats:", stats);

    // 6. Check configuration
    const config = this.getSimulcastConfiguration(feedId);
    console.log("5. Configuration:", config);

    console.log(`🔍 === END DEBUG REPORT FOR FEED ${feedId} ===`);

    return {
      support,
      peerConnection: !!peerData?.peerConnection,
      transceivers: transceivers.length,
      stats,
      config,
    };
  }

  // Test simulcast functionality
  async testSimulcast(feedId) {
    console.log(`🧪 Testing simulcast functionality for feedId: ${feedId}`);

    try {
      // Test 1: Check if we can get simulcast configuration
      const config = this.getSimulcastConfiguration(feedId);
      if (!config) {
        throw new Error("Cannot get simulcast configuration");
      }
      console.log("✅ Test 1: Configuration retrieval - PASSED");

      // Test 2: Check if we can get simulcast stats
      const stats = await this.getSimulcastStats(feedId);
      if (!stats) {
        throw new Error("Cannot get simulcast stats");
      }
      console.log("✅ Test 2: Stats retrieval - PASSED");

      // Test 3: Test layer toggling (if supported)
      if (config.encodings && config.encodings.length > 1) {
        const testRid = config.encodings[0].rid;
        if (testRid) {
          // Disable and re-enable the layer
          await this.toggleSimulcastLayer(feedId, testRid, false);
          await new Promise((resolve) => setTimeout(resolve, 100));
          await this.toggleSimulcastLayer(feedId, testRid, true);
          console.log("✅ Test 3: Layer toggling - PASSED");
        } else {
          console.log("⚠️ Test 3: Layer toggling - SKIPPED (no RID found)");
        }
      } else {
        console.log("⚠️ Test 3: Layer toggling - SKIPPED (single encoding)");
      }

      console.log("✅ All simulcast tests passed!");
      return true;
    } catch (error) {
      console.error("❌ Simulcast test failed:", error);
      return false;
    }
  }

  // Leave room method
  async leaveRoom(roomId, userToken) {
    try {
      console.log("🚪 Leaving room:", roomId);

      const apiBase = import.meta.env.VITE_API_URL || "/api";
      const params = roomIdParamSchema.parse({ roomId });
      const response = await fetch(`${apiBase}/room/${params.roomId}/leave`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${userToken}`,
        },
      });

      const data = await response.json();

      if (!response.ok) {
        if (response.status === 401) {
          throw new Error("Authentication failed. Please refresh and try again.");
        }
        if (response.status === 403) {
          throw new Error("Access denied. Unable to leave this room.");
        }
        if (response.status === 404) {
          throw new Error("Room or user not found.");
        }
        throw new Error(data.error || "Failed to leave room");
      }

      console.log("✅ Successfully left room");

      // Close WebSocket connection
      if (this.webSocket) {
        this.webSocket.close();
        this.webSocket = null;
      }

      this.stopAllAudioLevelMonitors();
      this.audioFeedStoreUnsubscribe?.();
      this.audioFeedStoreUnsubscribe = null;

      // Clean up transceiver references
      this.videoTransceiver = null;

      return { success: true, message: data.message };
    } catch (error) {
      console.error("❌ Error leaving room:", error);
      throw error;
    }
  }
}

export default RoomManager;
