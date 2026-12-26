// Windows 32x32 occluded background tab screenshot recovery via CDP Page.startScreencast.
// Never activates or steals focus from the user's visible tab.

import { send } from "./cdp.js";

const OCCLUDED_MAX_DIM = 32;
const DEFAULT_CAPTURE_TIMEOUT_MS = 12_000;
const FALLBACK_FRAME_TIMEOUT_MS = 6_000;

function decodeBase64Prefix(base64, maxBytes = 256) {
  if (typeof base64 !== "string" || base64.length < 8) return null;
  const maxChars = maxBytes === Infinity ? base64.length : Math.min(base64.length, Math.ceil((maxBytes * 4) / 3) + 4);
  const sliced = maxChars >= base64.length ? base64 : base64.slice(0, maxChars - (maxChars % 4));
  try {
    const raw = atob(sliced);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

function isJpegSofMarker(marker) {
  return (
    (marker >= 0xc0 && marker <= 0xc3) ||
    (marker >= 0xc5 && marker <= 0xc7) ||
    (marker >= 0xc9 && marker <= 0xcb) ||
    (marker >= 0xcd && marker <= 0xcf)
  );
}

function scanJpegSof(bytes) {
  let i = 2;
  while (i < bytes.length) {
    while (i < bytes.length && bytes[i] !== 0xff) i += 1;
    while (i < bytes.length && bytes[i] === 0xff) i += 1;
    if (i >= bytes.length) return { done: false };
    const marker = bytes[i];
    i += 1;
    // Standalone markers without length field (RST0..RST7, TEM, SOI, EOI)
    if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) {
      if (marker === 0xd9) return { done: true, dims: null };
      continue;
    }
    // Start of Scan (compressed image data): no SOF will follow
    if (marker === 0xda) return { done: true, dims: null };
    if (i + 1 >= bytes.length) return { done: false };
    const len = (bytes[i] << 8) | bytes[i + 1];
    if (len < 2) return { done: true, dims: null };
    if (isJpegSofMarker(marker)) {
      if (i + 6 >= bytes.length) return { done: false };
      const height = (bytes[i + 3] << 8) | bytes[i + 4];
      const width = (bytes[i + 5] << 8) | bytes[i + 6];
      return { done: true, dims: { width, height, format: "jpeg" } };
    }
    if (i + len > bytes.length) return { done: false };
    i += len;
  }
  return { done: false };
}

/** Parses width and height from a base64 PNG or JPEG image header without DOM dependencies. */
export function parseImageDimensionsFromBase64(base64) {
  const bytes = decodeBase64Prefix(base64, 4096);
  if (!bytes || bytes.length < 24) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A, IHDR width at offset 16..19, height at 20..23
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    const width =
      ((bytes[16] << 24) | (bytes[17] << 16) | (bytes[18] << 8) | bytes[19]) >>> 0;
    const height =
      ((bytes[20] << 24) | (bytes[21] << 16) | (bytes[22] << 8) | bytes[23]) >>> 0;
    return { width, height, format: "png" };
  }

  // JPEG: FF D8 ... scan past arbitrarily large EXIF/ICC/XMP segments until SOF
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    const first = scanJpegSof(bytes);
    if (first.done) return first.dims;
    for (const budget of [65_536, 524_288, Infinity]) {
      const expanded = decodeBase64Prefix(base64, budget);
      if (!expanded) return null;
      const scan = scanJpegSof(expanded);
      if (scan.done || budget === Infinity) return scan.dims ?? null;
    }
  }
  return null;
}

/** Detects Windows background-tab 32x32 or degenerate blank captures. */
export function isOccludedOrTinyCapture(shot) {
  if (!shot || typeof shot.data !== "string" || shot.data.length < 48) {
    return true;
  }
  const dims = parseImageDimensionsFromBase64(shot.data);
  if (!dims) return false;
  return dims.width <= OCCLUDED_MAX_DIM || dims.height <= OCCLUDED_MAX_DIM;
}

