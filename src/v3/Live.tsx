import { useEffect, useRef, useState } from "react";
import { x } from "../scratch/lib";
import {
  BufferTarget,
  CanvasSource,
  MediaStreamAudioTrackSource,
  Mp4OutputFormat,
  Output,
  Quality,
} from "mediabunny";
import "./Live.css";
import { Icon } from "../components/Icon";
import { useMut } from "./core";

/**
 * TO DO
 * Switch cam
 * Record glitchy audio
 * Chose codec and quality for record
 * Errors handling and display
 * Half opaque video while breaking
 *
 * DONE
 * Glitch effects
 * Record video
 * Desktop UI
 * Mobile UI
 * Fix mobile orientation bug
 * Stretch UI
 * Keyboard shortcuts
 * Fix mobile button bug
 * Record audio
 */

const codec = "avc1.42E01F"; // constrained baseline h264

const LiveButton = ({
  icon,
  label,
  onTrigger = () => {},
  onRelease = () => {},
  shortcut = "",
  toggle = false,
}: {
  icon: string;
  label: string;
  onTrigger?: () => unknown;
  onRelease?: () => unknown;
  shortcut?: string;
  toggle?: boolean;
}) => {
  const [active, setActive] = useState(false);
  const activeRef = useRef(active);

  const trigger = () => {
    if (toggle) {
      if (activeRef.current) return;
      activeRef.current = true;
      setActive(true);
      onTrigger();
    } else {
      onTrigger();
      setActive(true);
      requestAnimationFrame(() => {
        setActive(false);
      });
    }
  };
  const release = () => {
    if (toggle) {
      if (!activeRef.current) return;
      activeRef.current = false;
      setActive(false);
      onRelease();
    } else {
      onRelease();
    }
  };

  useEffect(() => {
    const onKeyDown = (evt: KeyboardEvent) => {
      if (evt.key !== shortcut) return;
      trigger();
    };
    const onKeyUp = (evt: KeyboardEvent) => {
      if (evt.key !== shortcut) return;
      release();
    };
    addEventListener("keydown", onKeyDown);
    addEventListener("keyup", onKeyUp);
    return () => {
      removeEventListener("keydown", onKeyDown);
      removeEventListener("keyup", onKeyUp);
    };
  }, [shortcut]);

  return (
    <button
      className={`LiveButton ${active ? "--active" : ""}`}
      onClick={toggle && active ? release : trigger}
    >
      <Icon name={icon} />
      <span className="no-mobile">{label}</span>
    </button>
  );
};

type Phase = "ready" | "busy" | "active";

