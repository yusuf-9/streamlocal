export function dedupe(array, key) {
  return array.filter((item, index, self) => self.findIndex((i) => i[key] === item[key]) === index);
}

export const generateUUID = () => {
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
};

export const goHome = () => {
  window.location.href = import.meta.env.BASE_URL || "/";
};

function waitForVideoData(video, timeoutMs = 5000) {
  if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
    return Promise.resolve();
  }

  return new Promise((resolve, reject) => {
    const cleanup = () => {
      video.removeEventListener("loadeddata", handleReady);
      video.removeEventListener("canplay", handleReady);
      video.removeEventListener("error", handleError);
      window.clearTimeout(timer);
    };

    const handleReady = () => {
      if (video.videoWidth > 0 && video.videoHeight > 0) {
        cleanup();
        resolve();
      }
    };

    const handleError = () => {
      cleanup();
      reject(new Error("The feed could not be captured."));
    };

    const timer = window.setTimeout(() => {
      cleanup();
      reject(new Error("The feed took too long to capture."));
    }, timeoutMs);

    video.addEventListener("loadeddata", handleReady);
    video.addEventListener("canplay", handleReady);
    video.addEventListener("error", handleError);
  });
}

function canvasToBlob(canvas) {
  return new Promise((resolve, reject) => {
    if (typeof canvas.toBlob !== "function") {
      try {
        const dataUrl = canvas.toDataURL("image/png");
        const [header, data] = dataUrl.split(",");
        const mimeType = header.match(/:(.*?);/)?.[1] || "image/png";
        const binary = atob(data);
        const bytes = new Uint8Array(binary.length);
        for (let index = 0; index < binary.length; index += 1) {
          bytes[index] = binary.charCodeAt(index);
        }
        resolve(new Blob([bytes], { type: mimeType }));
      } catch (error) {
        reject(error);
      }
      return;
    }

    canvas.toBlob((blob) => {
      if (blob) {
        resolve(blob);
      } else {
        reject(new Error("The feed could not be captured."));
      }
    }, "image/png");
  });
}

function downloadBlob(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function sanitizeFileName(value) {
  return (
    (value || "feed")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "feed"
  );
}

export async function captureFeedScreenshot(video, { userName, mirrored = false } = {}) {
  if (!video) {
    throw new Error("The feed is not ready to be captured yet.");
  }

  await waitForVideoData(video);

  const width = video.videoWidth;
  const height = video.videoHeight;
  if (!width || !height) {
    throw new Error("The feed is not ready to be captured yet.");
  }

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;

  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("The feed could not be captured.");
  }

  if (mirrored) {
    context.translate(width, 0);
    context.scale(-1, 1);
  }
  context.drawImage(video, 0, 0, width, height);

  const blob = await canvasToBlob(canvas);
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const fileName = `meetrix-${sanitizeFileName(userName)}-${timestamp}.png`;

  downloadBlob(blob, fileName);

  return { blob, fileName, width, height };
}
