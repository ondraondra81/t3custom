import { useAtomValue } from "@effect/atom-react";
import { EnvironmentId } from "@t3tools/contracts";
import { environmentServerConfigsAtom } from "../state/server";
import { primaryEnvironmentIdAtom } from "../state/primaryEnvironment";
import { useEnvironmentIdentities } from "../state/environments";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useUiStateStore } from "../uiStateStore";
import { randomUUID } from "../lib/utils";
import { useState } from "react";
import type { ProjectGroup } from "@t3tools/contracts/t3custom/projectGroups";
import { ChevronDownIcon, FolderIcon, MoreHorizontalIcon } from "lucide-react";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Switch } from "../components/ui/switch";
import {
  Dialog,
  DialogPopup,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "../components/ui/dialog";
import { SettingsRow } from "../components/settings/settingsLayout";
import { resolveSidebarFolderDot, resolveThreadLastVisitedAt } from "../components/Sidebar.logic";
import type { ProjectGroupsDrag } from "./projectGroupsDrag";
import {
  useProjectGroupsEnabled,
  useProjectGroupsOwner,
  type ProjectGroupsController,
} from "./projectGroupsState";
import type { ProjectGroupsRow } from "./projectGroupsTree";

export function ProjectGroupsSetting() {
  const [enabled, setEnabled] = useProjectGroupsEnabled();
  const [owner, setOwner] = useProjectGroupsOwner();
  const primaryId = useAtomValue(primaryEnvironmentIdAtom);
  const configs = useAtomValue(environmentServerConfigsAtom);
  const environments = useEnvironmentIdentities();
  const ownerId = owner ?? primaryId;
  const hosts = [...configs].filter(
    ([, config]) => config.environment.capabilities?.t3customProjectGroupsV2,
  );
  return (
    <>
      <SettingsRow
        title="Project groups"
        description="Collect projects across environments. Turning this off preserves your groups."
        control={
          <Switch checked={enabled} onCheckedChange={setEnabled} aria-label="Project groups" />
        }
      />
      {enabled && (
        <SettingsRow
          title="Group organizer"
          description="Stores groups and runs coordination threads. Choose the same organizer on your devices; it must be online for edits. Switching selects another tree without moving data."
          control={
            <Select
              value={ownerId}
              onValueChange={(id) => id !== null && setOwner(EnvironmentId.make(id))}
            >
              <SelectTrigger aria-label="Group organizer" className="w-48">
                <SelectValue>
                  {configs.get(ownerId!)?.environment.label ??
                    environments.find((environment) => environment.environmentId === ownerId)
                      ?.label ??
                    ownerId ??
                    "Choose environment"}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {hosts.map(([id, config]) => (
                  <SelectItem key={id} value={id}>
                    {config.environment.label}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          }
        />
      )}
      {enabled && !hosts.length && (
        <p role="status" className="text-xs text-muted-foreground">
          Update a T3 Custom environment to use groups across environments.
        </p>
      )}
    </>
  );
}

export type GroupEditorTarget = {
  environmentId: EnvironmentId;
  group?: ProjectGroup;
  parentId?: string | null;
};

export function ProjectGroupHeader({
  row,
  controller,
  onMenu,
  drag,
  label,
}: {
  row: Extract<ProjectGroupsRow, { kind: "environment" | "group" }>;
  controller: ProjectGroupsController;
  onMenu: (
    row: Extract<ProjectGroupsRow, { kind: "environment" | "group" }>,
    position: { x: number; y: number },
  ) => void;
  drag: ProjectGroupsDrag;
  label?: string | null | undefined;
}) {
  const state = controller.states.find((entry) => entry.environmentId === row.environmentId);
  const canEdit = state?.writable && !controller.pending;
  const isGroup = row.kind === "group";
  const name = isGroup
    ? (row.group?.name ?? "Unassigned")
    : `Groups · ${label ?? controller.environmentLabel(row.environmentId)}`;
  const localVisits = useUiStateStore((state) => state.threadLastVisitedAtById);
  const dot = isGroup
    ? resolveSidebarFolderDot(
        row.hiddenThreads.map((thread) => ({
          ...thread,
          lastVisitedAt: resolveThreadLastVisitedAt(
            thread.lastVisitedAt,
            localVisits[scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))],
          ),
        })),
      )
    : null;
  return (
    <li
      className="group/project-group relative mt-1 list-none"
      style={{ marginInlineStart: row.depth * 12 }}
    >
      <div className="flex items-center gap-1">
        <button
          {...drag.targetProps(row.environmentId, isGroup ? (row.group?.id ?? null) : null, row.id)}
          type="button"
          aria-description={
            isGroup ? "Drop a project here to move it" : "Drop a project here to unassign it"
          }
          onContextMenu={(event) => {
            event.preventDefault();
            onMenu(row, { x: event.clientX, y: event.clientY });
          }}
          data-sidebar-row={row.id}
          data-sidebar-parent={isGroup ? row.parentId : undefined}
          aria-expanded={isGroup ? !row.collapsed : true}
          onClick={() => isGroup && controller.toggle(row.id)}
          className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded px-2 text-left text-xs font-medium text-sidebar-muted-foreground data-[drop-active=true]:bg-accent data-[drop-active=true]:ring-2 data-[drop-active=true]:ring-ring hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          {isGroup ? (
            <ChevronDownIcon className={`size-3 shrink-0 ${row.collapsed ? "-rotate-90" : ""}`} />
          ) : (
            <FolderIcon className="size-4 shrink-0" />
          )}
          <span className="truncate">{name}</span>
          {dot && (
            <span className="ml-auto text-xs text-sidebar-muted-foreground">
              {dot === "attention"
                ? "Needs you"
                : dot === "working"
                  ? "Working"
                  : dot === "failed"
                    ? "Failed"
                    : "Unread"}
            </span>
          )}
        </button>
        {(!isGroup || row.group) && (
          <span className="opacity-0 group-hover/project-group:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100">
            <Button
              variant="ghost-muted"
              size="icon-xs"
              disabled={!canEdit}
              aria-label={`Actions for ${name}`}
              data-sidebar-action-for={row.id}
              onClick={(event) => {
                const rect = event.currentTarget.getBoundingClientRect();
                onMenu(row, { x: rect.left, y: rect.bottom });
              }}
            >
              <MoreHorizontalIcon />
            </Button>
          </span>
        )}
      </div>
      {!isGroup && controller.legacyStates.length > 0 && (
        <p role="status" className="px-2 text-xs text-muted-foreground">
          Existing groups are available to import from this menu.
        </p>
      )}
      {isGroup &&
        row.group &&
        controller.snapshots
          .get(row.environmentId)
          ?.projects.some(
            (ref) => ref.groupId === row.group?.id && controller.memberStatus(ref) !== "available",
          ) && (
          <p role="status" className="px-2 text-xs text-muted-foreground">
            Some members are offline or missing. Manage them in the group menu.
          </p>
        )}
      {!isGroup && state?.error && (
        <p role="status" className="px-2 text-xs text-error">
          {state.error}
        </p>
      )}
    </li>
  );
}

export function ProjectGroupsEditor({
  target,
  controller,
  onClose,
}: {
  target: GroupEditorTarget;
  controller: ProjectGroupsController;
  onClose: () => void;
}) {
  const [name, setName] = useState(target.group?.name ?? "");
  const state = controller.states.find((entry) => entry.environmentId === target.environmentId);
  const disabled = !state?.writable || controller.pending;
  const submit = async () => {
    if (disabled || !name.trim()) return;
    const command = target.group
      ? { type: "rename" as const, groupId: target.group.id, name }
      : {
          type: "create" as const,
          group: { id: randomUUID(), name, parentId: target.parentId ?? null },
        };
    if (await controller.mutate(target.environmentId, command)) onClose();
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !controller.pending) onClose();
      }}
    >
      <DialogPopup>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <DialogTitle>{target.group ? "Rename group" : "New group"}</DialogTitle>
          <DialogDescription>
            {target.group
              ? "Choose a name for this group."
              : "Drag projects into your group to organize them."}
          </DialogDescription>
          <div className="py-4">
            <label className="flex flex-col gap-1 text-sm">
              Name
              <Input
                autoFocus
                value={name}
                maxLength={120}
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            {controller.error && (
              <p role="alert" className="mt-2 text-sm text-error">
                {controller.error}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={controller.pending} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={disabled || !name.trim()}>
              {target.group ? "Save" : "Create group"}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
