import { useEffect, useState } from "react";

export const NumberInput = ({
  value,
  onChange,
  min = 0,
  max = Infinity,
  step = 1,
}: {
  value: number;
  onChange: (newValue: number) => unknown;
  min?: number;
  max?: number;
  step?: number;
}) => {
  const [draft, setDraft] = useState(`${value}`);
  const synced = +draft === value && draft === `${value}`;
  useEffect(() => {
    if (synced) return;
    setDraft(`${value}`);
  }, [value]);
  return (
    <input
      type="number"
      value={draft}
      min={min}
      max={max}
      step={step}
      onChange={(evt) => {
        setDraft(evt.target.value);
        const nb = evt.target.valueAsNumber;
        if (!isNaN(nb) && nb >= min && nb <= max) {
          onChange(nb);
        }
      }}
      onBlur={() => {
        setDraft(`${value}`);
      }}
      style={{
        fieldSizing: "content",
        minWidth: "5ch",
        width: "auto",
        opacity: synced ? 1 : 0.5,
      }}
    />
  );
};
