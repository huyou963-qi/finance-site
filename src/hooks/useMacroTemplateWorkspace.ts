"use client";

import { useCallback, type Dispatch, type SetStateAction } from "react";
import type { BuiltinTemplateOverride } from "@/lib/data/macroChartPrefs";
import {
  HARDCODED_BUILTIN_TEMPLATE_IDS,
  type MacroChartTemplate,
} from "@/lib/data/macroPresetTemplates";
import type { Tr } from "@/i18n/text";

/**
 * System-template admin persist (PUT) + delete/restore.
 *
 * Left in MacroSection on purpose:
 * - applyTemplate / applyTemplateAndExtract — many chart + extract setters
 * - saveCurrentAsSystemTemplate / user save + name dialog — intro draft timers/refs
 * - user folder CRUD — tiny and already local to folder state setters
 * Pulling those in would force an unreadable mega-options bag with little gain.
 */
export type UseMacroTemplateWorkspaceArgs = {
  isAdmin: boolean;
  tx: Tr;
  activeTemplateId: string | null;
  setActiveTemplateId: Dispatch<SetStateAction<string | null>>;
  builtinTemplateOverrides: Record<string, BuiltinTemplateOverride>;
  setBuiltinTemplateOverrides: Dispatch<
    SetStateAction<Record<string, BuiltinTemplateOverride>>
  >;
  customBuiltinTemplates: MacroChartTemplate[];
  setCustomBuiltinTemplates: Dispatch<SetStateAction<MacroChartTemplate[]>>;
  hiddenBuiltinTemplateIds: string[];
  setHiddenBuiltinTemplateIds: Dispatch<SetStateAction<string[]>>;
  builtinTemplateFolderIds: Record<string, string | null>;
  setBuiltinTemplateFolderIds: Dispatch<
    SetStateAction<Record<string, string | null>>
  >;
};

export type SystemTemplatePersistPatch = {
  builtinTemplateOverrides?: Record<string, BuiltinTemplateOverride>;
  customBuiltinTemplates?: MacroChartTemplate[];
  hiddenBuiltinTemplateIds?: string[];
  builtinTemplateFolderIds?: Record<string, string | null>;
};

