"use client";

import { Suspense, useState, useEffect } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Brain,
  Trash,
  SpinnerGap,
  CaretLeft,
  CaretRight,
  CaretUp,
  Calendar,
  Tag,
  FolderOpen,
  PencilSimple,
  X,
  MagnifyingGlass,
  CaretDown,
  Check,
  Clock,
  FileText,
  Globe,
  ArrowsClockwise,
  ChatsCircle,
} from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  memoriesQueryOptions,
  memoryHierarchyQueryOptions,
  memoryHistoryQueryOptions,
  useDeleteMemory,
  useDeleteMemories,
  useUpdateMemory,
  useSubmitFeedback,
  type MemoryHierarchyProject,
} from "@/lib/queries/memories";
import {
  contextVaultHierarchyQueryOptions,
  contextVaultMemoriesQueryOptions,
  type ContextVaultMemory,
} from "@/lib/queries/context-vault";
import { formatDateTime, cn } from "@/lib/utils";
import { useToast } from "@/providers/toast-provider";
import { ScopePicker } from "@/components/scope-picker";
import {
  MemorySourceSwitcher,
  type MemorySource as MemoryViewSource,
} from "@/components/memory-source-switcher";
import { VaultMemoryDetailPanel } from "@/components/vault-memory-detail-panel";
import { ThemedSelect } from "@/components/ui/themed-select";
import { Tooltip } from "@/components/ui/tooltip";
import { useWorkspace } from "@/providers/workspace-provider";
import {
  LearnedFromChip,
  ViaClientLabel,
} from "@/components/sessions/learned-from-chip";
import { shortSessionKey } from "@/lib/session-clients";

interface Memory {
  id: string;
  content: string;
  category: string | null;
  project: string | null;
  source: string;
  client?: string | null;
  ingestSessionId?: string | null;
  validFrom?: string | null;
  validUntil?: string | null;
  version?: number;
  createdAt: string;
}

function MemoryOrigin({
  memory,
  scope,
}: {
  memory: Memory;
  scope?: string | null;
}) {
  if (memory.ingestSessionId) {
    return (
      <LearnedFromChip
        sessionId={memory.ingestSessionId}
        client={memory.client ?? null}
        scope={scope}
      />
    );
  }
  if (memory.client) return <ViaClientLabel client={memory.client} />;
  return null;
}

function getTemporalStatus(memory: Memory): {
  label: string;
  color: string;
} | null {
  if (!memory.validUntil) return null;
  const until = new Date(memory.validUntil);
  const now = new Date();
  if (until.getTime() <= now.getTime()) {
    return { label: "Expired", color: "text-error bg-error/10" };
  }
  const daysLeft = Math.ceil(
    (until.getTime() - now.getTime()) / (1000 * 60 * 60 * 24),
  );
  if (daysLeft <= 3)
    return {
      label: `Expires in ${daysLeft}d`,
      color: "text-warning bg-warning/10",
    };
  if (daysLeft <= 7)
    return {
      label: `Expires in ${daysLeft}d`,
      color: "text-amber-400 bg-amber-400/10",
    };
  return {
    label: `Valid ${daysLeft}d`,
    color: "text-emerald-400 bg-emerald-400/10",
  };
}

const editCategories = [
  { value: "preference", label: "Preference" },
  { value: "fact", label: "Fact" },
  { value: "decision", label: "Decision" },
  { value: "context", label: "Context" },
];

const CATEGORY_VALUES = ["preference", "fact", "decision", "context"] as const;

const categoryConfig: Record<
  string,
  {
    bg: string;
    text: string;
    border: string;
    lightBg: string;
    lightText: string;
    dot: string;
  }
> = {
  preference: {
    bg: "bg-accent/10",
    text: "text-accent",
    border: "border-accent/20",
    lightBg: "bg-accent/5 dark:bg-accent/10",
    lightText: "text-accent dark:text-accent",
    dot: "bg-accent",
  },
  fact: {
    bg: "bg-emerald-500/10",
    text: "text-emerald-400",
    border: "border-emerald-500/20",
    lightBg: "bg-emerald-50 dark:bg-emerald-500/10",
    lightText: "text-emerald-600 dark:text-emerald-400",
    dot: "bg-emerald-500",
  },
  decision: {
    bg: "bg-violet-500/10",
    text: "text-violet-400",
    border: "border-violet-500/20",
    lightBg: "bg-violet-50 dark:bg-violet-500/10",
    lightText: "text-violet-600 dark:text-violet-400",
    dot: "bg-violet-500",
  },
  context: {
    bg: "bg-amber-500/10",
    text: "text-amber-400",
    border: "border-amber-500/20",
    lightBg: "bg-amber-50 dark:bg-amber-500/10",
    lightText: "text-amber-600 dark:text-amber-400",
    dot: "bg-amber-500",
  },
};

const DEFAULT_PAGE_SIZE = 25;
const PAGE_SIZE_OPTIONS = [10, 25, 50, 100] as const;

function SelectionCheckbox({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
}) {
  return (
    <label
      className="inline-flex h-5 w-5 cursor-pointer items-center justify-center"
      onClick={(event) => event.stopPropagation()}
    >
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        onClick={(event) => event.stopPropagation()}
        aria-label={label}
        className="peer sr-only"
      />
      <span className="flex h-4 w-4 items-center justify-center rounded-[4px] border border-foreground-subtle/50 transition-colors peer-checked:border-accent peer-checked:bg-accent">
        {checked && <Check className="h-3 w-3 text-white" weight="bold" />}
      </span>
    </label>
  );
}

