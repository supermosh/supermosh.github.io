import "./V3.css";

import {
  ALL_FORMATS,
  BlobSource,
  BufferSource,
  BufferTarget,
  CanvasSource,
  Conversion,
  ConversionCanceledError,
  EncodedAudioPacketSource,
  EncodedPacket,
  EncodedPacketSink,
  EncodedVideoPacketSource,
  Input,
  Mp4OutputFormat,
  Output,
  Quality,
  UrlSource,
  VIDEO_CODECS,
  VideoCodec,
  VideoSampleSink,
} from "mediabunny";
import { useEffect, useRef, useState, VideoHTMLAttributes } from "react";

import { x } from "../scratch/lib";
import { NumberInput } from "./NumberInput";

type Media = {
  name: string;
  file: File;
  url: string;
  poster: string;
  pkts: EncodedPacket[];
  audioPkts: EncodedPacket[];
  isConverting: boolean;
  conversionProgress: number;
  conversionError: string;
  width: number;
  height: number;
};

type Clip = {
  id: number;
  name: string;
  effect: "copy" | "glide" | "stretch";
  from: number;
  to: number;
  rate: number;
  duration: number;
  warning: string;
  previewFrame: number;
  repeat: number;
  keepKeys: boolean;
};

const moshers = {
  copy: (from: number, to: number) =>
    Array(to - from)
      .fill(null)
      .map((_, i) => from + i),
  glide: (at: number, duration: number) =>
    Array(duration)
      .fill(null)
      .map(() => at),
  stretch: (from: number, to: number, rate: number) => {
    const length = Math.floor((to - from) / rate);
    return Array(length)
      .fill(null)
      .map((_, i) => Math.floor(from + i * rate));
  },
};

const getPoster = async (file: File) => {
  const input = new Input({
    formats: ALL_FORMATS,
    source: new BlobSource(file),
  });
  const track = await input.getPrimaryVideoTrack();
  if (!track) throw new Error("No video track");
  const decodable = await track.canDecode();
  if (!decodable) throw new Error("Can't decode");
  const sink = new VideoSampleSink(track);

  let sample = await sink.getSample(0);
  // some videos don't start with a 0 timestamp
  if (!sample) {
    const samples = sink.samples();
    for await (const s of samples) {
      sample = s;
      continue;
    }
  }
  sample = x(sample);

  const canvas = new OffscreenCanvas(sample.codedWidth, sample.codedHeight);
  const ctx = x(canvas.getContext("2d"));
  sample.draw(ctx, 0, 0);
  sample.close();
  const blob = await canvas.convertToBlob();
  return URL.createObjectURL(blob);
};

const TimedVideo = ({
  time,
  ...props
}: VideoHTMLAttributes<HTMLVideoElement> & { time: number }) => {
  const [elt, setElt] = useState(null as HTMLVideoElement | null);
  if (elt && !isNaN(time)) elt.currentTime = time;
  return <video {...props} ref={setElt} />;
};