export function useMacroTemplateWorkspace({
  isAdmin,
  tx,
  activeTemplateId,
  setActiveTemplateId,
  builtinTemplateOverrides,
  setBuiltinTemplateOverrides,
  customBuiltinTemplates,
  setCustomBuiltinTemplates,
  hiddenBuiltinTemplateIds,
  setHiddenBuiltinTemplateIds,
  builtinTemplateFolderIds,
  setBuiltinTemplateFolderIds,
}: UseMacroTemplateWorkspaceArgs) {
  const persistBuiltinTemplateOverrides = useCallback(
    async (next: Record<string, BuiltinTemplateOverride>) => {
      const res = await fetch("/api/tools/macro-chart-prefs", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ builtinTemplateOverrides: next }),
      });
      if (!res.ok) {
        const j = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(j.error ?? tx("保存失败 ({status})", { status: res.status }));
      }
      const j = (await res.json()) as {
        builtinTemplateOverrides?: Record<string, BuiltinTemplateOverride>;
      };
      if (j.builtinTemplateOverrides) {
        setBuiltinTemplateOverrides(j.builtinTemplateOverrides);
      } else {
        setBuiltinTemplateOverrides(next);
      }
    },
    [setBuiltinTemplateOverrides, tx],
  );

  const persistSystemTemplateData = useCallback(
    async (patch: SystemTemplatePersistPatch) => {
      if (!isAdmin) {
        throw new Error(tx("仅管理员可修改系统模板"));
      }
      const res = await fetch("/api/tools/macro-chart-prefs", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemMacroChartPrefs: {
            version: 1,
            ...patch,
          },
        }),
      });
      if (!res.ok) {
        const j = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(j.error ?? tx("保存系统模板失败 ({status})", { status: res.status }));
      }
      const j = (await res.json()) as {
        builtinTemplateOverrides?: Record<string, BuiltinTemplateOverride>;
        customBuiltinTemplates?: MacroChartTemplate[];
        hiddenBuiltinTemplateIds?: string[];
        builtinTemplateFolderIds?: Record<string, string | null>;
      };
      if (j.builtinTemplateOverrides !== undefined) {
        setBuiltinTemplateOverrides(j.builtinTemplateOverrides);
      }
      if (j.customBuiltinTemplates !== undefined) {
        setCustomBuiltinTemplates(j.customBuiltinTemplates);
      }
      if (j.hiddenBuiltinTemplateIds !== undefined) {
        setHiddenBuiltinTemplateIds(j.hiddenBuiltinTemplateIds);
      }
      if (j.builtinTemplateFolderIds !== undefined) {
        setBuiltinTemplateFolderIds(j.builtinTemplateFolderIds);
      }
    },
    [
      isAdmin,
      setBuiltinTemplateFolderIds,
      setBuiltinTemplateOverrides,
      setCustomBuiltinTemplates,
      setHiddenBuiltinTemplateIds,
      tx,
    ],
  );

  const deleteSystemTemplate = useCallback(
    async (tpl: MacroChartTemplate) => {
      if (!tpl.builtIn) return;
      if (!isAdmin) {
        window.alert(tx("仅管理员可删除系统模板"));
        return;
      }
      const isHardcoded = HARDCODED_BUILTIN_TEMPLATE_IDS.has(tpl.id);
      const msg = isHardcoded
        ? tx("从系统模板列表中移除「{name}」？（内置模板将从全员列表隐藏，管理员覆盖配置一并清除）", { name: tpl.name })
        : tx("删除系统模板「{name}」？删除后所有用户将无法再加载。", { name: tpl.name });
      if (!window.confirm(msg)) return;

      const nextFolderIds = { ...builtinTemplateFolderIds };
      delete nextFolderIds[tpl.id];

      try {
        if (tpl.id.startsWith("builtin-custom-")) {
          const nextCustom = customBuiltinTemplates.filter((t) => t.id !== tpl.id);
          setCustomBuiltinTemplates(nextCustom);
          setBuiltinTemplateFolderIds(nextFolderIds);
          await persistSystemTemplateData({
            customBuiltinTemplates: nextCustom,
            builtinTemplateFolderIds: nextFolderIds,
          });
        } else {
          const nextOverrides = { ...builtinTemplateOverrides };
          delete nextOverrides[tpl.id];
          const nextHidden = [...new Set([...hiddenBuiltinTemplateIds, tpl.id])];
          setBuiltinTemplateOverrides(nextOverrides);
          setHiddenBuiltinTemplateIds(nextHidden);
          setBuiltinTemplateFolderIds(nextFolderIds);
          await persistSystemTemplateData({
            builtinTemplateOverrides: nextOverrides,
            hiddenBuiltinTemplateIds: nextHidden,
            builtinTemplateFolderIds: nextFolderIds,
          });
        }
        if (activeTemplateId === tpl.id) setActiveTemplateId(null);
      } catch (e) {
        window.alert(e instanceof Error ? e.message : tx("删除系统模板失败"));
      }
    },
    [
      activeTemplateId,
      builtinTemplateFolderIds,
      builtinTemplateOverrides,
      customBuiltinTemplates,
      hiddenBuiltinTemplateIds,
      isAdmin,
      persistSystemTemplateData,
      setActiveTemplateId,
      setBuiltinTemplateFolderIds,
      setBuiltinTemplateOverrides,
      setCustomBuiltinTemplates,
      setHiddenBuiltinTemplateIds,
      tx,
    ],
  );

  const restoreSystemTemplate = useCallback(
    async (templateId: string) => {
      if (!isAdmin) {
        window.alert(tx("仅管理员可恢复系统模板"));
        return;
      }
      const nextHidden = hiddenBuiltinTemplateIds.filter((id) => id !== templateId);
      setHiddenBuiltinTemplateIds(nextHidden);
      try {
        await persistSystemTemplateData({ hiddenBuiltinTemplateIds: nextHidden });
      } catch (e) {
        setHiddenBuiltinTemplateIds(hiddenBuiltinTemplateIds);
        window.alert(e instanceof Error ? e.message : tx("恢复系统模板失败"));
      }
    },
    [
      hiddenBuiltinTemplateIds,
      isAdmin,
      persistSystemTemplateData,
      setHiddenBuiltinTemplateIds,
      tx,
    ],
  );

  return {
    persistBuiltinTemplateOverrides,
    persistSystemTemplateData,
    deleteSystemTemplate,
    restoreSystemTemplate,
  };
}
