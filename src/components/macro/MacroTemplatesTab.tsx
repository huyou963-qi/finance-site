"use client";

import type { ReactNode } from "react";
import { MacroSystemTemplateBrowser } from "@/components/macro/MacroSystemTemplateBrowser";
import type { MacroChartTemplate } from "@/lib/data/macroPresetTemplates";
import { useTr } from "@/i18n/TextProvider";

export type MacroHiddenBuiltinRestoreProps = {
  templates: MacroChartTemplate[];
  loading: boolean;
  onRestore: (templateId: string) => void;
};

/** 管理员：已隐藏的内置系统模板恢复入口。 */
export function MacroHiddenBuiltinRestore({
  templates,
  loading,
  onRestore,
}: MacroHiddenBuiltinRestoreProps) {
  const tx = useTr();
  if (templates.length === 0) return null;
  return (
    <div className="mt-3 rounded-lg border border-fs-border bg-fs-bg/40 px-2 py-2">
      <p className="text-[10px] font-medium text-fs-muted">{tx("已隐藏的内置系统模板")}</p>
      <ul className="mt-1.5 flex flex-wrap gap-1.5">
        {templates.map((tpl) => (
          <li key={tpl.id}>
            <button
              type="button"
              disabled={loading}
              onClick={() => onRestore(tpl.id)}
              className="rounded border border-fs-border px-2 py-0.5 text-[10px] text-fs-secondary hover:border-fs-accent/40 hover:text-fs-accent-text disabled:opacity-40"
              title={tx("恢复「{name}」到系统模板列表", { name: tpl.name })}
            >
              {tx("恢复「{name}」", { name: tpl.name })}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export type MacroTemplatesTabProps = {
  systemTemplates: MacroChartTemplate[];
  folderIdByTemplate: Record<string, string | null>;
  loading: boolean;
  onLoadSystem: (tpl: MacroChartTemplate) => void;
  /** 仅管理员 */
  onDeleteSystem?: (tpl: MacroChartTemplate) => void;
  isAdmin: boolean;
  hiddenBuiltinTemplates: MacroChartTemplate[];
  onRestoreHidden: (templateId: string) => void;
  userPanel: ReactNode;
};

/** 模板库主面板：系统浏览器 + 隐藏恢复 + 我的模板。 */
export function MacroTemplatesTab({
  systemTemplates,
  folderIdByTemplate,
  loading,
  onLoadSystem,
  onDeleteSystem,
  isAdmin,
  hiddenBuiltinTemplates,
  onRestoreHidden,
  userPanel,
}: MacroTemplatesTabProps) {
  const tx = useTr();
  return (
    <section className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto">
      <div className="rounded-xl border border-fs-border/80 bg-fs-elevated/40 p-4">
        <MacroSystemTemplateBrowser
          templates={systemTemplates}
          folderIdByTemplate={folderIdByTemplate}
          loading={loading}
          emptyText={tx("暂无系统模板。")}
          renderActions={(tpl) => (
            <div className="flex w-full flex-col gap-1">
              <button
                type="button"
                disabled={loading}
                onClick={() => onLoadSystem(tpl)}
                className="w-full rounded-md border border-fs-accent/30 bg-fs-accent-soft text-fs-accent-text hover:border-fs-accent disabled:cursor-not-allowed disabled:opacity-40"
              >
                {tx("加载")}
              </button>
              {isAdmin ? (
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => onDeleteSystem?.(tpl)}
                  className="w-full rounded-md border border-fs-negative/50 bg-fs-elevated px-1.5 py-0.5 text-[10px] font-medium text-fs-negative hover:border-fs-negative hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {tx("删除")}
                </button>
              ) : null}
            </div>
          )}
        />
        {isAdmin ? (
          <MacroHiddenBuiltinRestore
            templates={hiddenBuiltinTemplates}
            loading={loading}
            onRestore={onRestoreHidden}
          />
        ) : null}
      </div>

      {userPanel}
    </section>
  );
}