async function captureViaViewportScreencast(t, format, quality, timeoutMs) {
  const { tabId } = t;
  const metrics = await send(tabId, "Page.getLayoutMetrics").catch(() => ({}));
  const view = metrics.cssVisualViewport || metrics.layoutViewport || {};
  const maxWidth = Math.max(320, Math.min(Math.round(view.clientWidth || 1280), 2560));
  const maxHeight = Math.max(240, Math.min(Math.round(view.clientHeight || 800), 1600));

  return new Promise((resolve) => {
    let settled = false;
    let timer = 0;

    const finish = async (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      chrome.debugger.onEvent.removeListener(onFrame);
      if (!t.kept) {
        await send(tabId, "Page.stopScreencast").catch(() => {});
      }
      resolve(result);
    };

    const onFrame = (src, method, params) => {
      if (src.tabId !== tabId || src.sessionId || method !== "Page.screencastFrame") return;
      void send(tabId, "Page.screencastFrameAck", { sessionId: params.sessionId }).catch(() => {});
      const candidate = {
        data: params.data,
        recoveredViaScreencast: true,
        width: params.metadata?.deviceWidth || maxWidth,
        height: params.metadata?.deviceHeight || maxHeight,
      };
      if (!isOccludedOrTinyCapture(candidate)) {
        void finish(candidate);
      }
    };

    chrome.debugger.onEvent.addListener(onFrame);
    timer = setTimeout(() => void finish(null), timeoutMs);

    void send(tabId, "Page.startScreencast", {
      format: format === "png" ? "png" : "jpeg",
      ...(format === "png" ? {} : { quality: quality || 80 }),
      maxWidth,
      maxHeight,
      everyNthFrame: 1,
    }).catch(() => void finish(null));
  });
}

/**
 * Captures a screenshot without bringing a background tab to front:
 * 1. Starts a lightweight 32x32 Page.startScreencast nudge so Windows composites hidden tabs.
 * 2. Runs Page.captureScreenshot.
 * 3. If the result is missing or a degenerate <= 32x32 occluded frame, falls back cleanly to a
 *    full-viewport Page.startScreencast frame capture.
 */
export async function captureBackgroundSafe(t, params = {}, timeoutMs = DEFAULT_CAPTURE_TIMEOUT_MS) {
  const { tabId } = t;
  const format = params.format === "png" ? "png" : "jpeg";
  const quality = params.quality || 80;

  const ackNudgeFrame = (src, method, payload) => {
    if (src.tabId === tabId && !src.sessionId && method === "Page.screencastFrame") {
      void send(tabId, "Page.screencastFrameAck", { sessionId: payload.sessionId }).catch(() => {});
    }
  };

  chrome.debugger.onEvent.addListener(ackNudgeFrame);
  t.casts = (t.casts || 0) + 1;
  let timer = 0;
  let primary = null;
  try {
    const attempt = (async () => {
      if (t.casts === 1 && !t.kept) {
        await send(tabId, "Page.startScreencast", {
          format: "png",
          maxWidth: OCCLUDED_MAX_DIM,
          maxHeight: OCCLUDED_MAX_DIM,
        }).catch(() => {});
      }
      return send(tabId, "Page.captureScreenshot", params);
    })();
    primary = await Promise.race([
      attempt.catch(() => null),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(null), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
    if (--t.casts === 0 && !t.kept) {
      await send(tabId, "Page.stopScreencast").catch(() => {});
    }
    chrome.debugger.onEvent.removeListener(ackNudgeFrame);
  }

  const intentionalSmallClip = Boolean(
    params.clip && (params.clip.width <= OCCLUDED_MAX_DIM || params.clip.height <= OCCLUDED_MAX_DIM)
  );
  if (primary && (intentionalSmallClip ? typeof primary.data === "string" && primary.data.length >= 48 : !isOccludedOrTinyCapture(primary))) {
    const dims = parseImageDimensionsFromBase64(primary.data);
    return {
      data: primary.data,
      recoveredViaScreencast: false,
      ...(dims ? { width: dims.width, height: dims.height } : {}),
    };
  }

  // Primary capture timed out or returned an occluded <= 32x32 frame: recover via viewport screencast.
  const fallback = await captureViaViewportScreencast(
    t,
    format,
    quality,
    Math.min(FALLBACK_FRAME_TIMEOUT_MS, timeoutMs)
  );
  return fallback;
}
