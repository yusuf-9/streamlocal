import { expect, test, type BrowserContext } from "@playwright/test";

async function fixture(
  context: BrowserContext,
  origin: string,
  microphoneAllowed: boolean,
) {
  await context.route("**/*", (route) =>
    route
      .request()
      .url()
      .startsWith(origin + "/")
      ? route.continue()
      : route.abort(),
  );
  await context.addInitScript((initialAllowed) => {
    const offer =
      "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=mid:0\r\na=sendonly\r\na=candidate:1 1 udp 123 192.0.2.2 5001 typ host\r\n";
    let allowed = initialAllowed;
    let speaking = false;
    window.addEventListener("fixture-speak", () => {
      speaking = true;
    });
    window.addEventListener("fixture-allow-microphone", () => {
      allowed = true;
    });
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
      value: async () => {
        if (!allowed)
          throw new DOMException(
            "Fixture microphone denied",
            "NotAllowedError",
          );
        const audio = new AudioContext();
        const stream = audio.createMediaStreamDestination().stream;
        window.addEventListener(
          "pagehide",
          () => {
            void audio.close();
          },
          { once: true },
        );
        return stream;
      },
    });

    let holdOffer = false;
    let heldTransport: "publisher" | "subscriber" | undefined;
    window.addEventListener("fixture-hold-publisher", () => {
      heldTransport = "publisher";
    });
    window.addEventListener("fixture-hold-subscriber", () => {
      heldTransport = "subscriber";
    });
    window.addEventListener("fixture-hold-next-offer", () => {
      holdOffer = true;
    });

    const activePeers = new Set<FixturePeer>();
    window.addEventListener("fixture-fail-one-receiver", () => {
      const receiver = [...activePeers].find(
        (peer) => peer.localDescription?.type === "answer",
      );
      if (receiver) {
        receiver.connectionState = "failed";
        receiver.dispatchEvent(new Event("connectionstatechange"));
      }
    });
    window.addEventListener("fixture-count-peers", () => {
      document.body.dataset.peerCounts = JSON.stringify(
        [...activePeers].map((peer) => peer.localDescription?.type).sort(),
      );
    });
    class FixturePeer extends EventTarget {
      connectionState = "new";
      iceGatheringState = "complete";
      localDescription: RTCSessionDescriptionInit | null = null;

      constructor(private readonly configuration: RTCConfiguration) {
        super();
        activePeers.add(this);
        window.addEventListener("fixture-connect-voice", () =>
          this.connected(),
        );
        window.addEventListener("fixture-fail-voice", () => {
          if (
            this.connectionState === "closed" ||
            this.localDescription?.type !== "offer"
          )
            return;
          this.connectionState = "failed";
          this.dispatchEvent(new Event("connectionstatechange"));
        });
      }

      getConfiguration() {
        return this.configuration;
      }
      addTransceiver() {
        return { mid: "0" };
      }
      async createOffer() {
        return { type: "offer", sdp: offer };
      }
      async createAnswer() {
        return {
          type: "answer",
          sdp: "fixture-answer\r\na=candidate:1 1 udp 123 192.0.2.2 5001 typ host\r\n",
        };
      }
      async setLocalDescription(value: RTCSessionDescriptionInit) {
        this.localDescription = value;
        if (value.type === "offer" && holdOffer) {
          holdOffer = false;
          this.iceGatheringState = "gathering";
          window.addEventListener(
            "fixture-release-offer",
            () => {
              this.localDescription!.sdp +=
                "a=candidate:2 1 udp 123 192.0.2.3 5002 typ srflx\r\na=candidate:3 1 udp 123 192.0.2.4 5003 typ relay\r\n";
              this.dispatchEvent(new Event("icecandidate"));
            },
            { once: true },
          );
          window.dispatchEvent(new Event("fixture-offer-gathering"));
        }
        if (value.type === "answer" && heldTransport !== "subscriber")
          this.connected();
      }
      async setRemoteDescription(value: RTCSessionDescriptionInit) {
        if (value.type === "answer") {
          if (heldTransport === "publisher")
            document.body.dataset.answerApplied = "true";
          else this.connected();
        }
        // Deliver the remote track before the transport connects.
        if (value.type === "offer") this.receiveRemoteAudio(value.sdp);
      }
      close() {
        activePeers.delete(this);
        this.connectionState = "closed";
      }

      private receiveRemoteAudio(sdp: string | undefined) {
        const mid = /(?:^|\r?\n)a=mid:([^\r\n]+)/.exec(sdp ?? "")?.[1] ?? "1";
        const context = new AudioContext();
        const track = context
          .createMediaStreamDestination()
          .stream.getAudioTracks()[0];
        if (!track) return;
        const event = new Event("track");
        Object.assign(event, { track, transceiver: { mid } });
        this.dispatchEvent(event);
      }

      private connected() {
        if (
          this.connectionState === "connected" ||
          this.connectionState === "closed"
        )
          return;
        this.connectionState = "connected";
        queueMicrotask(() =>
          this.dispatchEvent(new Event("connectionstatechange")),
        );
      }
    }

    class FixtureAudioContext extends AudioContext {
      private analysisSuspended = false;

      override get state(): AudioContextState {
        return this.analysisSuspended ? "suspended" : super.state;
      }

      override createAnalyser(): AnalyserNode {
        this.analysisSuspended = true;
        const analyser = super.createAnalyser();
        analyser.getFloatTimeDomainData = (samples) => {
          samples.fill(speaking ? 0.1 : 0);
        };
        return analyser;
      }

      override async resume(): Promise<void> {
        await super.resume();
        this.analysisSuspended = false;
        this.dispatchEvent(new Event("statechange"));
      }
    }

    Object.assign(window, {
      AudioContext: FixtureAudioContext,
      RTCPeerConnection: FixturePeer,
      turnstile: {
        render: (
          _container: HTMLElement,
          options: { callback: (token: string) => void },
        ) => {
          queueMicrotask(() => options.callback("local-browser-challenge"));
          return "fixture-widget";
        },
        remove: () => undefined,
      },
    });
  }, microphoneAllowed);
}