export const V3 = () => {
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const hasFiles = (evt: DragEvent) =>
      !!evt.dataTransfer?.types.includes("Files");

    const onDragOver = (evt: DragEvent) => {
      if (hasFiles(evt)) evt.preventDefault();
    };
    const onDragEnter = (evt: DragEvent) => {
      if (hasFiles(evt)) setIsDragging(true);
    };
    const onDragLeave = (evt: DragEvent) => {
      // Only hide once the drag truly leaves the window, not just between child elements (which would otherwise cause flickering).
      if (evt.relatedTarget === null) setIsDragging(false);
    };
    const onDrop = (evt: DragEvent) => {
      evt.preventDefault();
      setIsDragging(false);
      const input = fileInputRef.current;
      const [file] = evt.dataTransfer?.files ?? [];
      if (!input || input.disabled || !file) return;
      input.files = evt.dataTransfer!.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    };

    window.addEventListener("dragover", onDragOver);
    window.addEventListener("dragenter", onDragEnter);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("dragenter", onDragEnter);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("drop", onDrop);
    };
  }, []);

  const [width, setWidth] = useState(1920);
  const [height, setHeight] = useState(1080);

  const [medias, setMedias] = useState<Media[]>([]);
  const [videoDecoderConfig, setVideoDecoderConfig] =
    useState<VideoDecoderConfig | null>(null);
  const [audioDecoderConfig, setAudioDecoderConfig] =
    useState<AudioDecoderConfig | null>(null);
  const [timeline, setTimeline] = useState<Clip[]>([]);
  const [videoSrc, setVideoSrc] = useState("");
  const [isRendering, setIsRendering] = useState(false);
  const [renderProgress, setRenderProgress] = useState(0);
  const pendingConversionCancels = useRef<Set<string>>(new Set());
  const [renderError, setRenderError] = useState("");
  const [nbSamples, setNbSamples] = useState(0);
  const [reEncodeCodec, setReEncodeCodec] = useState<VideoCodec>("avc");

  const keyframesAt = (pkts: EncodedPacket[]) =>
    pkts
      .map((pkt, i) => ({ pkt, i }))
      .filter(({ pkt }) => pkt.type === "key")
      .map(({ i }) => i);

  const convert = async (media: Media) => {
    media.isConverting = true;
    media.conversionProgress = 0;
    media.conversionError = "";
    setMedias(medias.map((m) => (m.name === media.name ? { ...media } : m)));

    const cancel = () => {
      media.isConverting = false;
      media.conversionProgress = 0;
      media.conversionError = "";
      setMedias(medias.map((m) => (m.name === media.name ? { ...media } : m)));
      pendingConversionCancels.current.delete(media.name);
    };

    try {
      const convInput = new Input({
        formats: ALL_FORMATS,
        source: new BlobSource(media.file),
      });
      const convOutput = new Output({
        format: new Mp4OutputFormat(),
        target: new BufferTarget(),
      });
      const conversion = await Conversion.init({
        input: convInput,
        output: convOutput,
        video: {
          width,
          height,
          fit: "cover",
          forceTranscode: true,
          codec: "avc",
          // Only works for a custom build of mediabunny, else is ignored and we hope for the best
          // avc1 = h264
          // 42 = baseline profile
          // c0 = constrained baseline
          // 2a = level 4.2 (max 522.240MBs, supports 60FPS HD)
          fullCodecString: "avc1.42c02a",
        },
      });
      if (!conversion.isValid)
        throw new Error("Failed to convert to baseline h264 (avc1.42c02a).");
      conversion.onProgress = async (progress: number) => {
        media.conversionProgress = progress;
        setMedias(
          medias.map((m) => (m.name === media.name ? { ...media } : m)),
        );

        if (pendingConversionCancels.current.has(media.name)) {
          await conversion.cancel();
        }
      };
      try {
        await conversion.execute();
      } catch (e) {
        if (e instanceof ConversionCanceledError) {
          cancel();
          return;
        } else {
          throw e;
        }
      }

      const moshInput = new Input({
        formats: ALL_FORMATS,
        source: new BufferSource(x(convOutput.target.buffer)),
      });

      const videoTrack = x(await moshInput.getPrimaryVideoTrack());
      setVideoDecoderConfig(x(await videoTrack.getDecoderConfig()));
      const sink = new EncodedPacketSink(videoTrack);
      const pkts: EncodedPacket[] = [];
      for await (const pkt of sink.packets()) {
        pkts.push(pkt);
        if (pendingConversionCancels.current.has(media.name)) {
          cancel();
          return;
        }
      }

      const audioTrack = x(await moshInput.getPrimaryAudioTrack());
      setAudioDecoderConfig(x(await audioTrack.getDecoderConfig()));
      const audioSink = new EncodedPacketSink(audioTrack);
      const audioPkts = [] as EncodedPacket[];
      for await (const pkt of audioSink.packets()) {
        audioPkts.push(pkt);
        if (pendingConversionCancels.current.has(media.name)) {
          cancel();
          return;
        }
      }

      media.conversionProgress = 1;
      media.isConverting = false;
      media.pkts = pkts;
      media.audioPkts = audioPkts;
      media.width = width;
      media.height = height;
      setMedias(medias.map((m) => (m.name === media.name ? { ...media } : m)));
    } catch (e) {
      console.error(e);
      media.isConverting = false;
      media.conversionError = `${e} | Conversion failed, try using another video or another browser`;
      media.conversionProgress = 0;
      setMedias(medias.map((m) => (m.name === media.name ? { ...media } : m)));
    }
  };

  const onUpload = async (
    evt: React.ChangeEvent<HTMLInputElement, HTMLInputElement>,
  ) => {
    const [file] = evt.target.files ?? [];
    if (!file) {
      console.warn("Should upload at least one file");
      return;
    }

    let name = file.name;
    let newNameSuffix = 1;
    while (medias.some((upload) => upload.name === name)) {
      name = `${file.name}_${newNameSuffix}`;
      newNameSuffix++;
    }

    const media: Media = {
      name,
      file,
      url: URL.createObjectURL(file),
      // 1x1 pink png
      poster:
        "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIW2P4z/D/PwAG/gL+kr3ExQAAABBkZUJHRDI1N0RGRDMwMTRDOTQyNjg5W1gAAAAASUVORK5CYII=",
      pkts: [],
      audioPkts: [],
      isConverting: true,
      conversionProgress: 0,
      conversionError: "",
      width,
      height,
    };
    medias.push(media);
    setMedias([...medias]);

    try {
      media.poster = await getPoster(file);
    } catch (e) {
      media.conversionError = `${e}`;
    }
    setMedias(medias.map((m) => ({ ...m })));
    await convert(media);

    evt.target.value = "";
  };

  const render = async () => {
    setIsRendering(true);
    setRenderProgress(0);
    setVideoSrc("");
    setRenderError("");

    try {
      if (!videoDecoderConfig) throw new Error("no video decoder config");
      if (!audioDecoderConfig) throw new Error("no audio decoder config");

      const pktsByName = {} as Record<string, EncodedPacket[]>;
      const audioPktsByName = {} as Record<string, EncodedPacket[]>;
      for (const media of medias) {
        pktsByName[media.name] = media.pkts;
        audioPktsByName[media.name] = media.audioPkts;
      }
      let nextTimestamp = 0;
      const repkts = timeline
        .flatMap((clip) =>
          Array(clip.repeat)
            .fill(null)
            .map(() => clip),
        )
        .map((clip, i) => {
          let indices = [] as number[];
          switch (clip.effect) {
            case "copy":
              indices = moshers.copy(clip.from, clip.to);
              break;
            case "glide":
              indices = moshers.glide(clip.from, clip.duration);
              break;
            case "stretch":
              indices = moshers.stretch(clip.from, clip.to, clip.rate);
              break;
          }

          // First clip should start on a keyframe. If not the case, add the closest one.
          if (i == 0) {
            const kfis = keyframesAt(pktsByName[clip.name]);
            if (!kfis.includes(indices[0])) {
              const kfi = kfis.filter((i) => i < indices[0]).slice(-1)[0] ?? 0;
              indices.unshift(kfi);
            }
          }
          return { clip, indices };
        })
        .flatMap(({ clip, indices }) =>
          indices.map((i) => ({ pkt: pktsByName[clip.name][i], clip })),
        )
        .filter(
          ({ pkt, clip }, i) => i == 0 || pkt.type == "delta" || clip.keepKeys,
        )
        .map(({ pkt, clip }) => {
          const rate = clip.effect === "stretch" ? clip.rate : 1;
          const duration = pkt.duration * rate;
          const timestamp = nextTimestamp;
          nextTimestamp += duration;
          return new EncodedPacket(pkt.data, pkt.type, timestamp, duration);
        });
      setNbSamples(repkts.length);

      const repeatedClips = timeline.flatMap((clip) =>
        Array(clip.repeat)
          .fill(null)
          .map(() => clip),
      );
      let ats = 0;
      const arepktsPre = [] as EncodedPacket[];
      for (const clip of repeatedClips) {
        const apkts = x(audioPktsByName[clip.name]);
        const vpkts = x(pktsByName[clip.name]);
        if (clip.effect === "glide") {
          const clipFrom = x(vpkts[clip.from]);
          const tsRenderTo = clipFrom.duration * clip.duration;
          let ai = apkts.findIndex((a) => a.timestamp >= clipFrom.timestamp);
          if (ai == -1) throw new Error("aaa");
          const a = apkts[ai];
          while (ats < tsRenderTo && ai < apkts.length) {
            arepktsPre.push(a);
            ats += a.duration;
          }
        } else {
          const clipFrom = vpkts[clip.from];
          const clipTo = vpkts[clip.to - 1];
          const tsRenderTo =
            ats + clipTo.timestamp + clipTo.duration - clipFrom.timestamp;
          let ai = apkts.findIndex((a) => a.timestamp >= clipFrom.timestamp);
          if (ai == -1) throw new Error("aaa");
          while (ats < tsRenderTo && ai < apkts.length) {
            const a = apkts[ai];
            arepktsPre.push(a);
            ats += a.duration;
            ai++;
          }
        }
      }
      ats = 0;
      const arepkts = arepktsPre
        .map((a, i) => {
          const apkt = new EncodedPacket(a.data, a.type, ats, a.duration, i);
          ats += a.duration;
          return apkt;
        })
        .filter((a) => a.type === "key");

      const videoSource = new EncodedVideoPacketSource("avc");
      const audioSource = new EncodedAudioPacketSource("aac");
      const output = new Output({
        target: new BufferTarget(),
        format: new Mp4OutputFormat(),
      });
      output.addVideoTrack(videoSource);
      output.addAudioTrack(audioSource);
      await output.start();
      for (let i = 0; i < repkts.length; i++) {
        const pkt = repkts[i];
        await videoSource.add(pkt, { decoderConfig: videoDecoderConfig });
        setRenderProgress((0.5 * i) / repkts.length);
        if (i % 100 == 0) await new Promise((r) => requestAnimationFrame(r));
      }
      for (let i = 0; i < arepkts.length; i++) {
        await audioSource.add(arepkts[i], {
          decoderConfig: audioDecoderConfig,
        });
        setRenderProgress(0.5 + (0.5 * i) / arepktsPre.length);
        if (i % 100 == 0) await new Promise((r) => requestAnimationFrame(r));
      }
      await output.finalize();

      setIsRendering(false);
      setVideoSrc(
        URL.createObjectURL(
          new Blob([output.target.buffer!], { type: "video/mp4" }),
        ),
      );
    } catch (e) {
      console.error(e);
      setRenderError(`${e}`);
      setIsRendering(false);
      setRenderProgress(0);
      setVideoSrc("");
    }
  };

  const resize = async () => {
    for (const media of medias) {
      if (media.width === width && media.height === height) continue;
      await convert(media);
    }
  };

  const updateTimeline = () => {
    // fuck it. update everythang in place, but rebuild timeline on change time. also check for bounds and stuff.
    timeline.forEach((clip, i) => {
      const media = x(medias.find((m) => m.name === clip.name));
      clip.from = Math.max(clip.from, 0);
      if (clip.effect === "copy" || clip.effect === "stretch") {
        clip.from = Math.min(clip.from, media.pkts.length - 1);
        clip.to = Math.min(clip.to, media.pkts.length);
        clip.to = Math.max(clip.to, clip.from + 1);
      }

      clip.warning = "";
      if (i == 0 && media.pkts[clip.from]?.type !== "key") {
        clip.warning =
          "Clip does not start on a keyframe. The closest one will be added for you.";
      }
    });
    setTimeline(timeline.map((clip) => ({ ...clip })));
  };

  const reEncode = async () => {
    setIsRendering(true);
    setRenderProgress(0);
    setVideoSrc("");
    setRenderError("");
    try {
      const canvas = new OffscreenCanvas(width, height);
      const ctx = x(canvas.getContext("2d"));
      const videoSource = new CanvasSource(canvas, {
        codec: reEncodeCodec,
        quality: new Quality("very-high"),
      });
      const input = new Input({
        formats: ALL_FORMATS,
        source: new UrlSource(videoSrc),
      });
      const sink = new VideoSampleSink(x(await input.getPrimaryVideoTrack()));
      const output = new Output({
        format: new Mp4OutputFormat(),
        target: new BufferTarget(),
      });
      output.addVideoTrack(videoSource);

      const audioSink = new EncodedPacketSink(
        x(await input.getPrimaryAudioTrack()),
      );
      const audioSource = new EncodedAudioPacketSource("aac");
      output.addAudioTrack(audioSource);

      await output.start();
      let i = 0;
      for await (const apkt of audioSink.packets())
        audioSource.add(apkt, { decoderConfig: x(audioDecoderConfig) });
      for await (const sample of sink.samples()) {
        sample.draw(ctx, 0, 0, width, height);
        await videoSource.add(sample.timestamp);
        sample.close();
        i++;
        setRenderProgress(i / nbSamples);
      }

      await output.finalize();
      setVideoSrc(URL.createObjectURL(new Blob([x(output.target.buffer)])));
    } catch (e) {
      console.error(e);
      setRenderError(`${e}`);
      setVideoSrc("");
    }
    setIsRendering(false);
    setRenderProgress(0);
  };

  const isMediaValid = (media: Media) =>
    !media.conversionError &&
    media.pkts.length &&
    media.width === width &&
    media.height === height;

  return (
    <div className="v3">
      <section>
        <h1 className="section-heading">Files</h1>
        <div className="section-body">
          <div className="inline-space">
            <span>Dimensions:</span>
            <NumberInput value={width} onChange={setWidth} min={1} />
            x
            <NumberInput value={height} onChange={setHeight} min={1} />
            <button
              disabled={width === 640 && height === 480}
              onClick={() => {
                setWidth(640);
                setHeight(480);
              }}
            >
              480p
            </button>
            <button
              disabled={width === 1920 && height === 1080}
              onClick={() => {
                setWidth(1920);
                setHeight(1080);
              }}
            >
              1080p
            </button>
            <button
              disabled={width === 3840 && height === 2160}
              onClick={() => {
                setWidth(3840);
                setHeight(2160);
              }}
            >
              4K
            </button>
            <button
              onClick={() => {
                setWidth(height);
                setHeight(width);
              }}
            >
              flip
            </button>
          </div>

          <div className="inline-space">
            <span>Re-process all videos to match resolution: </span>
            <button
              onClick={resize}
              disabled={
                !medias.some(
                  (media) => media.width !== width || media.height !== height,
                )
              }
            >
              Resize
            </button>
          </div>

          <div className="inline-space">
            <span>Add video:</span>
            <input
              ref={fileInputRef}
              type="file"
              accept="video/*"
              onChange={onUpload}
              disabled={medias.some((media) => media.isConverting)}
            />
          </div>

          {medias.length == 0 && (
            <div className="text-info">No videos added yet</div>
          )}
        </div>

        <div>
          {medias.map((media) => (
            <div
              key={media.name}
              className="card"
              style={{
                borderColor: media.isConverting
                  ? "var(--info)"
                  : media.conversionError
                    ? "var(--error)"
                    : media.width !== width ||
                        media.height !== height ||
                        media.pkts.length === 0
                      ? "var(--warning)"
                      : "white",
                margin: "8px",
              }}
            >
              <img
                src={media.poster}
                className="poster"
                style={{
                  aspectRatio: media.width / media.height,
                }}
              />
              <div>
                <div>{media.name}</div>
                {media.isConverting ? (
                  <>
                    <div style={{ display: "flex", gap: "8px" }}>
                      <progress value={media.conversionProgress} />
                      <span>
                        Extracting frames... (
                        {(media.conversionProgress * 100).toFixed(0)}%)
                      </span>
                    </div>
                    <div>
                      <button
                        onClick={() => {
                          pendingConversionCancels.current.add(media.name);
                        }}
                      >
                        Cancel extraction
                      </button>
                    </div>
                  </>
                ) : media.conversionError ? (
                  <div className="text-error">{media.conversionError}</div>
                ) : media.pkts.length === 0 ? (
                  <>
                    <div className="text-warning">
                      Packets not extracted yet
                    </div>
                    <div>
                      <button
                        onClick={async () => {
                          await convert(media);
                        }}
                      >
                        Extract packets
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <div>{`${media.pkts.length} frames (${(media.pkts.length * (media.pkts[0]?.duration ?? 0)).toFixed(2)}s)`}</div>
                    <div>{`Keyframes at ${keyframesAt(media.pkts).join(", ")}`}</div>
                    <div className="inline-space">
                      <span>{`Dimensions ${media.width}x${media.height}`}</span>
                      {media.width === width && media.height == height ? (
                        <span className="text-success">ok</span>
                      ) : (
                        <span className="text-warning">needs resize</span>
                      )}
                    </div>
                  </>
                )}
              </div>
              <div>
                <button
                  onClick={() => {
                    setTimeline(
                      timeline.filter((clip) => clip.name !== media.name),
                    );
                    setMedias(medias.filter((m) => m.name !== media.name));
                  }}
                  disabled={media.isConverting}
                >
                  Delete
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section>
        <h1 className="section-heading">Timeline</h1>
        <div className="section-body">
          {medias.length === 0 && (
            <div className="text-info">
              Please add videos to create a timeline
            </div>
          )}
          {timeline.length === 0 && (
            <div className="text-info">No clips added yet to the timeline</div>
          )}
          {timeline.length > 0 && (
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "8px",
              }}
            >
              {timeline.map((clip, clipIndex) => {
                const media = medias.find((media) => media.name === clip.name)!;

                return (
                  <div
                    key={clip.id}
                    className="card"
                    style={{
                      borderColor: clip.warning ? "var(--warning)" : "white",
                    }}
                  >
                    <div className="clip-video">
                      <TimedVideo
                        src={media.url}
                        time={clip.previewFrame * media.pkts[0].duration}
                        style={{
                          aspectRatio: width / height,
                          objectFit: "cover",
                        }}
                      />
                      <input
                        type="range"
                        value={clip.from}
                        onChange={(evt) => {
                          clip.from = evt.target.valueAsNumber;
                          clip.previewFrame = clip.from;
                          updateTimeline();
                        }}
                        min={0}
                        max={media.pkts.length - 1}
                      />
                      {(clip.effect === "copy" ||
                        clip.effect === "stretch") && (
                        <input
                          type="range"
                          value={clip.to}
                          onChange={(evt) => {
                            clip.to = evt.target.valueAsNumber;
                            clip.previewFrame = clip.to;
                            updateTimeline();
                          }}
                          min={0}
                          max={media.pkts.length - 1}
                        />
                      )}
                    </div>
                    <div>
                      <div className="inline-space">
                        <span>File:</span>
                        <select
                          value={clip.name}
                          onChange={(evt) => {
                            clip.name = evt.target.value;
                            updateTimeline();
                          }}
                        >
                          {medias.filter(isMediaValid).map((media) => (
                            <option key={media.name} value={media.name}>
                              {media.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="inline-space">
                        <span>Effect:</span>
                        <select
                          value={clip.effect}
                          onChange={(evt) => {
                            clip.effect = evt.target.value as Clip["effect"];
                            updateTimeline();
                          }}
                        >
                          <option value={"copy"}>copy</option>
                          <option value={"glide"}>glide</option>
                          <option value={"stretch"}>stretch</option>
                        </select>
                      </div>
                      <div className="inline-space">
                        {clip.effect === "copy" && (
                          <>
                            <span>From frame</span>
                            <NumberInput
                              value={clip.from}
                              onChange={(from) => {
                                clip.from = from;
                                clip.previewFrame = clip.from;
                                updateTimeline();
                              }}
                              max={media.pkts.length - 1}
                            />
                            <span>to frame</span>
                            <NumberInput
                              value={clip.to}
                              onChange={(to) => {
                                clip.to = to;
                                clip.previewFrame = clip.to;
                                updateTimeline();
                              }}
                              max={media.pkts.length - 1}
                            />
                          </>
                        )}
                        {clip.effect === "glide" && (
                          <>
                            <span>Frame</span>
                            <NumberInput
                              value={clip.from}
                              onChange={(from) => {
                                clip.from = from;
                                clip.previewFrame = clip.from;
                                updateTimeline();
                              }}
                              max={media.pkts.length - 1}
                            />
                            <span>repeats</span>
                            <NumberInput
                              value={clip.duration}
                              onChange={(duration) => {
                                clip.duration = duration;
                                updateTimeline();
                              }}
                            />
                            <span>times</span>
                          </>
                        )}
                        {clip.effect === "stretch" && (
                          <>
                            <span>From frame</span>
                            <NumberInput
                              value={clip.from}
                              onChange={(from) => {
                                clip.from = from;
                                clip.previewFrame = clip.from;
                                updateTimeline();
                              }}
                              max={media.pkts.length - 1}
                            />
                            <span>to frame</span>
                            <NumberInput
                              value={clip.to}
                              onChange={(to) => {
                                clip.to = to;
                                clip.previewFrame = clip.to;
                                updateTimeline();
                              }}
                              max={media.pkts.length - 1}
                            />
                            <span>sped up by</span>
                            <NumberInput
                              value={clip.rate}
                              onChange={(rate) => {
                                clip.rate = rate;
                                updateTimeline();
                              }}
                              step={0.01}
                              min={0.01}
                            />
                          </>
                        )}
                      </div>
                      <div className="inline-space">
                        <span>Repeat clip</span>
                        <NumberInput
                          value={clip.repeat}
                          onChange={(repeat) => {
                            clip.repeat = repeat;
                            updateTimeline();
                          }}
                          min={1}
                        />
                        <span>times</span>
                      </div>
                      <label className="inline-space">
                        <input
                          type="checkbox"
                          checked={clip.keepKeys}
                          onChange={(evt) => {
                            clip.keepKeys = evt.target.checked;
                            updateTimeline();
                          }}
                        />
                        <span>Keep key frames</span>
                      </label>
                      <div className="text-warning">{clip.warning}</div>
                    </div>
                    <div style={{ display: "flex", flexDirection: "column" }}>
                      <button
                        onClick={() => {
                          timeline.splice(
                            clipIndex - 1,
                            2,
                            timeline[clipIndex],
                            timeline[clipIndex - 1],
                          );
                          updateTimeline();
                        }}
                        disabled={clipIndex === 0}
                      >
                        Move up
                      </button>
                      <button
                        onClick={() => {
                          timeline.splice(clipIndex, 1);
                          updateTimeline();
                        }}
                      >
                        Delete
                      </button>
                      <button
                        onClick={() => {
                          timeline.splice(
                            clipIndex,
                            2,
                            timeline[clipIndex + 1],
                            timeline[clipIndex],
                          );
                          updateTimeline();
                        }}
                        disabled={clipIndex === timeline.length - 1}
                      >
                        Move down
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          <div>
            {medias.length > 0 && medias.every(isMediaValid) && (
              <button
                onClick={() => {
                  setTimeline([
                    ...timeline,
                    {
                      id: Math.random(),
                      name: medias[0].name,
                      effect: "copy",
                      from: 0,
                      to: medias[0].pkts.length,
                      rate: 0.5,
                      duration: 100,
                      warning: "",
                      previewFrame: 0,
                      repeat: 1,
                      keepKeys: false,
                    },
                  ]);
                }}
              >
                Add clip
              </button>
            )}
          </div>
        </div>
      </section>

      <section>
        <h1 className="section-heading">Render</h1>

        <div className="section-body">
          <div className="inline-space">
            <button
              title="Render the timeline into a single downloadable mp4 video"
              onClick={render}
              disabled={
                isRendering ||
                timeline.length === 0 ||
                medias.some((m) => m.width !== width || m.height !== height)
              }
            >
              Render
            </button>
            {videoSrc && (
              <>
                <button
                  title="Re-renders the video in order to avoid compatibility issues and rendering bugs"
                  onClick={reEncode}
                >
                  Re-encode
                </button>
                <select
                  title="Codec of the video to re-encode"
                  value={reEncodeCodec}
                  onChange={(evt) =>
                    setReEncodeCodec(evt.target.value as VideoCodec)
                  }
                >
                  {VIDEO_CODECS.map((codec) => (
                    <option key={codec} value={codec}>
                      {codec}
                    </option>
                  ))}
                </select>
              </>
            )}
            {timeline.length === 0 && (
              <span className="text-info">No clips in timeline</span>
            )}
            {medias.some((m) => m.width !== width || m.height !== height) && (
              <span className="text-warning">
                Not all media are of the desired render resolution
              </span>
            )}
            {isRendering && (
              <>
                <progress value={renderProgress} />
                <span>Rendering... ({(renderProgress * 100).toFixed(0)}%)</span>
              </>
            )}
          </div>

          {videoSrc && (
            <>
              <div className="inline-space">
                <a
                  href={videoSrc}
                  download={`Supermosh_${new Date().toLocaleDateString("sv")}_${new Date().toLocaleTimeString("sv").replaceAll(":", "-")}.mp4`}
                >
                  Download
                </a>
              </div>
              <video
                ref={(elt) => {
                  elt?.play();
                }}
                src={videoSrc}
                controls
                loop
                style={{ maxWidth: "100%", maxHeight: "80vh" }}
              />
            </>
          )}

          {renderError && <div className="text-error">{renderError}</div>}
        </div>
      </section>
      {isDragging && (
        <div className="v3-drop-overlay">Drop video to add it</div>
      )}
    </div>
  );
};
