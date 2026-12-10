import { useRef } from "react";
import { x } from "../scratch/lib";

const codec = "avc1.42E01F"; // constrained baseline h264

export const Live = () => {
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);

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

    let isStretching = false;
    let isBreaking = false;
    let isGliding = false;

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
    encoder.configure({ codec, width, height });

    let firstFrame = true;
    const loop = () => {
      const frame = new VideoFrame(x(video.current));
      encoder.encode(frame, { keyFrame: firstFrame });
      frame.close();
      firstFrame = false;
      requestAnimationFrame(loop);
    };
    loop();
  };
  return (
    <div>
      <button onClick={start}>Start</button>
      <video ref={video} muted />
      <canvas ref={canvas} />
    </div>
  );
};