test("a listener enables the microphone later and keeps mute after voice replacement", async ({
  browser,
  baseURL,
}) => {
  if (!baseURL) throw new Error("Expected a loopback test origin.");
  const hostContext = await browser.newContext({ baseURL });
  const guestContext = await browser.newContext({ baseURL });
  try {
    await Promise.all([
      fixture(hostContext, baseURL, true),
      fixture(guestContext, baseURL, false),
    ]);
    const host = await hostContext.newPage();
    const guest = await guestContext.newPage();

    const sent: Array<{
      type?: string;
      payload?: { micStatus?: string; publicationId?: string };
    }> = [];
    let releaseAnswer: (() => void) | undefined;
    let rejectReplacements = false;
    let rejectFirstSubscription = true;
    let disconnectOnClose = false;
    await guest.routeWebSocket("**/api/rooms/*/ws", (socket) => {
      const server = socket.connectToServer();
      socket.onMessage((message) => {
        const frame = JSON.parse(
          typeof message === "string" ? message : message.toString("utf8"),
        );
        sent.push(frame);
        if (
          frame.type === "voice.subscriber.session.create" &&
          rejectFirstSubscription
        ) {
          rejectFirstSubscription = false;
          socket.send(
            JSON.stringify({
              type: "error",
              requestId: frame.requestId,
              payload: {
                code: "NOT_FOUND",
                message: "The requested resource was not found.",
              },
            }),
          );
          return;
        }
        if (frame.type === "voice.subscriber.answer" && !releaseAnswer) {
          releaseAnswer = () => server.send(message);
          return;
        }
        if (
          frame.type === "voice.publisher.session.close" &&
          disconnectOnClose
        ) {
          disconnectOnClose = false;
          void socket.close({ code: 1011 });
          return;
        }
        if (
          rejectReplacements &&
          frame.type === "voice.publisher.session.create"
        ) {
          socket.send(
            JSON.stringify({
              type: "error",
              requestId: frame.requestId,
              payload: {
                code: "UNAVAILABLE",
                message: "This service is temporarily unavailable.",
              },
            }),
          );
          return;
        }
        server.send(message);
      });
    });

    await host.goto("/");
    await host.getByRole("textbox", { name: "Display name" }).fill("Host");
    await host.getByLabel("Room name").fill("Movie night");
    await host.getByRole("button", { name: "Create room" }).click();
    await expect(
      host
        .locator("header.room-header")
        .getByRole("button", { name: "Mute microphone" }),
    ).toBeVisible();
    await expect(
      host.getByRole("button", { name: "Enable audio" }),
    ).toBeVisible();
    await host.getByRole("button", { name: "Enable audio" }).click();
    await expect(
      host.getByRole("button", { name: "Enable audio" }),
    ).toBeHidden();
    const hostRow = host
      .getByRole("listitem")
      .filter({ has: host.getByText("Host", { exact: true }) });
    await host.evaluate(() => window.dispatchEvent(new Event("fixture-speak")));
    await expect(hostRow.getByText("Speaking", { exact: true })).toBeVisible();
    await expect(
      hostRow.getByText("Mic unmuted", { exact: true }),
    ).toBeVisible();
    await guest.goto(host.url());
    await guest.getByRole("textbox", { name: "Display name" }).fill("Guest");
    await guest.getByRole("button", { name: "Join room" }).click();
    await expect(
      guest.getByRole("button", { name: "Enable microphone" }),
    ).toBeVisible();
    await expect.poll(() => releaseAnswer !== undefined).toBe(true);
    await guest.evaluate(() =>
      window.dispatchEvent(new Event("fixture-connect-voice")),
    );
    releaseAnswer?.();
    await expect
      .poll(() =>
        sent.some(({ type }) => type === "voice.subscriber.connected"),
      )
      .toBe(true);
    expect(
      sent.filter(({ type }) => type === "voice.subscriber.answer"),
    ).toHaveLength(1);
    const guestRow = host
      .getByRole("listitem")
      .filter({ has: host.getByText("Guest", { exact: true }) });
    await expect(
      guestRow.getByText("Mic unavailable", { exact: true }),
    ).toBeVisible();
    await expect(
      guestRow.getByText("Waiting for publisher", { exact: true }),
    ).toBeVisible();
    expect(sent.some(({ type }) => type === "voice.publisher.offer")).toBe(
      false,
    );
    expect(
      sent.filter(({ type }) => type === "voice.subscriber.session.create"),
    ).toHaveLength(2);
    expect(
      sent.filter(({ type }) => type === "voice.publisher.session.create"),
    ).toHaveLength(0);

    await guest.evaluate(() =>
      window.dispatchEvent(new Event("fixture-allow-microphone")),
    );
    await guest.getByRole("button", { name: "Enable microphone" }).click();
    await expect
      .poll(
        () =>
          sent.filter(({ type }) => type === "voice.publisher.offer").length,
      )
      .toBe(1);
    expect(
      sent.filter(({ type }) => type === "voice.publisher.session.create"),
    ).toHaveLength(1);
    await expect(
      guestRow.getByText("Mic unmuted", { exact: true }),
    ).toBeVisible();
    await guest
      .locator("header.room-header")
      .getByRole("button", { name: "Mute microphone" })
      .click();
    await expect(
      guestRow.getByText("Voice connected", { exact: true }),
    ).toBeVisible();
    await expect(host.getByText("Mic muted", { exact: true })).toBeVisible();

    const afterMute = sent.length;
    await guest.evaluate(() =>
      window.dispatchEvent(new Event("fixture-fail-voice")),
    );
    await expect
      .poll(
        () =>
          sent.filter(({ type }) => type === "voice.publisher.session.create")
            .length,
      )
      .toBe(2);
    await expect
      .poll(() =>
        sent
          .slice(afterMute)
          .some(
            ({ type, payload }) =>
              type === "voice.publisher.mute" && payload?.micStatus === "MUTED",
          ),
      )
      .toBe(true);
    await expect(
      guest.getByRole("button", { name: "Unmute microphone" }),
    ).toBeVisible();
    await expect(
      guest
        .getByRole("button", { name: "Unmute microphone" })
        .locator(".lucide-mic"),
    ).toBeVisible();
    await expect(host.getByText("Mic muted", { exact: true })).toBeVisible();
    await expect(guestRow.locator(".lucide-mic-off")).toBeVisible();
    rejectReplacements = true;
    disconnectOnClose = true;
    const beforeFailure = sent.length;
    await guest.evaluate(() =>
      window.dispatchEvent(new Event("fixture-fail-voice")),
    );
    await expect(
      guest.getByRole("button", { name: "Retry voice" }),
    ).toBeVisible({ timeout: 10_000 });
    expect(
      sent.filter(({ type }) => type === "voice.publisher.session.create"),
    ).toHaveLength(5);
    await expect(
      guestRow.getByText("Waiting for publisher", { exact: true }),
    ).toBeVisible();
    const closes = sent
      .slice(beforeFailure)
      .filter(({ type }) => type === "voice.publisher.session.close");
    expect(closes).toHaveLength(2);
    expect(closes[0].payload?.publicationId).toBeTruthy();
    expect(closes[1].payload).toEqual(closes[0].payload);
    rejectReplacements = false;
    await guest.getByRole("button", { name: "Retry voice" }).click();
    await expect
      .poll(
        () =>
          sent.filter(({ type }) => type === "voice.publisher.session.create")
            .length,
      )
      .toBe(6);
    await expect(host.getByText("Mic muted", { exact: true })).toBeVisible();
  } finally {
    await Promise.all([hostContext.close(), guestContext.close()]);
  }
});

