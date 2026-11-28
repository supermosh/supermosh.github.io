// bulletproof conversion by painting over a canvas

import {
  ALL_FORMATS,
  BlobSource,
  BufferTarget,
  CanvasSource,
  Input,
  Mp4OutputFormat,
  Output,
  QUALITY_VERY_HIGH,
  VideoSampleSink,
} from "mediabunny";

const width = 1920;
const height = 1080;
const frameRate = 59.94;
// const canvas = new OffscreenCanvas(1920, 1080);
const canvas = document.createElement("canvas");
canvas.width = width;
canvas.height = height;
const ctx = canvas.getContext("2d")!;
document.body.append(canvas);

const inputElt = document.createElement("input");
inputElt.type = "file";
inputElt.multiple = true;
document.body.append(inputElt);
inputElt.accept = "video/*";
inputElt.addEventListener("change", async () => {
  for (const file of inputElt.files!) {
    const source = new CanvasSource(canvas, {
      codec: "av1",
      bitrate: QUALITY_VERY_HIGH,
    });

    const input = new Input({
      formats: ALL_FORMATS,
      source: new BlobSource(file),
    });
    const sink = new VideoSampleSink((await input.getPrimaryVideoTrack())!);
    const output = new Output({
      format: new Mp4OutputFormat(),
      target: new BufferTarget(),
    });
    output.addVideoTrack(source, { frameRate });

    await output.start();
    for await (const sample of sink.samples()) {
      sample.draw(ctx, 0, 0, width, height);
      await source.add(sample.timestamp);
      sample.close();
    }
    await output.finalize();

    const a = document.createElement("a");
    document.body.append(a);
    const url = URL.createObjectURL(new Blob([output.target.buffer!]));
    a.href = url;
    a.innerHTML = url;
    a.download = file.name;
    a.click();
  }
});
