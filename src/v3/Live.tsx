import { useRef, useState } from "react";
import { x } from "../scratch/lib";
import {
  BufferTarget,
  CanvasSource,
  Mp4OutputFormat,
  Output,
  Quality,
} from "mediabunny";

/**
 * TO DO
 * Desktop UI
 * Mobile UI
 * Switch cam
 * Record audio
 * Keyboard shortcuts
 * Chose codec and quality for record
 *
 * DONE
 * Glitch effects
 * Record video
 */

const codec = "avc1.42E01F"; // constrained baseline h264

const useMut = <T,>(init: T) => {
  const [value, setValue] = useState(init);
  const ref = useRef(value);
  const set = (newValue: T) => {
    setValue(newValue);
    ref.current = newValue;
  };
  return { value, set, ref };
};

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

  const recPhase = useMut<"ready" | "starting" | "active" | "finalizing">(
    "ready",
  );
  const [recSrc, setRecSrc] = useState("");

  const startRecording = async () => {
    if (!canvas.current) throw new Error("no canvas");

    recPhase.set("starting");
    const source = new CanvasSource(canvas.current, {
      codec: "avc",
      quality: new Quality("very-high"),
    });
    const output = new Output({
      format: new Mp4OutputFormat(),
      target: new BufferTarget(),
    });
    output.addVideoTrack(source);
    await output.start();
    let t0 = -1;
    const loop = async () => {
      if (recPhase.ref.current === "active") {
        const t = performance.now() / 1000;
        if (t0 === -1) t0 = t;
        const ts = t - t0;
        console.log(ts);
        await source.add(ts);
        requestAnimationFrame(loop);
      } else {
        await output.finalize();
        setRecSrc(URL.createObjectURL(new Blob([x(output.target.buffer)])));
        recPhase.set("ready");
      }
    };
    recPhase.set("active");
    loop();
  };

  const stopRecording = () => {
    recPhase.set("finalizing");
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
      <button onClick={startRecording}>Start recording</button>
      <button onClick={stopRecording}>Stop recording</button>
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
      {recSrc && (
        <video
          src={recSrc}
          style={{ transform: "scaleX(-1)" }}
          controls
          muted
          autoPlay
          loop
        />
      )}
    </div>
  );
};
