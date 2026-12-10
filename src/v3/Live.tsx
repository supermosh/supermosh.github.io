import { useRef, useState } from "react";
import { x } from "../scratch/lib";

/**
 * TO DO
 * Desktop UI
 * Mobile UI
 * Switch cam
 * Record video
 * Record audio
 * Keyboard shortcuts
 *
 * DONE
 * Glitch effects
 */

const codec = "avc1.42E01F"; // constrained baseline h264

export const Live = () => {
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);

  let isStretching = useRef(false);
  let isBreaking = useRef(false);
  let isGliding = useRef(false);
  let isKeyframing = useRef(false);
  const [stretchFactor, setStretchFactor] = useState("4");
  const stretchFactorRef = useRef(+stretchFactor);

  const start = async () => {
    if (!video.current) throw new Error("no video element");
    if (!canvas.current) throw new Error("no canvas");
    const ctx = x(canvas.current.getContext("2d"));

    const stream = await navigator.mediaDevices.getUserMedia({ video: true });
    video.current.srcObject = stream;
    await video.current.play();
    const width = video.current.videoWidth;
    const height = video.current.videoHeight;
    canvas.current.width = width;
    canvas.current.height = height;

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
        if (isBreaking.current) return;
        if (isGliding.current && lastChunk) {
          decoder.decode(lastChunk);
          return;
        }
        lastChunk = chunk;
        if (isStretching.current) {
          for (let i = 0; i < stretchFactorRef.current; i++)
            decoder.decode(chunk);
          return;
        }
        decoder.decode(chunk);
      },
    });
    encoder.configure({ codec, width, height });

    let firstFrame = true;
    const loop = () => {
      const frame = new VideoFrame(x(video.current));
      encoder.encode(frame, { keyFrame: firstFrame || isKeyframing.current });
      if (isKeyframing.current) isKeyframing.current = false;
      frame.close();
      firstFrame = false;
      requestAnimationFrame(loop);
    };
    loop();
  };
  return (
    <div>
      <button onClick={start}>Start</button>
      <button
        onMouseDown={() => {
          isStretching.current = true;
        }}
        onMouseUp={() => {
          isStretching.current = false;
        }}
      >
        Stretch
      </button>
      <button
        onMouseDown={() => {
          isGliding.current = true;
        }}
        onMouseUp={() => {
          isGliding.current = false;
        }}
      >
        Glide
      </button>
      <button
        onMouseDown={() => {
          isBreaking.current = true;
        }}
        onMouseUp={() => {
          isBreaking.current = false;
        }}
      >
        Break
      </button>
      <button
        onMouseDown={() => {
          isKeyframing.current = true;
        }}
        onMouseUp={() => {
          isKeyframing.current = false;
        }}
      >
        Keyframe
      </button>
      <input
        type="number"
        min={1}
        step={1}
        value={stretchFactor}
        onChange={(evt) => {
          setStretchFactor(evt.target.value);
          if (isNaN(evt.target.valueAsNumber)) return;
          stretchFactorRef.current = evt.target.valueAsNumber;
        }}
      />
      <video ref={video} muted style={{ transform: "scaleX(-1)" }} />
      <canvas ref={canvas} style={{ transform: "scaleX(-1)" }} />
    </div>
  );
};
