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
 * Record glitchy audio
 * Chose codec and quality for record
 * Errors handling and display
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
 * Half opaque video while breaking
 * Skip rec while breaking
 * Wtf firefox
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
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  const camPhase = useMut<Phase>("ready");

  let isStretching = useMut(false);
  let isBreaking = useMut(false);
  let isGliding = useMut(false);
  let isKeyframing = useMut(false);
  const [stretchFactor, setStretchFactor] = useState("4");
  const stretchFactorRef = useRef(+stretchFactor);

  const start = async () => {
    camPhase.set("busy");

    if (!canvasRef.current) throw new Error("no canvas");
    if (!videoRef.current) throw new Error("no video");
    const ctx = x(canvasRef.current.getContext("2d"));
    const video = videoRef.current;

    const stream = await navigator.mediaDevices.getUserMedia({
      video: true,
      audio: true,
    });
    video.srcObject = stream;
    await video.play();
    const width = video.videoWidth;
    const height = video.videoHeight;
    canvasRef.current.width = width;
    canvasRef.current.height = height;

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
        if (isBreaking.ref.current) return;
        if (isGliding.ref.current && lastChunk) {
          decoder.decode(lastChunk);
          return;
        }
        lastChunk = chunk;
        if (isStretching.ref.current) {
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
        timestamp: performance.now() * 1000,
      });
      encoder.encode(frame, {
        keyFrame: firstFrame || isKeyframing.ref.current,
      });
      if (isKeyframing.ref.current) isKeyframing.ref.current = false;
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
    if (!canvasRef.current) throw new Error("no canvas");
    if (recPhase.ref.current !== "ready") return;
    recPhase.set("busy");
    setRecSrc("");
    const output = new Output({
      format: new Mp4OutputFormat(),
      target: new BufferTarget(),
    });

    const source = new CanvasSource(canvasRef.current, {
      codec: "avc",
      quality: new Quality("very-high"),
    });
    output.addVideoTrack(source);

    const audioStream = await navigator.mediaDevices.getUserMedia({
      audio: true,
    });
    const audioTrack = x(audioStream.getAudioTracks()[0]);
    const audioSource = new MediaStreamAudioTrackSource(audioTrack, {
      codec: "opus",
      quality: new Quality("very-high"),
    });
    output.addAudioTrack(audioSource);

    await output.start();
    let recTime = 0;
    let currentTime = performance.now() / 1000;
    let lastTime = currentTime;
    const loop = async () => {
      if (recPhase.ref.current === "active") {
        let currentTime = performance.now() / 1000;
        const deltaTime = currentTime - lastTime;
        if (!isBreaking.ref.current) {
          if (audioSource.paused) audioSource.resume();
          recTime += deltaTime;
          await source.add(recTime);
        } else {
          if (!audioSource.paused) audioSource.pause();
        }
        lastTime = currentTime;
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
      <canvas ref={canvasRef} />
      <video
        ref={videoRef}
        muted
        className="cam"
        style={{ opacity: isBreaking.value ? 0.5 : 0 }}
      />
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
                onTrigger={() => isStretching.set(true)}
                onRelease={() => isStretching.set(false)}
              />
              <LiveButton
                icon="arrow_shape_up_stack_2"
                label="Glide"
                shortcut="g"
                toggle
                onTrigger={() => isGliding.set(true)}
                onRelease={() => isGliding.set(false)}
              />
              <LiveButton
                icon="modeling"
                label="Break"
                shortcut="b"
                toggle
                onTrigger={() => isBreaking.set(true)}
                onRelease={() => isBreaking.set(false)}
              />
              <LiveButton
                icon="mop"
                label="Clean"
                shortcut="c"
                onTrigger={() => isKeyframing.set(true)}
                onRelease={() => isKeyframing.set(false)}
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