test("voice assignments recover a lost acknowledgement and socket without replacing the peer", async ({
  browser,
  baseURL,
}) => {
  if (!baseURL) throw new Error("Expected a loopback test origin.");
  const context = await browser.newContext({ baseURL });
  try {
    await fixture(context, baseURL, true);
    const host = await context.newPage();
    const acknowledged: string[] = [];
    const muteRequests = new Map<string, string>();
    let voiceConnections = 0;
    let dropMuteAck = false;
    let lostMuteAck = false;
    let disconnectOnMute = false;
    await host.routeWebSocket("**/api/rooms/*/ws", (socket) => {
      const server = socket.connectToServer();
      socket.onMessage((message) => {
        const frame = JSON.parse(
          typeof message === "string" ? message : message.toString("utf8"),
        );
        if (frame.type === "voice.publisher.session.create")
          voiceConnections += 1;
        if (frame.type === "voice.publisher.mute") {
          muteRequests.set(frame.requestId, frame.payload.micStatus);
          if (disconnectOnMute) {
            disconnectOnMute = false;
            void socket.close({ code: 1011 });
            return;
          }
        }
        server.send(message);
      });
      server.onMessage((message) => {
        const frame = JSON.parse(
          typeof message === "string" ? message : message.toString("utf8"),
        );
        if (frame.type === "voice.publisher.mute.updated") {
          const sent = muteRequests.get(frame.requestId);
          if (sent === "MUTED" && dropMuteAck) {
            dropMuteAck = false;
            lostMuteAck = true;
            return;
          }
          if (sent && sent !== "UNAVAILABLE") acknowledged.push(sent);
        }
        socket.send(message);
      });
    });
    await host.goto("/");
    await host.getByRole("textbox", { name: "Display name" }).fill("Host");
    await host.getByLabel("Room name").fill("Movie night");
    await host.getByRole("button", { name: "Create room" }).click();
    await expect.poll(() => acknowledged).toEqual(["UNMUTED"]);
    dropMuteAck = true;
    await host.getByRole("button", { name: "Mute microphone" }).click();
    await expect.poll(() => lostMuteAck).toBe(true);
    await host.getByRole("button", { name: "Unmute microphone" }).click();
    await expect
      .poll(() => acknowledged, { timeout: 22_000 })
      .toEqual(["UNMUTED", "UNMUTED"]);
    expect(voiceConnections).toBe(1);
    disconnectOnMute = true;
    await host.getByRole("button", { name: "Mute microphone" }).click();
    await expect
      .poll(() => acknowledged)
      .toEqual(["UNMUTED", "UNMUTED", "MUTED"]);
    expect(voiceConnections).toBe(1);
  } finally {
    await context.close();
  }
});

