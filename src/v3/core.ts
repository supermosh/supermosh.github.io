import {
  ALL_FORMATS,
  BlobSource,
  BufferSource,
  BufferTarget,
  CanvasSource,
  EncodedPacket,
  EncodedPacketSink,
  Input,
  Mp4OutputFormat,
  Output,
  Quality,
  VideoSampleSink,
} from "mediabunny";
import { x } from "../scratch/lib";
import { useRef, useState } from "react";

export type Media = {
  name: string;
  file: File;
  url: string;
  poster: string;
  pkts: EncodedPacket[];
  isConverting: boolean;
  conversionProgress: number;
  conversionError: string;
  width: number;
  height: number;
};

export type Clip = {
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

export const useMut = <T>(initialValue: T) => {
  const [value, setValue] = useState(initialValue);
  const ref = useRef(initialValue);
  const set = (newValue: T) => {
    ref.current = newValue;
    setValue(newValue);
  };
  return { value, ref, set };
};

export const useMutArr = <T>(key: keyof T) => {
  const [arr, setArr] = useState([] as T[]);
  const ref = useRef(arr);
  const add = (value: T) => {
    ref.current.push(value);
    setArr([...ref.current]);
  };
  const set = (value: T) => {
    ref.current = ref.current.map((v) =>
      v[key] === value[key] ? { ...value } : v,
    );
    setArr(ref.current);
  };
  const remove = (value: T) => {
    ref.current = ref.current.filter((v) => v[key] !== value[key]);
    setArr(ref.current);
  };
  return { arr, ref, add, set, remove };
};

export const moshers = {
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

export const getPoster = async (file: File) => {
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

export const convertImage = async ({
  media,
  width,
  height,
}: {
  media: Media;
  width: number;
  height: number;
}) => {
  const img = document.createElement("img");
  img.src = media.url;
  await img.decode();

  let sx = 0;
  let sy = 0;
  let sw = img.width;
  let sh = img.height;
  if (sw / sh > width / height) {
    sw = (sh * width) / height;
    sx = (img.width - sw) / 2;
  }
  if (sw / sh < width / height) {
    sh = (sw * height) / width;
    sy = (img.height - sh) / 2;
  }

  const canvas = new OffscreenCanvas(width, height);
  const ctx = x(canvas.getContext("2d"));
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, width, height);

  const source = new CanvasSource(canvas, {
    codec: "avc",
    fullCodecString: "avc1.42c02a",
    quality: new Quality("very-high"),
  });
  const output = new Output({
    format: new Mp4OutputFormat(),
    target: new BufferTarget(),
  });
  output.addVideoTrack(source);
  await output.start();
  source.add(0, 1 / 30);
  await output.finalize();

  const input = new Input({
    formats: ALL_FORMATS,
    source: new BufferSource(x(output.target.buffer)),
  });
  const track = x(await input.getPrimaryVideoTrack());
  const decoderConfig = x(await track.getDecoderConfig());
  const sink = new EncodedPacketSink(track);
  const pkts = [] as EncodedPacket[];
  for await (const pkt of sink.packets()) pkts.push(pkt);

  return { pkts, decoderConfig };
};
