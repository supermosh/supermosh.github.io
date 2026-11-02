// simply convert a video from one codec to another using mediabunny

import {
  ALL_FORMATS,
  BlobSource,
  BufferTarget,
  Conversion,
  Input,
  Mp4OutputFormat,
  Output,
} from "mediabunny";

const inputElt = document.createElement("input");
inputElt.type = "file";
document.body.append(inputElt);
inputElt.accept = "video/*";
inputElt.addEventListener("change", async () => {
  const file = inputElt.files?.[0];
  if (!file) return;

  const input = new Input({
    formats: ALL_FORMATS,
    source: new BlobSource(file),
  });
  const output = new Output({
    format: new Mp4OutputFormat(),
    target: new BufferTarget(),
  });
  const conversion = await Conversion.init({
    input,
    output,
    video: { width: 1920, height: 1080, fit: "fill" },
  });
  if (!conversion.isValid) throw new Error("not valid");

  await conversion.execute();

  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([output.target.buffer!]));
  a.download = `conv ${new Date()}.mp4`.replaceAll(" ", "_");
  a.click();
});
