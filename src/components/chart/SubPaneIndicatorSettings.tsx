"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useTr } from "@/i18n/TextProvider";
import type { IndicatorParameter } from "@/lib/chart/formulaIndicators";

type ParameterValue = IndicatorParameter & { value: number };

export function SubPaneIndicatorSettings({
  name, parameters, onSave, onClose,
}: {
  name: string;
  parameters: ParameterValue[];
  onSave: (values: Record<string, number>) => boolean;
  onClose: () => void;
}) {
  const tr = useTr();
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [values, setValues] = useState(() => Object.fromEntries(parameters.map(p => [p.key, p.value])));
  const [error, setError] = useState(false);

  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);

  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      className="m-auto max-h-[88dvh] w-[calc(100%-1.5rem)] max-w-sm overflow-y-auto rounded-xl border border-fs-border bg-white p-4 text-fs-text shadow-xl backdrop:bg-slate-950/40"
      onCancel={event => { event.preventDefault(); onClose(); }}
      onKeyDown={event => event.stopPropagation()}
    >
      <h2 id={titleId} className="mb-3 font-semibold">{tr("{name} 参数", { name })}</h2>
      <form className="space-y-3" onSubmit={event => {
        event.preventDefault();
        if (onSave(values)) onClose();
        else setError(true);
      }}>
        {parameters.map(p => (
          <label key={p.key} className="flex items-center justify-between gap-4 text-sm">
            {tr(p.label)}
            <input
              type="number"
              inputMode="numeric"
              required
              min={p.min}
              max={p.max}
              step={1}
              value={Number.isFinite(values[p.key]) ? values[p.key] : ""}
              onChange={event => {
                setValues(prev => ({ ...prev, [p.key]: event.target.valueAsNumber }));
                setError(false);
              }}
              className="min-h-11 w-24 rounded border border-fs-border bg-fs-elevated px-3"
            />
          </label>
        ))}
        {error ? <p role="alert" className="text-sm text-rose-700">{tr("MACD 快周期必须小于慢周期")}</p> : null}
        <div className="flex flex-wrap justify-end gap-2 border-t border-fs-border pt-3">
          <button className="mr-auto min-h-11 rounded px-2 text-sm text-fs-secondary hover:bg-fs-elevated" type="button" onClick={() => {
            setValues(Object.fromEntries(parameters.map(p => [p.key, p.initial])));
            setError(false);
          }}>{tr("恢复默认")}</button>
          <button className="min-h-11 rounded border border-fs-border px-3 text-sm" type="button" onClick={onClose}>{tr("取消")}</button>
          <button className="min-h-11 rounded bg-indigo-900 px-3 text-sm text-white" type="submit">{tr("应用")}</button>
        </div>
      </form>
    </dialog>
  );
}
