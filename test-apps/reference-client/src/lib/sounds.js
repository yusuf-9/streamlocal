const sources = {
  positive: "positive-alert.mp3",
  positiveSelf: "positive-alert-2.mp3",
  negative: "negative-alert.mp3",
  message: "message-notification.mp3",
};

const audioCache = new Map();

function getAudio(name) {
  if (!audioCache.has(name)) {
    const audio = new Audio(`${import.meta.env.BASE_URL}${sources[name]}`);
    audio.preload = "auto";
    audioCache.set(name, audio);
  }
  return audioCache.get(name);
}

function play(name) {
  const audio = getAudio(name);
  audio.currentTime = 0;
  audio.play().catch((error) => {
    console.warn(`Failed to play ${name} alert:`, error);
  });
}

export function playPositiveAlert() {
  play("positive");
}

export function playPositiveAlertSelf() {
  play("positiveSelf");
}

export function playNegativeAlert() {
  play("negative");
}

export function playMessageNotification() {
  play("message");
}
