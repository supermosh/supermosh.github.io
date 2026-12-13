import { useState, VideoHTMLAttributes } from "react";

export const TimedVideo = ({
  time,
  ...props
}: VideoHTMLAttributes<HTMLVideoElement> & { time: number }) => {
  const [elt, setElt] = useState(null as HTMLVideoElement | null);
  if (elt && !isNaN(time)) elt.currentTime = time;
  return <video {...props} ref={setElt} />;
};