function TableSkeleton({
  rowCount = DEFAULT_PAGE_SIZE,
  isWorkspace = false,
}: {
  rowCount?: number;
  isWorkspace?: boolean;
}) {
  return (
    <div className="flex flex-col flex-1 min-h-0 gap-4">
      <Card className="overflow-hidden flex-1 min-h-0 flex flex-col">
        <div className="overflow-auto flex-1 scrollbar-hide flex flex-col">
          <table
            className={cn(
              "w-full flex-1 flex flex-col",
              isWorkspace ? "min-w-[940px]" : "min-w-[760px]",
            )}
          >
            <thead className="sticky top-0 z-10 border-b border-border shrink-0">
              <tr className="flex bg-surface-elevated w-full h-11">
                <th className="text-center text-xs font-semibold text-foreground-muted uppercase tracking-wider w-12 shrink-0 border-r border-border flex items-center justify-center">
                  #
                </th>
                <th className="text-left px-4 text-xs font-semibold text-foreground-muted uppercase tracking-wider w-48 md:flex-1 md:w-auto border-r border-border flex items-center">
                  Content
                </th>
                {isWorkspace && (
                  <th className="text-left px-4 text-xs font-semibold text-foreground-muted uppercase tracking-wider w-44 shrink-0 border-r border-border flex items-center">
                    Source
                  </th>
                )}
                <th className="text-left px-4 text-xs font-semibold text-foreground-muted uppercase tracking-wider w-40 shrink-0 border-r border-border flex items-center">
                  Category
                </th>
                <th className="text-left px-4 text-xs font-semibold text-foreground-muted uppercase tracking-wider w-44 shrink-0 border-r border-border flex items-center">
                  Project
                </th>
                <th className="text-left px-4 text-xs font-semibold text-foreground-muted uppercase tracking-wider w-48 shrink-0 border-r border-border flex items-center">
                  Created
                </th>
                <th className="text-center text-xs font-semibold text-foreground-muted uppercase tracking-wider w-12 shrink-0 flex items-center justify-center">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="flex-1 flex flex-col">
              {Array.from({ length: rowCount }).map((_, i) => (
                <tr
                  key={i}
                  className="animate-pulse border-b border-border last:border-b-0 flex flex-1 w-full"
                >
                  <td className="py-2 w-12 shrink-0 border-r border-border flex items-center justify-center">
                    <div className="h-3 bg-surface-elevated rounded w-5" />
                  </td>
                  <td className="px-4 py-2 w-48 md:flex-1 md:w-auto border-r border-border flex items-center">
                    <div className="h-3.5 bg-surface-elevated rounded w-3/4" />
                  </td>
                  {isWorkspace && (
                    <td className="px-4 py-2 w-44 shrink-0 border-r border-border flex items-center gap-2">
                      <div className="h-3.5 w-3.5 bg-surface-elevated rounded" />
                      <div className="h-3 bg-surface-elevated rounded flex-1 max-w-[120px]" />
                    </td>
                  )}
                  <td className="px-4 py-2 w-40 shrink-0 border-r border-border flex items-center">
                    <div className="h-5 bg-surface-elevated rounded-md w-16" />
                  </td>
                  <td className="px-4 py-2 w-44 shrink-0 border-r border-border flex items-center">
                    <div className="h-3.5 bg-surface-elevated rounded w-24" />
                  </td>
                  <td className="px-4 py-2 w-48 shrink-0 border-r border-border flex items-center">
                    <div className="h-3.5 bg-surface-elevated rounded w-32" />
                  </td>
                  <td className="py-2 w-12 shrink-0 flex items-center justify-center">
                    <div className="h-7 w-7 bg-surface-elevated rounded-md" />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <div className="flex items-center justify-between px-1 animate-pulse shrink-0">
        <div className="h-4 w-44 rounded bg-surface-elevated" />
        <div className="flex items-center gap-1.5">
          <div className="h-9 w-24 rounded-lg border border-border bg-surface-elevated" />
          <div className="h-9 w-36 rounded-lg border border-border bg-surface-elevated" />
          <div className="h-9 w-20 rounded-lg border border-border bg-surface-elevated" />
        </div>
      </div>
    </div>
  );
}

function MemoryDetailPanel({
  memory,
  scope,
  workspaceId,
  onClose,
  onSuccess,
  onError,
  onDelete,
}: {
  memory: Memory;
  scope: string | null;
  workspaceId?: string;
  onClose: () => void;
  onSuccess: (message: string) => void;
  onError: (message: string) => void;
  onDelete: () => void;
}) {
  // State is initialized from props - component should be keyed by memory.id to reset state
  const [isEditing, setIsEditing] = useState(false);
  const [content, setContent] = useState(memory.content);
  const [editCategory, setEditCategory] = useState(memory.category || "");
  const [editProject, setEditProject] = useState(memory.project || "");
  const [isClosing, setIsClosing] = useState(false);

  const updateMutation = useUpdateMemory();
  const feedbackMutation = useSubmitFeedback();
  const config = memory.category ? categoryConfig[memory.category] : null;
  const temporalStatus = getTemporalStatus(memory);
  const [feedbackSent, setFeedbackSent] = useState<string | null>(null);

  const { data: historyData } = useQuery(
    memoryHistoryQueryOptions(memory.id, scope ?? undefined, workspaceId),
  );

  async function handleFeedback(
    type: "helpful" | "not_helpful" | "outdated" | "wrong",
  ) {
    try {
      await feedbackMutation.mutateAsync({
        id: memory.id,
        type,
        scope: scope ?? undefined,
        workspaceId,
      });
      setFeedbackSent(type);
      onSuccess(`Marked as ${type.replace("_", " ")}`);
    } catch {
      onError("Failed to submit feedback");
    }
  }

  function handleClose() {
    setIsClosing(true);
    setTimeout(() => {
      onClose();
    }, 280);
  }

  async function handleSave() {
    try {
      await updateMutation.mutateAsync({
        id: memory.id,
        scope: scope ?? undefined,
        workspaceId,
        content: content !== memory.content ? content : undefined,
        category:
          editCategory !== (memory.category || "")
            ? editCategory || undefined
            : undefined,
        project:
          editProject !== (memory.project || "")
            ? editProject || undefined
            : undefined,
      });
      onSuccess("Memory updated successfully");
      // Close panel after save so it shows fresh data when reopened
      onClose();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Failed to update memory");
    }
  }

  function handleCancel() {
    setContent(memory.content);
    setEditCategory(memory.category || "");
    setEditProject(memory.project || "");
    setIsEditing(false);
  }

  const hasChanges =
    content !== memory.content ||
    editCategory !== (memory.category || "") ||
    editProject !== (memory.project || "");

  return (
    <>
      {/* Backdrop */}
      <div
        className={cn(
          "fixed inset-0 z-40 bg-black/10 backdrop-blur-[2px]",
          isClosing ? "animate-backdrop-fade-out" : "animate-backdrop-fade-in",
        )}
        onClick={updateMutation.isPending ? undefined : handleClose}
      />

      {/* Side Panel */}
      <div
        className={cn(
          "fixed right-0 top-0 z-50 h-full w-full max-w-md bg-background border-l border-border shadow-2xl flex flex-col",
          isClosing ? "animate-panel-slide-out" : "animate-panel-slide-in",
        )}
      >
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b border-border shrink-0">
          <h2 className="text-lg font-semibold">Memory Details</h2>
          <div className="flex items-center gap-2">
            {!isEditing && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setIsEditing(true)}
                className="gap-1.5 hover:translate-y-0 hover:shadow-none cursor-pointer"
              >
                <PencilSimple className="h-3.5 w-3.5" weight="bold" />
                Edit
              </Button>
            )}
            <Button
              variant="ghost"
              size="icon"
              onClick={handleClose}
              disabled={updateMutation.isPending}
              className="cursor-pointer"
            >
              <X className="h-5 w-5" />
            </Button>
          </div>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-4 space-y-6 scrollbar-hide">
          {isEditing ? (
            <>
              {/* Edit Mode */}
              <div className="space-y-2">
                <Label htmlFor="content" className="text-foreground-muted">
                  Content
                </Label>
                <textarea
                  id="content"
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  rows={6}
                  className="flex w-full rounded-xl border border-border bg-surface px-4 py-3 text-sm text-foreground placeholder:text-foreground-subtle focus:outline-none focus:border-foreground-subtle resize-none"
                  placeholder="Memory content..."
                />
              </div>

              <div className="space-y-2">
                <Label className="text-foreground-muted">Category</Label>
                <CategorySelect
                  value={editCategory}
                  onChange={setEditCategory}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="edit-project" className="text-foreground-muted">
                  Project
                </Label>
                <Input
                  id="edit-project"
                  value={editProject}
                  onChange={(e) => setEditProject(e.target.value)}
                  placeholder="Project name (optional)"
                />
              </div>
            </>
          ) : (
            <>
              {/* View Mode */}
              <div className="space-y-2">
                <div className="flex items-center gap-2 text-xs font-medium text-foreground-muted uppercase tracking-wider">
                  <FileText className="h-3.5 w-3.5" />
                  Content
                </div>
                <p className="text-sm leading-relaxed whitespace-pre-wrap">
                  {memory.content}
                </p>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <div className="flex items-center gap-2 text-xs font-medium text-foreground-muted uppercase tracking-wider">
                    <Tag className="h-3.5 w-3.5" />
                    Category
                  </div>
                  {memory.category && config ? (
                    <span
                      className={cn(
                        "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium",
                        config.lightBg,
                        config.lightText,
                      )}
                    >
                      {memory.category}
                    </span>
                  ) : (
                    <span className="text-sm text-foreground-subtle">
                      No category
                    </span>
                  )}
                </div>

                <div className="space-y-2">
                  <div className="flex items-center gap-2 text-xs font-medium text-foreground-muted uppercase tracking-wider">
                    <FolderOpen className="h-3.5 w-3.5" />
                    Project
                  </div>
                  {memory.project ? (
                    <span className="text-sm">{memory.project}</span>
                  ) : (
                    <span className="text-sm text-foreground-subtle flex items-center gap-1.5">
                      <Globe className="h-3.5 w-3.5" />
                      Global
                    </span>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <div className="flex items-center gap-2 text-xs font-medium text-foreground-muted uppercase tracking-wider">
                    <Calendar className="h-3.5 w-3.5" />
                    Created
                  </div>
                  <div className="text-sm">
                    <div>{formatDateTime(memory.createdAt).date}</div>
                    <div className="text-foreground-muted">
                      {formatDateTime(memory.createdAt).time}
                    </div>
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center gap-2 text-xs font-medium text-foreground-muted uppercase tracking-wider">
                    <Clock className="h-3.5 w-3.5" />
                    Source
                  </div>
                  <span className="text-sm">{memory.source}</span>
                </div>
              </div>

              {(memory.ingestSessionId || memory.client) && (
                <div className="space-y-2">
                  <div className="flex items-center gap-2 text-xs font-medium text-foreground-muted uppercase tracking-wider">
                    <ChatsCircle className="h-3.5 w-3.5" />
                    Origin
                  </div>
                  <MemoryOrigin memory={memory} scope={scope} />
                </div>
              )}

              {temporalStatus && (
                <div className="space-y-2">
                  <div className="flex items-center gap-2 text-xs font-medium text-foreground-muted uppercase tracking-wider">
                    <Clock className="h-3.5 w-3.5" />
                    Validity
                  </div>
                  <span
                    className={cn(
                      "inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium",
                      temporalStatus.color,
                    )}
                  >
                    {temporalStatus.label}
                  </span>
                  {memory.validUntil && (
                    <div className="text-xs text-foreground-subtle">
                      Until {formatDateTime(memory.validUntil).date}
                    </div>
                  )}
                </div>
              )}

              {/* Feedback */}
              <div className="space-y-2">
                <div className="flex items-center gap-2 text-xs font-medium text-foreground-muted uppercase tracking-wider">
                  Feedback
                </div>
                {feedbackSent ? (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-emerald-500/10 text-emerald-400">
                    <Check className="h-3 w-3" weight="bold" />
                    Marked as {feedbackSent.replace("_", " ")}
                  </span>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {(
                      [
                        { type: "helpful" as const, label: "Helpful" },
                        { type: "not_helpful" as const, label: "Not helpful" },
                        { type: "outdated" as const, label: "Outdated" },
                        { type: "wrong" as const, label: "Wrong" },
                      ] as const
                    ).map((fb) => (
                      <button
                        key={fb.type}
                        onClick={() => handleFeedback(fb.type)}
                        disabled={feedbackMutation.isPending}
                        className="px-2.5 py-1 rounded-lg text-xs font-medium border border-border text-foreground-muted hover:text-foreground hover:bg-surface-elevated transition-colors cursor-pointer disabled:opacity-50"
                      >
                        {fb.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Version History */}
              {historyData && historyData.history.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center gap-2 text-xs font-medium text-foreground-muted uppercase tracking-wider">
                    <ArrowsClockwise className="h-3.5 w-3.5" />
                    Version History ({historyData.history.length} previous)
                  </div>
                  <div className="space-y-2 max-h-48 overflow-y-auto scrollbar-hide">
                    {historyData.history.map((prev) => (
                      <div
                        key={prev.id}
                        className="p-2.5 rounded-lg border border-border bg-surface-elevated/50 space-y-1"
                      >
                        <p className="text-xs leading-relaxed text-foreground-muted line-clamp-3">
                          {prev.content}
                        </p>
                        <p className="text-[10px] text-foreground-subtle">
                          v{prev.version ?? "?"} &middot;{" "}
                          {formatDateTime(prev.createdAt).date}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="border-t border-border p-4 shrink-0">
          {isEditing ? (
            <div className="flex items-center gap-3">
              <Button
                variant="outline"
                className="flex-1 hover:translate-y-0 hover:shadow-none cursor-pointer"
                onClick={handleCancel}
              >
                Cancel
              </Button>
              <Button
                className="flex-1 hover:translate-y-0 hover:shadow-none cursor-pointer"
                onClick={handleSave}
                disabled={!hasChanges || updateMutation.isPending}
              >
                {updateMutation.isPending ? (
                  <>
                    <SpinnerGap
                      className="h-4 w-4 animate-spin mr-2"
                      weight="bold"
                    />
                    Saving...
                  </>
                ) : (
                  "Save Changes"
                )}
              </Button>
            </div>
          ) : (
            <Button
              variant="outline"
              className="w-full text-error hover:bg-error/10 hover:text-error hover:translate-y-0 hover:shadow-none cursor-pointer"
              onClick={onDelete}
            >
              <Trash className="h-4 w-4 mr-2" weight="duotone" />
              Delete Memory
            </Button>
          )}
        </div>
      </div>
    </>
  );
}

function DeleteConfirmDialog({
  onClose,
  onConfirm,
  isDeleting,
  count = 1,
}: {
  onClose: () => void;
  onConfirm: () => void;
  isDeleting: boolean;
  count?: number;
}) {
  const [confirmed, setConfirmed] = useState(false);
  const isBulk = count > 1;

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-black/60 backdrop-blur-sm"
        onClick={isDeleting ? undefined : onClose}
      />

      <div className="relative w-full max-w-md bg-background border border-border rounded-xl shadow-2xl animate-scale-in">
        {/* Header */}
        <div className="flex items-center justify-between p-4 pb-0">
          <h3 className="text-lg font-semibold">
            Delete {isBulk ? `${count} Memories` : "Memory"}
          </h3>
          <button
            onClick={onClose}
            disabled={isDeleting}
            className="p-1 rounded-md text-foreground-muted hover:text-foreground hover:bg-surface transition-colors cursor-pointer disabled:opacity-50"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Content */}
        <div className="p-4 space-y-4">
          <p className="text-sm text-foreground-muted">
            Are you sure you want to delete {isBulk ? "these memories" : "this memory"}?
          </p>

          <p className="text-sm font-medium">This action is irreversible.</p>

          {/* Checkbox confirmation */}
          <label className="flex items-center gap-3 cursor-pointer">
            <div className="relative">
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(e) => setConfirmed(e.target.checked)}
                className="peer sr-only"
              />
              <div className="w-5 h-5 rounded-sm border-2 border-foreground-muted peer-checked:bg-foreground peer-checked:border-foreground transition-colors flex items-center justify-center">
                {confirmed && (
                  <Check
                    className="h-3.5 w-3.5 text-background"
                    weight="bold"
                  />
                )}
              </div>
            </div>
            <span className="text-sm text-foreground-muted">
              I understand and confirm
            </span>
          </label>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-3 p-4 pt-0">
          <Button
            variant="outline"
            onClick={onClose}
            disabled={isDeleting}
            className="hover:translate-y-0 hover:shadow-none cursor-pointer"
          >
            Cancel
          </Button>
          <Button
            variant="destructive"
            onClick={onConfirm}
            disabled={isDeleting || !confirmed}
            className="hover:translate-y-0 hover:shadow-none cursor-pointer"
          >
            {isDeleting ? (
              <>
                <SpinnerGap
                  className="h-4 w-4 animate-spin mr-2"
                  weight="bold"
                />
                Deleting...
              </>
            ) : (
              "Delete"
            )}
          </Button>
        </div>
      </div>
    </div>
  );
}

function DeleteButton({
  onDelete,
  isDeleting,
}: {
  onDelete: () => void;
  isDeleting: boolean;
}) {
  return (
    <Button
      variant="ghost"
      size="icon"
      className="h-8 w-8 text-foreground-muted hover:text-error hover:bg-error/10 cursor-pointer"
      onClick={(e) => {
        e.stopPropagation();
        onDelete();
      }}
      disabled={isDeleting}
    >
      {isDeleting ? (
        <SpinnerGap className="h-4 w-4 animate-spin" weight="bold" />
      ) : (
        <Trash className="h-4 w-4" weight="duotone" />
      )}
    </Button>
  );
}

function CategorySelect({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const selectedCategory = editCategories.find((cat) => cat.value === value);
  const config = value ? categoryConfig[value] : null;

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className={cn(
          "flex h-10 w-full items-center justify-between rounded-xl border border-border bg-surface px-4 py-2 text-sm text-foreground transition-colors",
          "focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/50",
          "hover:bg-surface-elevated",
        )}
      >
        <span className="flex items-center gap-2">
          {config && (
            <span className={cn("w-2 h-2 rounded-full", config.dot)} />
          )}
          <span className={!value ? "text-foreground-subtle" : ""}>
            {selectedCategory?.label || "Select category"}
          </span>
        </span>
        <CaretDown
          className={cn(
            "h-4 w-4 text-foreground-muted transition-transform",
            open && "rotate-180",
          )}
          weight="bold"
        />
      </button>

      {open && (
        <>
          <div
            className="fixed inset-0 z-[70]"
            onClick={() => setOpen(false)}
          />
          <div className="absolute left-0 top-full mt-2 z-[80] w-full bg-background border border-border rounded-xl shadow-lg py-1 animate-scale-in">
            <button
              type="button"
              className={cn(
                "w-full px-4 py-2.5 text-sm text-left hover:bg-surface flex items-center justify-between gap-2 transition-colors",
                !value && "bg-surface",
              )}
              onClick={() => {
                onChange("");
                setOpen(false);
              }}
            >
              <span className="text-foreground-subtle">No category</span>
              {!value && <Check className="h-4 w-4 text-foreground" />}
            </button>
            {editCategories.map((cat) => {
              const catConfig = categoryConfig[cat.value];
              return (
                <button
                  type="button"
                  key={cat.value}
                  className={cn(
                    "w-full px-4 py-2.5 text-sm text-left hover:bg-surface flex items-center justify-between gap-2 transition-colors",
                    value === cat.value && "bg-surface",
                  )}
                  onClick={() => {
                    onChange(cat.value);
                    setOpen(false);
                  }}
                >
                  <span className="flex items-center gap-2">
                    {catConfig && (
                      <span
                        className={cn("w-2 h-2 rounded-full", catConfig.dot)}
                      />
                    )}
                    {cat.label}
                  </span>
                  {value === cat.value && (
                    <Check className="h-4 w-4 text-foreground" />
                  )}
                </button>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

function CategoryFilter({
  values,
  onChange,
}: {
  values: string[];
  onChange: (values: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");

  const filteredCategories = CATEGORY_VALUES.filter((cat) =>
    cat.toLowerCase().includes(search.toLowerCase()),
  );

  function toggleCategory(cat: string) {
    if (values.includes(cat)) {
      onChange(values.filter((value) => value !== cat));
      return;
    }
    onChange([...values, cat]);
  }

  return (
    <div className="relative">
      <button
        onClick={() => setOpen((value) => !value)}
        className={cn(
          "inline-flex items-center gap-1 text-xs font-semibold uppercase tracking-wider whitespace-nowrap transition-colors cursor-pointer",
          values.length > 0
            ? "text-foreground"
            : "text-foreground-muted hover:text-foreground",
        )}
      >
        Category
        {values.length > 0 && (
          <span className="inline-flex items-center justify-center h-4 min-w-4 px-1 rounded-sm bg-accent text-white text-[10px] font-semibold">
            {values.length}
          </span>
        )}
        <CaretDown
          className={cn("h-3 w-3 transition-transform", open && "rotate-180")}
          weight="bold"
        />
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="absolute left-0 top-full mt-1.5 z-50 w-52 bg-surface-elevated border border-border rounded-lg shadow-lg overflow-hidden animate-scale-in">
            <div className="p-1.5 border-b border-border">
              <div className="relative">
                <MagnifyingGlass
                  className="absolute left-2 top-1/2 -translate-y-1/2 h-3 w-3 text-foreground-subtle"
                  weight="bold"
                />
                <input
                  type="text"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search categories..."
                  className="w-full h-7 pl-7 pr-2 rounded-md text-xs text-foreground placeholder:text-foreground-subtle focus:outline-none focus:border-foreground-subtle"
                />
              </div>
            </div>

            <div className="max-h-52 overflow-y-auto scrollbar-hide p-1">
              {filteredCategories.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => toggleCategory(cat)}
                  className="w-full px-2 py-1.5 text-[13px] text-left flex items-center gap-2 hover:bg-surface rounded-md transition-colors cursor-pointer"
                >
                  <div
                    className={cn(
                      "w-3.5 h-3.5 rounded-[3px] border flex items-center justify-center shrink-0",
                      values.includes(cat)
                        ? "bg-accent border-accent"
                        : "border-foreground-subtle/50",
                    )}
                  >
                    {values.includes(cat) && (
                      <Check className="h-2.5 w-2.5 text-white" weight="bold" />
                    )}
                  </div>
                  <span className="text-foreground-muted capitalize">
                    {cat}
                  </span>
                </button>
              ))}

              {filteredCategories.length === 0 && (
                <div className="px-2 py-4 text-[11px] text-foreground-subtle text-center">
                  No matching categories
                </div>
              )}
            </div>

            {values.length > 0 && (
              <div className="border-t border-border p-1">
                <button
                  type="button"
                  onClick={() => onChange([])}
                  className="w-full h-6 rounded-md text-[11px] font-medium text-foreground-muted hover:text-foreground hover:bg-surface transition-colors cursor-pointer"
                >
                  Clear filter
                </button>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function ProjectFilter({
  values,
  onChange,
  projects,
  isLoading,
}: {
  values: string[];
  onChange: (values: string[]) => void;
  projects: MemoryHierarchyProject[];
  isLoading: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");

  const projectOptions = projects.map((project) => ({
    value: project.value,
    label: project.name,
  }));

  const filteredProjects = projectOptions.filter((project) =>
    project.label.toLowerCase().includes(search.toLowerCase()),
  );

  function toggleProject(projectValue: string) {
    if (values.includes(projectValue)) {
      onChange(values.filter((value) => value !== projectValue));
      return;
    }
    onChange([...values, projectValue]);
  }

  return (
    <div className="relative">
      <button
        onClick={() => setOpen((value) => !value)}
        disabled={isLoading}
        className={cn(
          "inline-flex items-center gap-1 text-xs font-semibold uppercase tracking-wider whitespace-nowrap transition-colors cursor-pointer",
          values.length > 0
            ? "text-foreground"
            : "text-foreground-muted hover:text-foreground",
          isLoading && "opacity-50 !cursor-not-allowed",
        )}
      >
        Project
        {values.length > 0 && (
          <span className="inline-flex items-center justify-center h-4 min-w-4 px-1 rounded-sm bg-accent text-white text-[10px] font-semibold">
            {values.length}
          </span>
        )}
        <CaretDown
          className={cn("h-3 w-3 transition-transform", open && "rotate-180")}
          weight="bold"
        />
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="absolute left-0 top-full mt-1.5 z-50 w-56 bg-surface-elevated border border-border rounded-lg shadow-lg overflow-hidden animate-scale-in">
            <div className="p-1.5 border-b border-border">
              <div className="relative">
                <MagnifyingGlass
                  className="absolute left-2 top-1/2 -translate-y-1/2 h-3 w-3 text-foreground-subtle"
                  weight="bold"
                />
                <input
                  type="text"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search projects..."
                  className="w-full h-7 pl-7 pr-2 rounded-md text-xs text-foreground placeholder:text-foreground-subtle focus:outline-none focus:border-foreground-subtle"
                />
              </div>
            </div>

            <div className="max-h-52 overflow-y-auto scrollbar-hide p-1">
              {filteredProjects.map((project) => (
                <button
                  key={project.value}
                  type="button"
                  onClick={() => toggleProject(project.value)}
                  className="w-full px-2 py-1.5 text-[13px] text-left flex items-center gap-2 hover:bg-surface rounded-md transition-colors cursor-pointer"
                >
                  <div
                    className={cn(
                      "w-3.5 h-3.5 rounded-[3px] border flex items-center justify-center shrink-0",
                      values.includes(project.value)
                        ? "bg-accent border-accent"
                        : "border-foreground-subtle/50",
                    )}
                  >
                    {values.includes(project.value) && (
                      <Check className="h-2.5 w-2.5 text-white" weight="bold" />
                    )}
                  </div>
                  <span className="truncate text-foreground-muted">
                    {project.label}
                  </span>
                </button>
              ))}

              {!isLoading && filteredProjects.length === 0 && (
                <div className="px-2 py-4 text-[11px] text-foreground-subtle text-center">
                  No matching projects
                </div>
              )}
            </div>

            {values.length > 0 && (
              <div className="border-t border-border p-1">
                <button
                  type="button"
                  onClick={() => onChange([])}
                  className="w-full h-6 rounded-md text-[11px] font-medium text-foreground-muted hover:text-foreground hover:bg-surface transition-colors cursor-pointer"
                >
                  Clear filter
                </button>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function MemoriesPageContent() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const sessionFilter = searchParams.get("session");
  const [source, setSource] = useState<MemoryViewSource>({ type: "user" });
  const [selectedScope, setSelectedScope] = useState<string | null>(
    () => searchParams.get("scope"),
  );
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const [selectedProjects, setSelectedProjects] = useState<string[]>([]);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [sortOrder, setSortOrder] = useState<"desc" | "asc">("desc");
  const [selectedMemoryIds, setSelectedMemoryIds] = useState<string[]>([]);
  const [selectedMemory, setSelectedMemory] = useState<Memory | null>(null);
  const [selectedVaultMemory, setSelectedVaultMemory] =
    useState<ContextVaultMemory | null>(null);
  const [deletingMemory, setDeletingMemory] = useState<Memory | null>(null);
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  const toast = useToast();
  const queryClient = useQueryClient();
  const { activeWorkspace, activeWorkspaceId } = useWorkspace();
  const offset = page * pageSize;
  const isWorkspace = source.type === "workspace";
  const workspaceId = source.type === "workspace" ? source.id : activeWorkspaceId;

  const { data: userHierarchy, isLoading: userHierarchyLoading } = useQuery(
    memoryHierarchyQueryOptions(activeWorkspaceId),
  );
  const { data: workspaceHierarchy, isLoading: workspaceHierarchyLoading } =
    useQuery(contextVaultHierarchyQueryOptions(workspaceId));

  const hierarchy = isWorkspace ? workspaceHierarchy : userHierarchy;
  const hierarchyLoading = isWorkspace
    ? workspaceHierarchyLoading
    : userHierarchyLoading;

  function handleSourceChange(next: MemoryViewSource) {
    if (
      next.type === source.type &&
      (next.type === "user" ||
        (next.type === "workspace" &&
          source.type === "workspace" &&
          next.id === source.id))
    ) {
      return;
    }
    setSource(next);
    setSelectedScope(null);
    setSelectedProjects([]);
    setSelectedCategories([]);
    setSearchInput("");
    setSearch("");
    setPage(0);
    setSelectedMemoryIds([]);
    setSelectedMemory(null);
    setSelectedVaultMemory(null);
  }

  // Projects shown in the project filter depend on the selected scope.
  const scopeProjects: MemoryHierarchyProject[] =
    selectedScope === null
      ? (hierarchy?.global.projects ?? [])
      : (hierarchy?.scopes.find((scope) => scope.name === selectedScope)
          ?.projects ?? []);

  // Reset scope-dependent state when scope changes (named scope or global).
  function handleScopeChange(next: string | null) {
    if (next === selectedScope) return;
    setSelectedScope(next);
    setSelectedProjects([]);
    setPage(0);
    setSelectedMemoryIds([]);
    setSelectedMemory(null);
  }

  // Debounce search input
  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(searchInput);
      setPage(0);
      setSelectedMemoryIds([]);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    setSelectedMemoryIds([]);
  }, [
    page,
    pageSize,
    sortOrder,
    isWorkspace,
    selectedScope,
    selectedCategories,
    selectedProjects,
    search,
  ]);

  useEffect(() => {
    setPage(0);
  }, [sortOrder]);

  useEffect(() => {
    if (source.type !== "workspace" || !activeWorkspace) return;
    if (source.id !== activeWorkspace.id) {
      setSource({
        type: "workspace",
        id: activeWorkspace.id,
        name: activeWorkspace.name,
      });
      setSelectedScope(null);
      setSelectedProjects([]);
      setSelectedCategories([]);
      setSelectedMemoryIds([]);
      setSelectedMemory(null);
      setSelectedVaultMemory(null);
      setPage(0);
    }
  }, [activeWorkspace, source]);

  // Build API params for multi-value filters
  const apiCategories =
    selectedCategories.length > 0 ? selectedCategories : undefined;
  const apiProjects =
    selectedProjects.length > 0 ? selectedProjects : undefined;

  const userMemories = useQuery({
    ...memoriesQueryOptions({
      limit: pageSize,
      offset,
      categories: apiCategories,
      projects: apiProjects,
      search: search || undefined,
      scope: selectedScope ?? undefined,
      sort: sortOrder,
      workspaceId: activeWorkspaceId,
      sessionId: sessionFilter ?? undefined,
    }),
    enabled: !isWorkspace && !!activeWorkspaceId,
  });

  // Workspace memories are read-only; scope + (multi) project + search apply.
  const workspaceMemories = useQuery(
    contextVaultMemoriesQueryOptions({
      workspaceId,
      scope: selectedScope ?? undefined,
      projects: apiProjects,
      search: search || undefined,
      limit: pageSize,
      offset,
      sort: sortOrder,
    }),
  );

  const { data, isLoading, error, isFetching } = isWorkspace
    ? workspaceMemories
    : userMemories;

  const deleteMutation = useDeleteMemory();
  const bulkDeleteMutation = useDeleteMemories();
  const selectedMemoryIdSet = new Set(selectedMemoryIds);
  const pageMemoryIds = isWorkspace ? [] : (data?.memories.map((m) => m.id) ?? []);
  const selectedPageMemoryIds = pageMemoryIds.filter((id) =>
    selectedMemoryIdSet.has(id),
  );
  const hasSelection = selectedMemoryIds.length > 0;
  const allPageSelected =
    pageMemoryIds.length > 0 && selectedPageMemoryIds.length === pageMemoryIds.length;

  function toggleMemorySelection(memoryId: string, checked: boolean) {
    setSelectedMemoryIds((current) =>
      checked
        ? Array.from(new Set([...current, memoryId]))
        : current.filter((id) => id !== memoryId),
    );
  }

  function togglePageSelection(checked: boolean) {
    setSelectedMemoryIds((current) => {
      if (checked) return Array.from(new Set([...current, ...pageMemoryIds]));
      const pageIds = new Set(pageMemoryIds);
      return current.filter((id) => !pageIds.has(id));
    });
  }

  function handlePageSizeChange(value: string) {
    const nextPageSize = Number(value);
    if (!PAGE_SIZE_OPTIONS.includes(nextPageSize as (typeof PAGE_SIZE_OPTIONS)[number])) {
      return;
    }
    setPageSize(nextPageSize);
    setPage(0);
    setSelectedMemoryIds([]);
  }

  async function handleDelete() {
    if (!deletingMemory) return;
    setIsDeleting(true);
    try {
      await deleteMutation.mutateAsync({
        id: deletingMemory.id,
        scope: selectedScope ?? undefined,
        workspaceId: activeWorkspaceId,
      });
      toast.success("Memory deleted successfully");
      setDeletingMemory(null);
      setSelectedMemory(null);
      setSelectedMemoryIds((current) =>
        current.filter((id) => id !== deletingMemory.id),
      );
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to delete memory",
      );
    } finally {
      setIsDeleting(false);
    }
  }

  async function handleBulkDelete() {
    if (selectedMemoryIds.length === 0) return;
    setIsDeleting(true);
    try {
      const result = await bulkDeleteMutation.mutateAsync({
        ids: selectedMemoryIds,
        scope: selectedScope ?? undefined,
        workspaceId: activeWorkspaceId,
      });
      if (result.deletedCount === 0) {
        toast.success("No selected memories needed deletion");
      } else {
        toast.success(
          `${result.deletedCount} ${result.deletedCount === 1 ? "memory" : "memories"} deleted successfully`,
        );
      }
      setBulkDeleteOpen(false);
      setSelectedMemoryIds([]);
      setSelectedMemory(null);
      setPage(0);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to delete memories",
      );
    } finally {
      setIsDeleting(false);
    }
  }

  const totalPages = data ? Math.ceil(data.total / pageSize) : 0;
  const showingFrom = data && data.total > 0 ? offset + 1 : 0;
  const showingTo = data ? Math.min(offset + pageSize, data.total) : 0;
  const totalMemoriesCount =
    (hierarchy?.global.count ?? 0) +
    (hierarchy?.scopes.reduce((sum, scope) => sum + scope.count, 0) ?? 0);
  const hasSessionFilter = !isWorkspace && !!sessionFilter;
  const hasActiveFilters =
    hasSessionFilter ||
    selectedCategories.length > 0 ||
    selectedProjects.length > 0 ||
    search.trim().length > 0;
  const shouldShowResetFilters = hasActiveFilters && totalMemoriesCount > 0;

  function clearSessionFilter() {
    const params = new URLSearchParams(searchParams.toString());
    params.delete("session");
    const query = params.toString();
    router.replace(`${pathname}${query ? `?${query}` : ""}`, { scroll: false });
    setPage(0);
  }

  function handleRefresh() {
    if (isWorkspace) {
      queryClient.invalidateQueries({ queryKey: ["context-vault-memories"] });
      queryClient.invalidateQueries({ queryKey: ["context-vault-hierarchy"] });
    } else {
      queryClient.invalidateQueries({ queryKey: ["memories"] });
    }
  }

  return (
    <div className="h-full flex flex-col animate-fade-in overflow-hidden">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between px-1 pt-1 pb-6 shrink-0">
        <div className="flex items-baseline gap-2">
          <span className="text-2xl font-bold tracking-tight">Memories</span>
          {typeof data?.total === "number" && (
            <span className="text-sm font-medium text-foreground-muted tabular-nums">
              ({data.total})
            </span>
          )}
        </div>

        {/* Search and Filters */}
        <div className="flex flex-wrap items-center gap-2">
          {hasSessionFilter && sessionFilter && (
            <span className="inline-flex h-10 items-center gap-1.5 rounded-full border border-accent bg-accent/10 pl-3 pr-1.5 text-xs font-medium text-accent animate-fade-in">
              <ChatsCircle className="h-3.5 w-3.5" weight="duotone" />
              From session
              <code className="font-mono">{shortSessionKey(sessionFilter, 9)}</code>
              <button
                type="button"
                onClick={clearSessionFilter}
                aria-label="Clear session filter"
                className="flex h-6 w-6 items-center justify-center rounded-full transition-colors hover:bg-accent/15 cursor-pointer"
              >
                <X className="h-3 w-3" weight="bold" />
              </button>
            </span>
          )}
          {!isWorkspace && (
            <div className="relative w-full sm:w-64">
              <MagnifyingGlass
                className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-foreground-subtle"
                weight="bold"
              />
              <Input
                placeholder="Search memories..."
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                className="pl-9 h-10 bg-surface border-border"
              />
            </div>
          )}
          <MemorySourceSwitcher
            value={source}
            onChange={handleSourceChange}
            className="max-w-[180px]"
          />
          <ScopePicker
            value={selectedScope}
            onChange={handleScopeChange}
            hierarchy={hierarchy}
            isLoading={hierarchyLoading}
            className="max-w-[180px]"
          />
          <Tooltip content={isFetching ? "Refreshing…" : "Refresh memories"}>
            <Button
              variant="outline"
              size="icon"
              onClick={handleRefresh}
              disabled={isFetching}
              aria-label={
                isFetching ? "Refreshing memories" : "Refresh memories"
              }
              className="h-10 w-10 shrink-0 cursor-pointer"
            >
              <ArrowsClockwise
                className={cn("h-4 w-4", isFetching && "animate-spin")}
                weight="bold"
              />
            </Button>
          </Tooltip>
        </div>
      </div>

      {/* Content */}
      {isLoading ? (
        <TableSkeleton rowCount={pageSize} isWorkspace={isWorkspace} />
      ) : error ? (
        <Card className="flex-1">
          <CardContent className="p-8 text-center">
            <div className="text-error mb-2">Failed to load memories</div>
            <p className="text-sm text-foreground-muted">
              Please try again later
            </p>
          </CardContent>
        </Card>
      ) : data?.memories.length === 0 ? (
        <Card className="flex-1">
          <CardContent className="p-16 text-center">
            <Brain className="h-16 w-16 mx-auto text-foreground-subtle mb-4 opacity-50" />
            {shouldShowResetFilters ? (
              <>
                <h3 className="text-xl font-semibold mb-2">
                  No memories match these filters
                </h3>
                <p className="text-foreground-muted max-w-sm mx-auto mb-5">
                  Try clearing your current search and filters to see all saved
                  memories.
                </p>
                <Button
                  variant="outline"
                  onClick={() => {
                    if (hasSessionFilter) clearSessionFilter();
                    setSelectedCategories([]);
                    setSelectedProjects([]);
                    setSearchInput("");
                    setSearch("");
                    setPage(0);
                  }}
                  className="hover:translate-y-0 hover:shadow-none cursor-pointer"
                >
                  Reset filters
                </Button>
              </>
            ) : (
              <>
                <h3 className="text-xl font-semibold mb-2">No memories yet</h3>
                <p className="text-foreground-muted max-w-sm mx-auto">
                  {isWorkspace
                    ? "Process documents in the Context Vault and the extracted memories will appear here."
                    : "Start saving memories through your AI assistant and they'll appear here"}
                </p>
              </>
            )}
          </CardContent>
        </Card>
      ) : (
        <div className="flex flex-col flex-1 min-h-0 gap-4">
          {/* Table */}
          <Card className="overflow-hidden flex-1 min-h-0 flex flex-col">
            <div className="overflow-x-auto overflow-y-auto flex-1 scrollbar-hide flex flex-col">
              <table
                className={cn(
                  "w-full flex-1 flex flex-col",
                  isWorkspace ? "min-w-[940px]" : "min-w-[760px]",
                )}
              >
                <thead className="sticky top-0 z-10 border-b border-border shrink-0">
                  <tr className="flex bg-surface-elevated w-full h-11">
                    <th className="text-center px-2 text-xs font-semibold text-foreground-muted uppercase tracking-wider w-12 shrink-0 border-r border-border flex items-center justify-center">
                      {!isWorkspace ? (
                        <SelectionCheckbox
                          checked={allPageSelected}
                          onChange={togglePageSelection}
                          label="Select all memories on this page"
                        />
                      ) : (
                        "#"
                      )}
                    </th>
                    <th className="text-left px-4 text-xs font-semibold text-foreground-muted uppercase tracking-wider w-48 md:flex-1 md:w-auto border-r border-border flex items-center">
                      Content
                    </th>
                    {isWorkspace && (
                      <th className="text-left px-4 text-xs font-semibold text-foreground-muted uppercase tracking-wider w-44 shrink-0 border-r border-border flex items-center">
                        Source
                      </th>
                    )}
                    <th className="text-left px-4 w-40 shrink-0 border-r border-border flex items-center">
                      {isWorkspace ? (
                        <span className="text-xs font-semibold uppercase tracking-wider text-foreground-muted">
                          Category
                        </span>
                      ) : (
                        <CategoryFilter
                          values={selectedCategories}
                          onChange={(values) => {
                            setSelectedCategories(values);
                            setPage(0);
                          }}
                        />
                      )}
                    </th>
                    <th className="text-left px-4 w-44 shrink-0 border-r border-border flex items-center">
                      <ProjectFilter
                        values={selectedProjects}
                        onChange={(values) => {
                          setSelectedProjects(values);
                          setPage(0);
                        }}
                        projects={scopeProjects}
                        isLoading={hierarchyLoading}
                      />
                    </th>
                    <th className="text-left px-4 w-48 shrink-0 border-r border-border flex items-center">
                      <Tooltip
                        content={
                          sortOrder === "desc"
                            ? "Sorted newest first — click for oldest first"
                            : "Sorted oldest first — click for newest first"
                        }
                      >
                        <button
                          type="button"
                          onClick={() =>
                            setSortOrder((current) =>
                              current === "desc" ? "asc" : "desc",
                            )
                          }
                          className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-foreground-muted hover:text-foreground transition-colors cursor-pointer"
                          aria-label={`Sort by created date, currently ${sortOrder === "desc" ? "newest first" : "oldest first"}`}
                        >
                          Created
                          <span className="flex flex-col -space-y-1">
                            <CaretUp
                              className={cn(
                                "h-2.5 w-2.5 transition-colors",
                                sortOrder === "asc"
                                  ? "text-foreground"
                                  : "text-foreground-subtle/60",
                              )}
                              weight="bold"
                            />
                            <CaretDown
                              className={cn(
                                "h-2.5 w-2.5 transition-colors",
                                sortOrder === "desc"
                                  ? "text-foreground"
                                  : "text-foreground-subtle/60",
                              )}
                              weight="bold"
                            />
                          </span>
                        </button>
                      </Tooltip>
                    </th>
                    <th className="text-center text-xs font-semibold text-foreground-muted uppercase tracking-wider w-12 shrink-0 flex items-center justify-center">
                      {hasSelection ? (
                        <Tooltip
                          content={`Delete ${selectedMemoryIds.length} selected ${selectedMemoryIds.length === 1 ? "memory" : "memories"}`}
                        >
                          <button
                            type="button"
                            onClick={() => setBulkDeleteOpen(true)}
                            aria-label={`Delete ${selectedMemoryIds.length} selected memories`}
                            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-foreground-muted hover:text-error hover:bg-error/10 transition-colors cursor-pointer"
                          >
                            <Trash className="h-4 w-4" weight="duotone" />
                          </button>
                        </Tooltip>
                      ) : (
                        <span className="sr-only">Actions</span>
                      )}
                    </th>
                  </tr>
                </thead>
                <tbody className="flex-1 flex flex-col">
                  {data?.memories.map((memory, index) => {
                    const config = memory.category
                      ? categoryConfig[memory.category]
                      : null;

                    return (
                      <tr
                        key={memory.id}
                        className={cn(
                          "group transition-colors border-b border-border flex flex-1 w-full cursor-pointer hover:bg-surface/50",
                          (isWorkspace
                            ? selectedVaultMemory?.id === memory.id
                            : selectedMemory?.id === memory.id) &&
                            "bg-surface/50",
                        )}
                        onClick={
                          isWorkspace
                            ? () =>
                                setSelectedVaultMemory(
                                  memory as ContextVaultMemory,
                                )
                            : () => setSelectedMemory(memory as Memory)
                        }
                      >
                        {/* Serial Number */}
                        <td className="relative py-2 text-center text-xs text-foreground-muted font-medium w-12 shrink-0 border-r border-border flex items-center justify-center">
                          {!isWorkspace && hasSelection ? (
                            <SelectionCheckbox
                              checked={selectedMemoryIdSet.has(memory.id)}
                              onChange={(checked) =>
                                toggleMemorySelection(memory.id, checked)
                              }
                              label={`Select memory ${offset + index + 1}`}
                            />
                          ) : !isWorkspace ? (
                            <>
                              <span className="transition-opacity group-hover:opacity-0">
                                {offset + index + 1}
                              </span>
                              <span className="absolute opacity-0 transition-opacity group-hover:opacity-100">
                                <SelectionCheckbox
                                  checked={selectedMemoryIdSet.has(memory.id)}
                                  onChange={(checked) =>
                                    toggleMemorySelection(memory.id, checked)
                                  }
                                  label={`Select memory ${offset + index + 1}`}
                                />
                              </span>
                            </>
                          ) : (
                            offset + index + 1
                          )}
                        </td>

                        {/* Content */}
                        <td className="px-4 py-2 w-48 md:flex-1 md:w-auto border-r border-border flex flex-col justify-center gap-1 min-w-0">
                          <div className="flex w-full min-w-0 items-center gap-2">
                            <p className="text-sm text-foreground truncate min-w-0 flex-1">
                              {memory.content}
                            </p>
                            {(() => {
                              const ts = getTemporalStatus(memory as Memory);
                              return ts ? (
                                <span
                                  className={cn(
                                    "inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium shrink-0",
                                    ts.color,
                                  )}
                                >
                                  {ts.label}
                                </span>
                              ) : null;
                            })()}
                          </div>
                          {!isWorkspace && (
                            <MemoryOrigin
                              memory={memory as Memory}
                              scope={selectedScope}
                            />
                          )}
                        </td>

                        {/* Source (workspace only) */}
                        {isWorkspace && (
                          <td className="px-4 py-2 w-44 shrink-0 border-r border-border flex items-center min-w-0">
                            {"sourceTitle" in memory && memory.sourceTitle ? (
                              <span
                                className="inline-flex min-w-0 items-center gap-1.5 text-xs text-foreground-muted"
                                title={memory.sourceTitle}
                              >
                                <FileText
                                  className="h-3.5 w-3.5 shrink-0 text-foreground-subtle"
                                  weight="duotone"
                                />
                                <span className="truncate">
                                  {memory.sourceTitle}
                                </span>
                              </span>
                            ) : (
                              <span className="text-xs text-foreground-subtle">
                                —
                              </span>
                            )}
                          </td>
                        )}

                        {/* Category */}
                        <td className="px-4 py-2 w-40 shrink-0 border-r border-border flex items-center">
                          {memory.category && config ? (
                            <span
                              className={cn(
                                "inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-medium",
                                config.lightBg,
                                config.lightText,
                              )}
                            >
                              {memory.category}
                            </span>
                          ) : (
                            <span className="text-xs text-foreground-subtle">
                              —
                            </span>
                          )}
                        </td>

                        {/* Project */}
                        <td className="px-4 py-2 w-44 shrink-0 border-r border-border flex items-center">
                          <span className="text-sm text-foreground-muted truncate block">
                            {memory.project || "No project"}
                          </span>
                        </td>

                        {/* Created */}
                        <td className="px-4 py-2 w-48 shrink-0 border-r border-border flex items-center">
                          <span className="text-sm text-foreground-muted whitespace-nowrap">
                            {formatDateTime(memory.createdAt).date},{" "}
                            {formatDateTime(memory.createdAt).time}
                          </span>
                        </td>

                        {/* Actions */}
                        <td className="py-2 w-12 shrink-0 flex items-center justify-center">
                          {isWorkspace ? (
                            <CaretRight
                              className="h-3.5 w-3.5 text-foreground-subtle transition-colors group-hover:text-foreground-muted"
                              weight="bold"
                            />
                          ) : (
                            <DeleteButton
                              onDelete={() => setDeletingMemory(memory as Memory)}
                              isDeleting={
                                isDeleting && deletingMemory?.id === memory.id
                              }
                            />
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {/* Empty placeholder rows keep the table height stable. */}
                  {data?.memories &&
                    data.memories.length < pageSize &&
                    Array.from({
                      length: pageSize - data.memories.length,
                    }).map((_, index) => (
                      <tr
                        key={`empty-${index}`}
                        className="border-b border-border last:border-b-0 flex flex-1 w-full"
                      >
                        <td className="py-2 w-12 shrink-0 border-r border-border">
                          &nbsp;
                        </td>
                        <td className="px-4 py-2 w-48 md:flex-1 md:w-auto border-r border-border">
                          &nbsp;
                        </td>
                        {isWorkspace && (
                          <td className="px-4 py-2 w-44 shrink-0 border-r border-border">
                            &nbsp;
                          </td>
                        )}
                        <td className="px-4 py-2 w-40 shrink-0 border-r border-border">
                          &nbsp;
                        </td>
                        <td className="px-4 py-2 w-44 shrink-0 border-r border-border">
                          &nbsp;
                        </td>
                        <td className="px-4 py-2 w-48 shrink-0 border-r border-border">
                          &nbsp;
                        </td>
                        <td className="py-2 w-12 shrink-0">&nbsp;</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </Card>

          {/* Pagination */}
          {data && data.total > 0 && (
            <div className="flex flex-col sm:flex-row items-center justify-between gap-4 px-1">
              <div className="flex items-center gap-3 order-2 sm:order-1">
                <p className="text-sm text-foreground-muted">
                  Showing{" "}
                  <span className="font-medium text-foreground">
                    {showingFrom}
                  </span>
                  {" to "}
                  <span className="font-medium text-foreground">
                    {showingTo}
                  </span>
                  {" of "}
                  <span className="font-medium text-foreground">
                    {data.total}
                  </span>
                </p>
                <div className="flex items-center gap-2">
                  <span className="text-xs text-foreground-subtle">Rows</span>
                  <ThemedSelect
                    value={String(pageSize)}
                    options={PAGE_SIZE_OPTIONS.map((value) => ({
                      value: String(value),
                      label: String(value),
                    }))}
                    onChange={handlePageSizeChange}
                    disabled={isFetching}
                    align="left"
                    className="w-20"
                    buttonClassName="h-8"
                  />
                </div>
              </div>

              <div className="flex items-center gap-1.5 order-1 sm:order-2">
                <button
                  onClick={() => setPage((p) => Math.max(0, p - 1))}
                  disabled={page === 0 || isFetching}
                  className={cn(
                    "inline-flex items-center gap-1.5 h-9 px-3 rounded-lg text-sm font-medium transition-colors cursor-pointer",
                    "bg-surface-elevated border border-border",
                    page === 0 || isFetching
                      ? "opacity-50 !cursor-not-allowed"
                      : "hover:bg-surface-hover hover:border-border-hover",
                  )}
                >
                  <CaretLeft className="h-4 w-4" weight="bold" />
                  <span className="hidden sm:inline">Previous</span>
                </button>

                <div className="flex items-center gap-1 bg-surface-elevated border border-border rounded-lg p-1">
                  {Array.from({ length: Math.min(totalPages, 5) }, (_, i) => {
                    let pageNum: number;
                    if (totalPages <= 5) {
                      pageNum = i;
                    } else if (page < 3) {
                      pageNum = i;
                    } else if (page > totalPages - 4) {
                      pageNum = totalPages - 5 + i;
                    } else {
                      pageNum = page - 2 + i;
                    }

                    return (
                      <button
                        key={pageNum}
                        onClick={() => setPage(pageNum)}
                        disabled={isFetching}
                        className={cn(
                          "w-8 h-8 rounded-md text-sm font-medium transition-colors cursor-pointer",
                          page === pageNum
                            ? "bg-accent text-white"
                            : "text-foreground-muted hover:text-foreground hover:bg-surface",
                          isFetching && "opacity-50 !cursor-not-allowed",
                        )}
                      >
                        {pageNum + 1}
                      </button>
                    );
                  })}
                </div>

                <button
                  onClick={() => setPage((p) => p + 1)}
                  disabled={!data.hasMore || isFetching}
                  className={cn(
                    "inline-flex items-center gap-1.5 h-9 px-3 rounded-lg text-sm font-medium transition-colors cursor-pointer",
                    "bg-surface-elevated border border-border",
                    !data.hasMore || isFetching
                      ? "opacity-50 !cursor-not-allowed"
                      : "hover:bg-surface-hover hover:border-border-hover",
                  )}
                >
                  <span className="hidden sm:inline">Next</span>
                  <CaretRight className="h-4 w-4" weight="bold" />
                </button>
              </div>
            </div>
          )}

          {/* Loading indicator */}
          {isFetching && !isLoading && (
            <div className="fixed bottom-4 right-4 bg-surface-elevated px-4 py-2 rounded-lg border border-border shadow-lg flex items-center gap-2 animate-fade-in">
              <SpinnerGap className="h-4 w-4 animate-spin" weight="bold" />
              <span className="text-sm">Loading...</span>
            </div>
          )}
        </div>
      )}

      {/* Memory Detail Side Panel (personal) */}
      {selectedMemory && (
        <MemoryDetailPanel
          key={selectedMemory.id}
          memory={selectedMemory}
          scope={selectedScope}
          workspaceId={activeWorkspaceId}
          onClose={() => setSelectedMemory(null)}
          onSuccess={(message) => toast.success(message)}
          onError={(message) => toast.error(message)}
          onDelete={() => setDeletingMemory(selectedMemory)}
        />
      )}

      {/* Vault Memory Detail Side Panel (workspace, read-only + feedback) */}
      {selectedVaultMemory && workspaceId && (
        <VaultMemoryDetailPanel
          key={`${selectedVaultMemory.id}:${selectedVaultMemory.content}`}
          memory={selectedVaultMemory}
          workspaceId={workspaceId}
          onClose={() => setSelectedVaultMemory(null)}
        />
      )}

      {/* Delete Confirmation Dialog */}
      {deletingMemory && (
        <DeleteConfirmDialog
          onClose={() => setDeletingMemory(null)}
          onConfirm={handleDelete}
          isDeleting={isDeleting}
        />
      )}

      {bulkDeleteOpen && (
        <DeleteConfirmDialog
          onClose={() => setBulkDeleteOpen(false)}
          onConfirm={handleBulkDelete}
          isDeleting={isDeleting}
          count={selectedMemoryIds.length}
        />
      )}
    </div>
  );
}

export default function MemoriesPage() {
  return (
    <Suspense fallback={<TableSkeleton />}>
      <MemoriesPageContent />
    </Suspense>
  );
}