test("a denied-microphone listener subscribes when another participant publishes later", async ({
  browser,
  baseURL,
}) => {
  if (!baseURL) throw new Error("Expected a loopback test origin.");
  const hostContext = await browser.newContext({ baseURL });
  const guestContext = await browser.newContext({ baseURL });
  try {
    await Promise.all([
      fixture(hostContext, baseURL, false),
      fixture(guestContext, baseURL, true),
    ]);
    const host = await hostContext.newPage();
    const guest = await guestContext.newPage();
    const hostFrames: Array<{ type?: string }> = [];
    await host.routeWebSocket("**/api/rooms/*/ws", (socket) => {
      const server = socket.connectToServer();
      socket.onMessage((message) => {
        hostFrames.push(
          JSON.parse(
            typeof message === "string" ? message : message.toString("utf8"),
          ),
        );
        server.send(message);
      });
    });

    const microphoneReport = host.waitForResponse(
      (response) =>
        response.url().endsWith("/api/client-errors") &&
        response.request().postDataJSON().operation === "microphone",
    );
    await host.goto("/");
    await host.getByRole("textbox", { name: "Display name" }).fill("Host");
    await host.getByLabel("Room name").fill("Movie night");
    await host.getByRole("button", { name: "Create room" }).click();
    await expect(host.getByText(/Microphone access was denied/)).toBeVisible();
    const response = await microphoneReport;
    expect(response.status()).toBe(204);
    const event = response.request().postDataJSON();
    expect(event.rawError.name).toBe("NotAllowedError");
    expect(JSON.stringify(event)).not.toContain("Fixture microphone denied");
    await expect(host.getByText(/Microphone access was denied/)).toContainText(
      "Error code: " + event.id,
    );
    await expect(
      host.getByRole("button", { name: "Enable microphone" }),
    ).toBeVisible();
    expect(
      hostFrames.some(({ type }) => type === "voice.turn.credentials"),
    ).toBe(false);
    expect(
      hostFrames.some(({ type }) => type === "voice.publisher.session.create"),
    ).toBe(false);
    expect(
      hostFrames.some(({ type }) => type === "voice.publisher.offer"),
    ).toBe(false);

    await host.evaluate(() =>
      window.dispatchEvent(new Event("fixture-hold-subscriber")),
    );
    await guest.goto(host.url());
    await guest.getByRole("textbox", { name: "Display name" }).fill("Guest");
    await guest.getByRole("button", { name: "Join room" }).click();
    await expect
      .poll(() =>
        hostFrames.some(
          ({ type }) => type === "voice.subscriber.session.create",
        ),
      )
      .toBe(true);
    await expect
      .poll(() =>
        hostFrames.some(({ type }) => type === "voice.subscriber.answer"),
      )
      .toBe(true);
    await expect(host.getByText("Subscribing", { exact: true })).toBeVisible();
    expect(
      hostFrames.some(({ type }) => type === "voice.subscriber.connected"),
    ).toBe(false);
    await host.evaluate(() =>
      window.dispatchEvent(new Event("fixture-connect-voice")),
    );
    await expect
      .poll(() =>
        hostFrames.some(({ type }) => type === "voice.subscriber.connected"),
      )
      .toBe(true);
    expect(
      hostFrames
        .map(({ type }) => type)
        .filter((type) => type?.startsWith("voice.")),
    ).toEqual([
      "voice.turn.credentials",
      "voice.subscriber.session.create",
      "voice.subscriber.offer.request",
      "voice.subscriber.answer",
      "voice.subscriber.connected",
    ]);
    const guestRow = host
      .getByRole("listitem")
      .filter({ has: host.getByText("Guest", { exact: true }) });
    await expect(
      guestRow.getByText("Mic unmuted", { exact: true }),
    ).toBeVisible();
    await expect(
      guestRow.getByText("Voice connected", { exact: true }),
    ).toBeVisible();
    expect(
      hostFrames.some(({ type }) => type === "voice.publisher.offer"),
    ).toBe(false);
  } finally {
    await Promise.all([hostContext.close(), guestContext.close()]);
  }
});

