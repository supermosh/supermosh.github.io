// const codec = "vp8";
// const codec = "avc1.42E01E"; // baseline h264, low resolution only
const codec = "avc1.42E01F"; // constrained baseline h264

const video = document.createElement("video");
// document.body.append(video);
video.style.transform = "scaleX(-1)";
video.muted = true;

const stream = await navigator.mediaDevices.getUserMedia({
  video: {
    facingMode: {
      ideal: "environment",
    },
    width: { min: 1080 },
  },
});
video.srcObject = stream;
await video.play();

const canvas = document.createElement("canvas");
document.body.append(canvas);
canvas.width = video.videoWidth;
canvas.height = video.videoHeight;
canvas.style.transform = "scaleX(-1)";
canvas.style.width = "100vw";
canvas.style.height = "100vh";
canvas.style.objectFit = "cover";
const ctx = canvas.getContext("2d")!;

document.body.style.margin = "0";
document.body.style.overflow = "hidden";

let isStretching = false;
let isBreaking = false;
let isGliding = false;
document.addEventListener("mousedown", () => {
  isStretching = true;
});
document.addEventListener("mouseup", () => {
  isStretching = false;
});
document.addEventListener("keydown", (evt) => {
  switch (evt.key) {
    case "s":
      isStretching = true;
      break;
    case "b":
      isBreaking = true;
      break;
    case "g":
      isGliding = true;
      break;
  }
});
document.addEventListener("keyup", (evt) => {
  switch (evt.key) {
    case "s":
      isStretching = false;
      break;
    case "b":
      isBreaking = false;
      break;
    case "g":
      isGliding = false;
      break;
  }
});

let decoderConfigured = false;
let needsKeyFrame = true;
let lastChunk: EncodedVideoChunk | null = null;
const decoder = new VideoDecoder({
  error: console.error,
  output: (frame) => {
    ctx.drawImage(frame, 0, 0);
    frame.close();
  },
});
const encoder = new VideoEncoder({
  error: console.error,
  output: (chunk, metadata) => {
    // make sure the video stream is rightly initialized
    if (metadata?.decoderConfig) {
      decoder.configure(metadata.decoderConfig);
      decoderConfigured = true;
      needsKeyFrame = true;
    }
    if (!decoderConfigured) {
      if (chunk.type === "delta") return;
      throw new Error(
        "The encoder did not provide a decoder configuration for AVC.",
      );
    }
    if (needsKeyFrame && chunk.type !== "key") return;
    needsKeyFrame = false;

    // glitch
    if (isBreaking) return;
    if (isGliding && lastChunk) {
      decoder.decode(lastChunk);
      return;
    }
    lastChunk = chunk;
    if (isStretching) {
      for (let i = 0; i < 4; i++) decoder.decode(chunk);
      return;
    }
    decoder.decode(chunk);
  },
});
encoder.configure({
  codec,
  width: video.videoWidth,
  height: video.videoHeight,
});

let firstFrame = true;
const loop = () => {
  const frame = new VideoFrame(video);
  encoder.encode(frame, { keyFrame: firstFrame });
  frame.close();
  firstFrame = false;
  requestAnimationFrame(loop);
};
loop();
