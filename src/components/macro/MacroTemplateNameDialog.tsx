"use client";

import type {
  MacroChartTemplate,
  MacroTemplateFolder,
} from "@/lib/data/macroPresetTemplates";
import { useTr } from "@/i18n/TextProvider";

export type MacroTemplateNameDialogProps = {
  open: boolean;
  isAdmin: boolean;
  saveMode: "user" | "builtin";
  onSaveModeChange: (mode: "user" | "builtin") => void;
  nameDraft: string;
  onNameDraftChange: (name: string) => void;
  folderId: string;
  onFolderIdChange: (folderId: string) => void;
  userFolders: MacroTemplateFolder[];
  builtinFolders: MacroTemplateFolder[];
  activeTemplate: MacroChartTemplate | null | undefined;
  builtinFolderIdByTemplate: Record<string, string | null>;
  onConfirm: () => void;
  onCancel: () => void;
};

/** 保存模板名称对话框（我的 / 系统）。 */
export function MacroTemplateNameDialog({
  open,
  isAdmin,
  saveMode,
  onSaveModeChange,
  nameDraft,
  onNameDraftChange,
  folderId,
  onFolderIdChange,
  userFolders,
  builtinFolders,
  activeTemplate,
  builtinFolderIdByTemplate,
  onConfirm,
  onCancel,
}: MacroTemplateNameDialogProps) {
  const tx = useTr();
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-fs-bg/75 px-4">
      <div className="w-full max-w-md rounded-lg border border-fs-border bg-fs-elevated p-4 shadow-2xl">
        <h3 className="text-sm font-medium text-fs-text">{tx("保存模板")}</h3>
        <p className="mt-1 text-xs text-fs-muted">
          {saveMode === "builtin" && isAdmin
            ? tx("保存为系统模板后，所有用户均可在「系统模板」中加载。")
            : tx("保存为我的模板，仅自己可见。")}
        </p>
        {isAdmin ? (
          <div className="mt-3 flex flex-wrap gap-3 text-xs text-fs-secondary">
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="radio"
                name="template-save-mode"
                checked={saveMode === "user"}
                onChange={() => {
                  onSaveModeChange("user");
                  if (activeTemplate && !activeTemplate.builtIn) {
                    onFolderIdChange(activeTemplate.folderId ?? "");
                  } else {
                    onFolderIdChange("");
                  }
                }}
                className="h-3 w-3 border-fs-border"
              />
              {tx("我的模板")}
            </label>
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="radio"
                name="template-save-mode"
                checked={saveMode === "builtin"}
                onChange={() => {
                  onSaveModeChange("builtin");
                  if (activeTemplate?.builtIn) {
                    onFolderIdChange(
                      builtinFolderIdByTemplate[activeTemplate.id] ?? "",
                    );
                  } else {
                    onFolderIdChange("");
                  }
                }}
                className="h-3 w-3 border-fs-border"
              />
              {tx("系统模板")}
            </label>
          </div>
        ) : null}
        <form
          className="mt-3 flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            onConfirm();
          }}
        >
          <input
            type="text"
            value={nameDraft}
            onChange={(e) => onNameDraftChange(e.target.value)}
            placeholder={tx("例如：美国总览-利率通胀版")}
            autoFocus
            className="rounded border border-fs-border bg-fs-bg px-2 py-1.5 text-sm text-fs-text placeholder:text-fs-muted focus:border-fs-accent focus:outline-none"
          />
          <label className="flex items-center gap-2 text-xs text-fs-muted">
            <span className="shrink-0">{tx("保存到文件夹")}</span>
            <select
              value={folderId}
              onChange={(e) => onFolderIdChange(e.target.value)}
              className="min-w-0 flex-1 rounded border border-fs-border bg-fs-bg px-2 py-1.5 text-xs text-fs-text"
            >
              <option value="">{tx("未分类")}</option>
              {(saveMode === "builtin" ? builtinFolders : userFolders).map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </label>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onCancel}
              className="rounded border border-fs-border px-3 py-1.5 text-xs text-fs-secondary hover:border-fs-border"
            >
              {tx("取消")}
            </button>
            <button
              type="submit"
              disabled={!nameDraft.trim()}
              className="rounded border border-fs-accent/50 bg-fs-accent-soft px-3 py-1.5 text-xs font-medium text-fs-accent-text hover:border-fs-accent disabled:cursor-not-allowed disabled:opacity-40"
            >
              {saveMode === "builtin" && isAdmin
                ? tx("保存为系统模板")
                : tx("保存为我的模板")}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