export const Live = () => {
  const canvas = useRef<HTMLCanvasElement>(null);

  const camPhase = useMut<Phase>("ready");

  let isStretching = useRef(false);
  let isBreaking = useRef(false);
  let isGliding = useRef(false);
  let isKeyframing = useRef(false);
  const [stretchFactor, setStretchFactor] = useState("4");
  const stretchFactorRef = useRef(+stretchFactor);

  const start = async () => {
    camPhase.set("busy");

    if (!canvas.current) throw new Error("no canvas");
    const ctx = x(canvas.current.getContext("2d"));
    const video = document.createElement("video");

    const stream = await navigator.mediaDevices.getUserMedia({
      video: true,
      audio: true,
    });
    video.muted = true;
    video.srcObject = stream;
    await video.play();
    const width = video.videoWidth;
    const height = video.videoHeight;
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

    // new VideoFrame(video) can return the raw, un-rotated coded buffer on mobile
    // (e.g. iOS reports landscape coded dims while video/track report portrait).
    // Drawing into a canvas first forces the browser's display-oriented frame,
    // baking in the correct orientation before encoding.
    const camCopyCanvas = new OffscreenCanvas(width, height);
    const camCopyCtx = x(camCopyCanvas.getContext("2d"));

    let firstFrame = true;
    const loop = () => {
      camCopyCtx.drawImage(video, 0, 0, width, height);
      const frame = new VideoFrame(camCopyCanvas, {
        timestamp: performance.now() / 1000,
      });
      encoder.encode(frame, { keyFrame: firstFrame || isKeyframing.current });
      if (isKeyframing.current) isKeyframing.current = false;
      frame.close();
      firstFrame = false;
      requestAnimationFrame(loop);
    };
    camPhase.set("active");
    loop();
  };

  const recPhase = useMut<Phase>("ready");
  const [recSrc, setRecSrc] = useState("");

  const startRecording = async () => {
    if (!canvas.current) throw new Error("no canvas");
    if (recPhase.ref.current !== "ready") return;
    recPhase.set("busy");
    setRecSrc("");
    const output = new Output({
      format: new Mp4OutputFormat(),
      target: new BufferTarget(),
    });

    const source = new CanvasSource(canvas.current, {
      codec: "avc",
      quality: new Quality("very-high"),
    });
    output.addVideoTrack(source);

    const audioStream = await navigator.mediaDevices.getUserMedia({
      audio: true,
    });
    const audioTrack = x(audioStream.getAudioTracks()[0]);
    const audioSource = new MediaStreamAudioTrackSource(audioTrack, {
      codec: "aac",
      quality: new Quality("very-high"),
    });
    output.addAudioTrack(audioSource);

    await output.start();
    let t0 = -1;
    const loop = async () => {
      if (recPhase.ref.current === "active") {
        const t = performance.now() / 1000;
        if (t0 === -1) t0 = t;
        const ts = t - t0;
        await source.add(ts);
        requestAnimationFrame(loop);
      } else {
        audioTrack.stop();
        await output.finalize();
        setRecSrc(URL.createObjectURL(new Blob([x(output.target.buffer)])));
        recPhase.set("ready");
      }
    };
    recPhase.set("active");
    loop();
  };

  const stopRecording = () => {
    if (recPhase.ref.current !== "active") return;
    recPhase.set("busy");
  };

  return (
    <div className="live">
      <canvas ref={canvas} />
      <div className="controls">
        {camPhase.value === "ready" && (
          <div>
            <LiveButton
              icon="video_camera_front"
              label="Start cam"
              onTrigger={start}
            />
          </div>
        )}
        {camPhase.value === "active" && (
          <>
            <div>
              <LiveButton
                icon="wind_power"
                label="Stretch"
                shortcut="s"
                toggle
                onTrigger={() => (isStretching.current = true)}
                onRelease={() => (isStretching.current = false)}
              />
              <LiveButton
                icon="arrow_shape_up_stack_2"
                label="Glide"
                shortcut="g"
                toggle
                onTrigger={() => (isGliding.current = true)}
                onRelease={() => (isGliding.current = false)}
              />
              <LiveButton
                icon="modeling"
                label="Break"
                shortcut="b"
                toggle
                onTrigger={() => (isBreaking.current = true)}
                onRelease={() => (isBreaking.current = false)}
              />
              <LiveButton
                icon="mop"
                label="Clean"
                shortcut="c"
                onTrigger={() => (isKeyframing.current = true)}
                onRelease={() => (isKeyframing.current = false)}
              />
              <input
                type="range"
                min="1"
                max="10"
                value={stretchFactor}
                onChange={(evt) => {
                  setStretchFactor(evt.target.value);
                  if (isNaN(evt.target.valueAsNumber)) return;
                  stretchFactorRef.current = evt.target.valueAsNumber;
                }}
              />
              <LiveButton
                icon="stop_circle"
                label="Record"
                shortcut="r"
                onTrigger={startRecording}
                onRelease={stopRecording}
                toggle
              />
            </div>
            {recSrc && (
              <>
                <div>
                  <video
                    className="rec"
                    src={recSrc}
                    controls
                    muted
                    autoPlay
                    loop
                  />
                </div>
                <div>
                  <a
                    href={recSrc}
                    download={`SupermoshLive_${new Date().toLocaleDateString("sv")}_${new Date().toLocaleTimeString("sv").replaceAll(":", "-")}.mp4`}
                    style={{ color: "white", textShadow: "0 0 5px black" }}
                  >
                    Download
                  </a>
                </div>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
};
