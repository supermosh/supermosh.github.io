import "./V3.css";

import {
  ALL_FORMATS,
  BlobSource,
  BufferSource,
  BufferTarget,
  CanvasSource,
  Conversion,
  ConversionCanceledError,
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
import { useEffect, useRef, useState } from "react";

import { x } from "../scratch/lib";
import { NumberInput } from "./NumberInput";
import {
  convertImage,
  Media,
  getPoster,
  Clip,
  moshers,
  useMutArr,
} from "./core";
import { TimedVideo } from "./TimedVideo";

export const V3 = () => {
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [width, setWidth] = useState(1920);
  const [height, setHeight] = useState(1080);
  const medias = useMutArr<Media>("name");
  const [decoderConfig, setDecoderConfig] = useState<VideoDecoderConfig | null>(
    null,
  );
  const pendingConversionCancels = useRef<Set<string>>(new Set());
  const [timeline, setTimeline] = useState<Clip[]>([]);
  const [isRendering, setIsRendering] = useState(false);
  const [renderProgress, setRenderProgress] = useState(0);
  const [renderError, setRenderError] = useState("");
  const [nbSamples, setNbSamples] = useState(0);
  const [videoSrc, setVideoSrc] = useState("");
  const [reEncodeCodec, setReEncodeCodec] = useState<VideoCodec>("avc");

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
      const files = evt.dataTransfer?.files ?? [];
      if (!input || !files.length) return;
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

  const keyframesAt = (pkts: EncodedPacket[]) =>
    pkts
      .map((pkt, i) => ({ pkt, i }))
      .filter(({ pkt }) => pkt.type === "key")
      .map(({ i }) => i);

  const convertVideo = async (media: Media) => {
    media.isConverting = true;
    media.conversionProgress = 0;
    media.conversionError = "";
    medias.set(media);

    const cancel = () => {
      media.isConverting = false;
      media.conversionProgress = 0;
      media.conversionError = "";
      medias.set(media);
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

      let abort: (e: Error) => void;
      const canceled = new Promise((_, reject) => {
        abort = reject;
      });

      conversion.onProgress = async (progress: number) => {
        media.conversionProgress = progress;
        medias.set(media);

        if (pendingConversionCancels.current.has(media.name)) {
          cancel();
          await conversion.cancel();
          abort(new ConversionCanceledError());
        }
      };

      // mediabunny has a bug where conversion.execute never settles when canceled
      await Promise.race([conversion.execute(), canceled]);

      const moshInput = new Input({
        formats: ALL_FORMATS,
        source: new BufferSource(x(convOutput.target.buffer)),
      });
      const track = x(await moshInput.getPrimaryVideoTrack());
      setDecoderConfig(x(await track.getDecoderConfig()));
      const sink = new EncodedPacketSink(track);
      const pkts: EncodedPacket[] = [];
      for await (const pkt of sink.packets()) {
        pkts.push(pkt);
        if (pendingConversionCancels.current.has(media.name)) {
          cancel();
          return;
        }
      }

      media.conversionProgress = 1;
      media.isConverting = false;
      media.pkts = pkts;
      media.width = width;
      media.height = height;
      medias.set(media);
    } catch (e) {
      if (e instanceof ConversionCanceledError) return;
      console.error(e);
      media.isConverting = false;
      media.conversionError = `${e} | Conversion failed, try using another video or another browser`;
      media.conversionProgress = 0;
      medias.set(media);
    }
  };

  const onUpload = async (
    evt: React.ChangeEvent<HTMLInputElement, HTMLInputElement>,
  ) => {
    const files = evt.target.files ?? [];

    const map = new Map<File, Media>();

    for (const file of files) {
      let name = file.name;
      let newNameSuffix = 1;
      while (medias.ref.current.some((upload) => upload.name === name)) {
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
        isConverting: true,
        conversionProgress: 0,
        conversionError: "",
        width,
        height,
      };
      medias.add(media);
      map.set(file, media);
    }
    for (const file of files) {
      await uploadFile(file, x(map.get(file)));
    }

    evt.target.value = "";
  };

  const uploadFile = async (file: File, media: Media) => {
    try {
      if (file.type.startsWith("video/")) {
        media.poster = await getPoster(file);
        medias.set(media);
        await convertVideo(media);
      } else if (file.type.startsWith("image/")) {
        const { pkts, decoderConfig } = await convertImage({
          media,
          width,
          height,
        });
        media.poster = media.url;
        media.pkts = pkts;
        media.isConverting = false;
        medias.set(media);
        setDecoderConfig(decoderConfig);
      } else {
        throw new Error(`Unsupported file type ${file.type}`);
      }
    } catch (e) {
      console.error(e);
      media.conversionError = `${e}`;
      media.isConverting = false;
      media.conversionProgress = 0;
      medias.set(media);
    }
  };

  const resize = async () => {
    for (const media of medias.ref.current) {
      if (media.width === width && media.height === height) continue;
      if (media.pkts.length === 1) {
        const { pkts } = await convertImage({ media, width, height });
        medias.set({ ...media, pkts, width, height });
      } else {
        await convertVideo(media);
      }
    }
  };

  const render = async () => {
    if (!decoderConfig) return;
    setIsRendering(true);
    setRenderProgress(0);
    setVideoSrc("");
    setRenderError("");

    try {
      const pktsByName = {} as Record<string, EncodedPacket[]>;
      for (const media of medias.ref.current) {
        pktsByName[media.name] = media.pkts;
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

      const source = new EncodedVideoPacketSource("avc");
      const output = new Output({
        target: new BufferTarget(),
        format: new Mp4OutputFormat(),
      });
      output.addVideoTrack(source);
      output.start();
      let i = 0;
      while (i < repkts.length) {
        const pkt = repkts[i];
        await source.add(pkt, { decoderConfig });
        setRenderProgress(i / repkts.length);
        if (i % 100 == 0) {
          await new Promise((r) => requestAnimationFrame(r));
        }
        i++;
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

  const updateTimeline = () => {
    // fuck it. update everythang in place, but rebuild timeline on change time. also check for bounds and stuff.
    timeline.forEach((clip, i) => {
      const media = x(medias.ref.current.find((m) => m.name === clip.name));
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
      const source = new CanvasSource(canvas, {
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
      output.addVideoTrack(source);
      await output.start();
      let i = 0;
      for await (const sample of sink.samples()) {
        sample.draw(ctx, 0, 0, width, height);
        await source.add(sample.timestamp);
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

  const validMedias = medias.arr.filter(isMediaValid);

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
                !medias.arr.some(
                  (media) => media.width !== width || media.height !== height,
                )
              }
            >
              Resize
            </button>
          </div>

          <div className="inline-space">
            <span>Add video/photo:</span>
            <input
              ref={fileInputRef}
              type="file"
              accept="video/*,image/*"
              onChange={onUpload}
              multiple
            />
          </div>

          {medias.arr.length == 0 && (
            <div className="text-info">No videos added yet</div>
          )}
        </div>

        <div>
          {medias.arr.map((media) => (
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
                  aspectRatio: width / height,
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
                    {media.conversionProgress > 0 && (
                      <div>
                        <button
                          onClick={() => {
                            pendingConversionCancels.current.add(media.name);
                          }}
                        >
                          Cancel extraction
                        </button>
                      </div>
                    )}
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
                          await convertVideo(media);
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
                    medias.remove(media);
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
          {medias.arr.length === 0 && (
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
                const media = medias.arr.find(
                  (media) => media.name === clip.name,
                )!;
                const isImage = media.pkts.length === 1;

                return (
                  <div
                    key={clip.id}
                    className="card"
                    style={{
                      borderColor: clip.warning ? "var(--warning)" : "white",
                    }}
                  >
                    <div className="clip-video">
                      {isImage ? (
                        <img
                          src={media.poster}
                          style={{
                            aspectRatio: width / height,
                            objectFit: "cover",
                          }}
                        />
                      ) : (
                        <TimedVideo
                          src={media.url}
                          time={clip.previewFrame * media.pkts[0].duration}
                          style={{
                            aspectRatio: width / height,
                            objectFit: "cover",
                          }}
                        />
                      )}
                      {!isImage && (
                        <>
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
                        </>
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
                          {validMedias.map((media) => (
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
            {!!validMedias.length && (
              <button
                onClick={() => {
                  setTimeline([
                    ...timeline,
                    {
                      id: Math.random(),
                      name: validMedias[0].name,
                      effect: "copy",
                      from: 0,
                      to: validMedias[0].pkts.length,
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
                medias.arr.some((m) => m.width !== width || m.height !== height)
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
            {medias.arr.some(
              (m) => m.width !== width || m.height !== height,
            ) && (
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
                src={videoSrc}
                controls
                autoPlay
                muted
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