test("a new speaker connects while the microphone peer is still gathering", async ({
  browser,
  baseURL,
}) => {
  if (!baseURL) throw new Error("Expected a loopback test origin.");
  const hostContext = await browser.newContext({ baseURL });
  const guestContext = await browser.newContext({ baseURL });
  try {
    await Promise.all([
      fixture(hostContext, baseURL, true),
      fixture(guestContext, baseURL, true),
    ]);
    const host = await hostContext.newPage();
    const guest = await guestContext.newPage();
    const commands: string[] = [];
    host.on("websocket", (socket) =>
      socket.on("framesent", ({ payload }) => {
        const { type } = JSON.parse(payload.toString());
        if (type.startsWith("voice.")) commands.push(type);
      }),
    );
    await host.goto("/");
    await host.evaluate(() => {
      window.addEventListener("fixture-offer-gathering", () => {
        document.body.dataset.gathering = "true";
      });
      window.dispatchEvent(new Event("fixture-hold-next-offer"));
    });
    await host.getByRole("textbox", { name: "Display name" }).fill("Host");
    await host.getByLabel("Room name").fill("Movie night");
    await host.getByRole("button", { name: "Create room" }).click();
    await expect(host.locator("body")).toHaveAttribute(
      "data-gathering",
      "true",
    );
    expect(commands).toEqual(["voice.turn.credentials"]);
    await guest.goto(host.url());
    await guest.getByRole("textbox", { name: "Display name" }).fill("Guest");
    await guest.getByRole("button", { name: "Join room" }).click();
    await expect
      .poll(() => commands.includes("voice.subscriber.answer"))
      .toBe(true);
    await expect
      .poll(() => commands.includes("voice.subscriber.connected"))
      .toBe(true);
    expect(commands).not.toContain("voice.publisher.session.create");
    await host.evaluate(() =>
      window.dispatchEvent(new Event("fixture-release-offer")),
    );
    await expect(
      host
        .locator("header.room-header")
        .getByRole("button", { name: "Mute microphone" }),
    ).toBeVisible();
    await expect
      .poll(() => commands.includes("voice.publisher.offer"))
      .toBe(true);
    await expect
      .poll(() => commands.includes("voice.publisher.connected"))
      .toBe(true);
    expect(commands.filter((type) => type !== "voice.publisher.mute")).toEqual([
      "voice.turn.credentials",
      "voice.turn.credentials",
      "voice.subscriber.session.create",
      "voice.subscriber.offer.request",
      "voice.subscriber.answer",
      "voice.subscriber.connected",
      "voice.publisher.session.create",
      "voice.publisher.offer",
      "voice.publisher.connected",
    ]);
    await expect(
      guest
        .getByRole("listitem")
        .filter({ has: guest.getByText("Host", { exact: true }) })
        .getByText("Mic unmuted", { exact: true }),
    ).toBeVisible();
  } finally {
    await Promise.all([hostContext.close(), guestContext.close()]);
  }
});

