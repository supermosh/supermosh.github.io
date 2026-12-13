import {
  ALL_FORMATS,
  BufferSource,
  BufferTarget,
  CanvasSource,
  EncodedPacket,
  EncodedPacketSink,
  Input,
  Mp4OutputFormat,
  Output,
  Quality,
} from "mediabunny";
import { x } from "../scratch/lib";

export const convertImage = async ({
  file,
  width,
  height,
  setDecoderConfig,
}: {
  file: File;
  width: number;
  height: number;
  setDecoderConfig: React.Dispatch<
    React.SetStateAction<VideoDecoderConfig | null>
  >;
}) => {
  const poster = URL.createObjectURL(file);
  const img = document.createElement("img");
  img.src = poster;
  await img.decode();
  const canvas = new OffscreenCanvas(width, height);
  const ctx = x(canvas.getContext("2d"));
  ctx.drawImage(img, 0, 0, img.width, img.height, 0, 0, width, height);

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
  setDecoderConfig(x(await track.getDecoderConfig()));
  const sink = new EncodedPacketSink(track);
  const pkts = [] as EncodedPacket[];
  for await (const pkt of sink.packets()) pkts.push(pkt);

  return { poster, pkts };
};
