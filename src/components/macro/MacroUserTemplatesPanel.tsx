"use client";

import { MacroTemplateFolderSection } from "@/components/MacroTemplateFolderSection";
import type {
  MacroChartTemplate,
  MacroTemplateFolder,
} from "@/lib/data/macroPresetTemplates";
import { useTr } from "@/i18n/TextProvider";

export type MacroUserTemplatesPanelProps = {
  newTemplateName: string;
  onNewTemplateNameChange: (name: string) => void;
  onSaveCurrent: () => void;
  templates: MacroChartTemplate[];
  folders: MacroTemplateFolder[];
  onAssignFolder: (templateId: string, folderId: string | null) => void;
  onCreateFolder: (name: string) => void;
  onRenameFolder: (folderId: string, name: string) => void;
  onDeleteFolder: (folderId: string) => void;
  loading: boolean;
  onLoad: (tpl: MacroChartTemplate) => void;
  onOverwrite: (tpl: MacroChartTemplate) => void;
  onDelete: (tpl: MacroChartTemplate) => void;
};

/** 「我的模板」：命名保存 + 用户模板文件夹列表。 */
export function MacroUserTemplatesPanel({
  newTemplateName,
  onNewTemplateNameChange,
  onSaveCurrent,
  templates,
  folders,
  onAssignFolder,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  loading,
  onLoad,
  onOverwrite,
  onDelete,
}: MacroUserTemplatesPanelProps) {
  const tx = useTr();
  return (
    <div className="rounded-lg border border-fs-border/90 bg-fs-bg/60 p-3">
      <h3 className="text-sm font-medium text-fs-text">{tx("我的模板")}</h3>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <input
          type="text"
          value={newTemplateName}
          onChange={(e) => onNewTemplateNameChange(e.target.value)}
          placeholder={tx("模板名称")}
          className="min-w-[10rem] flex-1 rounded border border-fs-border bg-fs-elevated px-2 py-0.5 text-[11px] text-fs-text placeholder:text-fs-secondary focus:border-fs-accent focus:outline-none"
        />
        <button
          type="button"
          onClick={onSaveCurrent}
          className="rounded border border-fs-accent/50 bg-fs-accent-soft px-2 py-0.5 text-[10px] font-medium text-fs-accent-text hover:border-fs-accent"
        >
          {tx("保存当前配置")}
        </button>
      </div>

      <MacroTemplateFolderSection
        templates={templates}
        folders={folders}
        getFolderId={(tpl) => tpl.folderId ?? null}
        onAssignFolder={onAssignFolder}
        onCreateFolder={onCreateFolder}
        onRenameFolder={onRenameFolder}
        onDeleteFolder={onDeleteFolder}
        emptyText={tx("还没有自定义模板。")}
        renderActions={(tpl) => (
          <>
            <button
              type="button"
              disabled={loading}
              onClick={() => onLoad(tpl)}
              className="rounded border border-fs-accent/30 bg-fs-accent-soft text-fs-accent-text hover:border-fs-accent disabled:cursor-not-allowed disabled:opacity-40"
            >
              {tx("加载")}
            </button>
            <div className="flex gap-0.5">
              <button
                type="button"
                onClick={() => onOverwrite(tpl)}
                className="flex-1 rounded border border-fs-border text-fs-secondary hover:border-fs-border"
              >
                {tx("覆盖")}
              </button>
              <button
                type="button"
                onClick={() => onDelete(tpl)}
                className="flex-1 rounded border border-fs-negative/50 bg-white font-medium text-fs-negative hover:border-fs-negative hover:bg-red-50"
              >
                {tx("删除")}
              </button>
            </div>
          </>
        )}
      />
    </div>
  );
}