test("three speakers have one sender and two receivers each and replace only the failed receiver", async ({
  browser,
  baseURL,
}) => {
  if (!baseURL) throw new Error("Expected a loopback test origin.");
  const contexts = await Promise.all(
    Array.from({ length: 3 }, () => browser.newContext({ baseURL })),
  );
  try {
    await Promise.all(
      contexts.map((context) => fixture(context, baseURL, true)),
    );
    const pages = await Promise.all(
      contexts.map((context) => context.newPage()),
    );
    const [host, listener, other] = pages;
    const listenerRequests: string[] = [];
    listener.on("websocket", (socket) =>
      socket.on("framesent", ({ payload }) => {
        const frame = JSON.parse(payload.toString());
        if (frame.type === "voice.subscriber.session.create")
          listenerRequests.push(frame.payload.publicationId);
      }),
    );
    const publications: string[] = [];
    let connects = 0;
    host.on("websocket", (socket) =>
      socket.on("framesent", ({ payload }) => {
        const frame = JSON.parse(payload.toString());
        if (frame.type === "voice.publisher.session.create") connects++;
        if (frame.type === "voice.subscriber.session.create")
          publications.push(frame.payload.publicationId);
      }),
    );
    for (const [index, page] of pages.entries()) {
      await page.goto(index === 0 ? "/" : host.url());
      if (index === 0)
        await host.evaluate(() =>
          window.dispatchEvent(new Event("fixture-hold-publisher")),
        );
      if (index === 1)
        await listener.evaluate(() =>
          window.dispatchEvent(new Event("fixture-hold-subscriber")),
        );
      if (index === 0) await page.getByLabel("Room name").fill("Movie night");
      await page
        .getByRole("textbox", { name: "Display name" })
        .fill("Speaker " + index);
      await page
        .getByRole("button", {
          name: index === 0 ? "Create room" : "Join room",
        })
        .click();
      await expect(
        page
          .locator("header.room-header")
          .getByRole("button", { name: "Mute microphone" }),
      ).toBeVisible();
      if (index === 0)
        await expect(host.locator("body")).toHaveAttribute(
          "data-answer-applied",
          "true",
        );
      if (index === 1) {
        // The second speaker joined after the first applied its SDP answer.
        // Its own publication can succeed without discovering the pending peer.
        await expect.poll(() => publications.length).toBe(1);
        expect(listenerRequests).toHaveLength(0);
      }
    }
    const hostVoice = (page: typeof host) =>
      page
        .getByRole("listitem")
        .filter({ has: page.getByText("Speaker 0", { exact: true }) });
    await expect.poll(() => listenerRequests.length).toBe(1);
    await expect(
      hostVoice(listener).getByText("Waiting for publisher", { exact: true }),
    ).toBeVisible();
    await host.evaluate(() =>
      window.dispatchEvent(new Event("fixture-connect-voice")),
    );
    await expect(
      hostVoice(other).getByText("Voice connected", { exact: true }),
    ).toBeVisible();
    await expect(
      hostVoice(listener).getByText("Subscribing", { exact: true }),
    ).toBeVisible();
    await expect.poll(() => listenerRequests.length).toBe(2);
    await listener.evaluate(() =>
      window.dispatchEvent(new Event("fixture-connect-voice")),
    );
    await expect(
      hostVoice(listener).getByText("Voice connected", { exact: true }),
    ).toBeVisible();
    const checkPeers = async () => {
      for (const page of pages) {
        await expect
          .poll(() =>
            page.evaluate(() => {
              window.dispatchEvent(new Event("fixture-count-peers"));
              return document.body.dataset.peerCounts;
            }),
          )
          .toBe(JSON.stringify(["answer", "answer", "offer"]));
      }
    };
    await checkPeers();
    expect(new Set(publications).size).toBe(2);
    expect(publications).toHaveLength(2);
    await host.evaluate(() =>
      window.dispatchEvent(new Event("fixture-fail-one-receiver")),
    );
    await expect.poll(() => publications.length).toBe(3);
    await checkPeers();
    expect(new Set(publications).size).toBe(2);
    expect(connects).toBe(1);
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
});
