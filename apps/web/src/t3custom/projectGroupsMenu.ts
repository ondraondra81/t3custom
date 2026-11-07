import { projectRefKey } from "@t3tools/shared/t3custom/projectGroupsV2";
import { randomUUID } from "../lib/utils";
import type { ContextMenuItem, ThreadId } from "@t3tools/contracts";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { projectGroupPaths } from "@t3tools/client-runtime/t3custom/projectGroups";
import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import { readLocalApi } from "../localApi";
import type { SidebarProjectSnapshot } from "../sidebarProjectGrouping";
import type { GroupEditorTarget } from "./ProjectGroupsControls";
import type { ProjectGroupsController } from "./projectGroupsState";
import type { ProjectGroupsRow } from "./projectGroupsTree";
import { groupRowId } from "./projectGroupsTree";
import { writeTextToClipboard } from "../hooks/useCopyToClipboard";
import { toastManager } from "../components/ui/toast";

export function projectDestinationMenu(
  controller: ProjectGroupsController,
  project: SidebarProjectSnapshot,
): ContextMenuItem[] {
  const snapshot = controller.snapshots.get(controller.ownerId!);
  if (
    !controller.enabled ||
    !snapshot ||
    project.isScratch ||
    controller.isWorkspace(project.memberProjectRefs)
  )
    return [];
  const paths = projectGroupPaths(snapshot);
  const current =
    snapshot.projects.find(
      (entry) =>
        projectRefKey(entry) ===
        projectRefKey({ environmentId: project.environmentId, projectId: project.id }),
    )?.groupId ?? null;
  const disabled =
    controller.pending ||
    !controller.states.some(
      (state) => state.environmentId === controller.ownerId && state.writable,
    );
  return [
    {
      id: "organize-project",
      label: "Move to group",
      disabled,
      children: [
        { id: "t3custom:project:", label: "Unassigned", checked: current === null },
        ...snapshot.groups.map((group) => ({
          id: `t3custom:project:${group.id}`,
          label: paths.get(group.id) ?? group.name,
          checked: current === group.id,
        })),
      ],
    },
  ];
}

export async function moveProjectFromMenu(
  controller: ProjectGroupsController,
  project: SidebarProjectSnapshot,
  action: string | null,
) {
  if (!action?.startsWith("t3custom:project:")) return false;
  const groupId = action.slice("t3custom:project:".length) || null;
  if (
    await controller.mutate(controller.ownerId!, {
      type: "assignProjects",
      groupId,
      projects: project.memberProjectRefs,
    })
  )
    controller.expand(groupRowId(controller.ownerId!, groupId));
  return true;
}

export async function showProjectGroupMenu(input: {
  row: Extract<ProjectGroupsRow, { kind: "environment" | "group" }>;
  controller: ProjectGroupsController;
  threads: readonly EnvironmentThreadShell[];
  onEdit: (target: GroupEditorTarget) => void;
  onCoordinate: (target: GroupEditorTarget, resumeThreadId?: ThreadId) => Promise<void>;
  position: { x: number; y: number };
}) {
  const { row, controller, onEdit, onCoordinate } = input;
  const api = readLocalApi();
  const snapshot = controller.snapshots.get(row.environmentId);
  if (!api || !snapshot) return;
  const writable =
    controller.states.some(
      (state) => state.environmentId === row.environmentId && state.writable,
    ) && !controller.pending;
  if (!writable) return;
  controller.clearError();
  const group = row.kind === "group" ? row.group : null;
  const target = { environmentId: row.environmentId, ...(group ? { group } : {}) };
  const actions = new Map<string, () => unknown>();
  const item = (
    label: string,
    action: () => unknown,
    extra?: Partial<ContextMenuItem>,
  ): ContextMenuItem => {
    const id = String(actions.size);
    actions.set(id, action);
    return { id, label, ...extra };
  };
  const mutate = (command: Parameters<ProjectGroupsController["mutate"]>[1]) =>
    controller.mutate(row.environmentId, command);
  const paths = projectGroupPaths(snapshot);
  const destinations = (
    action: (id: string | null) => unknown,
    current: string | null,
    root: string,
    exclude?: string,
  ): ContextMenuItem[] => [
    item(root, () => action(null), { checked: current === null, disabled: current === null }),
    ...snapshot.groups
      .filter((candidate) => {
        let cursor: typeof candidate | undefined = candidate;
        while (cursor) {
          if (cursor.id === exclude) return false;
          cursor = snapshot.groups.find((entry) => entry.id === cursor?.parentId);
        }
        return true;
      })
      .map((candidate) =>
        item(paths.get(candidate.id) ?? candidate.name, () => action(candidate.id), {
          checked: current === candidate.id,
          disabled: current === candidate.id,
        }),
      ),
  ];
  const items: ContextMenuItem[] = group
    ? [
        item("New coordination thread", () => onCoordinate(target)),
        item("New subgroup…", () =>
          onEdit({ environmentId: row.environmentId, parentId: group.id }),
        ),
        item("Rename…", () => onEdit(target), { separatorBefore: true }),
        {
          id: "move",
          label: "Move to",
          children: destinations(
            (parentId) => mutate({ type: "move", groupId: group.id, parentId, beforeId: null }),
            group.parentId,
            "Top level",
            group.id,
          ),
        },
      ]
    : [item("New group…", () => onEdit(target))];
  if (!group) {
    for (const legacy of controller.legacyStates) {
      if (!legacy.snapshot) continue;
      const source = legacy.snapshot;
      items.push(
        item(
          `Import existing groups from ${controller.environmentLabel(legacy.environmentId)}…`,
          async () => {
            if (source.threads.some((thread) => thread.pending)) {
              toastManager.add({
                type: "error",
                title: "Finish the earlier coordination setup first",
                description:
                  "Open this environment in the older T3 Custom client. In the affected group's Coordination threads menu, retry setup or cancel the pending setup, then import again here.",
              });
              return;
            }
            const confirmed = await settlePromise(() =>
              api.dialogs.confirm(
                `Copy ${source.groups.length} groups into this organizer? Existing assignments in this organizer take precedence for projects and coordination threads. Use this organizer on your other devices too.`,
                {},
              ),
            );
            if (confirmed._tag === "Success" && confirmed.value)
              await mutate({
                type: "import",
                environmentId: legacy.environmentId,
                rootId: randomUUID(),
                name: `Imported from ${controller.environmentLabel(legacy.environmentId)}`,
                snapshot: source,
              });
          },
        ),
      );
    }
  }
  if (group) {
    const members = snapshot.projects.filter((entry) => entry.groupId === group.id);
    if (members.length)
      items.push({
        id: "members",
        label: "Members",
        children: members.map((ref) => ({
          id: `member:${projectRefKey(ref)}`,
          label: `${controller.memberLabel(ref)} · ${controller.environmentLabel(ref.environmentId)} (${controller.memberStatus(ref)})`,
          children: [
            item("Remove from group", () =>
              mutate({ type: "assignProjects", projects: [ref], groupId: null }),
            ),
          ],
        })),
      });
    const workspace = snapshot.workspaces.find((entry) => entry.groupId === group.id);
    if (workspace)
      items.push(
        item("Copy coordination folder path", async () => {
          const result = await settlePromise(() =>
            writeTextToClipboard(workspace.workspaceRoot, "coordination folder path"),
          );
          toastManager.add(
            result._tag === "Success"
              ? { type: "success", title: "Coordination folder path copied" }
              : { type: "error", title: "Could not copy the coordination folder path" },
          );
        }),
      );
    const siblings = snapshot.groups.filter((entry) => entry.parentId === group.parentId);
    const index = siblings.findIndex((entry) => entry.id === group.id);
    items.push(
      item(
        "Move up",
        () =>
          mutate({
            type: "move",
            groupId: group.id,
            parentId: group.parentId,
            beforeId: siblings[index - 1]!.id,
          }),
        { disabled: index === 0 },
      ),
      item(
        "Move down",
        () =>
          mutate({
            type: "move",
            groupId: group.id,
            parentId: group.parentId,
            beforeId: siblings[index + 2]?.id ?? null,
          }),
        { disabled: index === siblings.length - 1 },
      ),
    );
    const bindings = snapshot.threads.filter((binding) => binding.groupId === group.id);
    if (bindings.length)
      items.push({
        id: "threads",
        label: "Coordination threads",
        children: bindings.map((binding) => ({
          id: `thread:${binding.threadId}`,
          label:
            input.threads.find(
              (thread) =>
                thread.environmentId === binding.environmentId && thread.id === binding.threadId,
            )?.title ??
            (binding.pending ? "Pending coordination thread" : "Unavailable coordination thread"),
          children: binding.pending
            ? [
                item("Retry setup", () => onCoordinate(target, binding.threadId)),
                item("Cancel pending setup", () =>
                  mutate({
                    type: "assignThread",
                    environmentId: binding.environmentId,
                    threadId: binding.threadId,
                    groupId: null,
                  }),
                ),
              ]
            : destinations(
                (groupId) =>
                  mutate({
                    type: "assignThread",
                    environmentId: binding.environmentId,
                    threadId: binding.threadId,
                    groupId,
                  }),
                binding.groupId,
                "No group (keep thread)",
              ),
        })),
      });
    items.push(
      item(
        "Remove group…",
        async () => {
          const confirmed = await settlePromise(() =>
            api.dialogs.confirm(
              `Remove “${group.name}”? Projects, subgroups and threads move to its parent. The coordination folder and AGENTS.md are kept; its project remains accessible in Unassigned. Nothing is deleted.`,
              { variant: "destructive" },
            ),
          );
          if (confirmed._tag === "Success" && confirmed.value)
            await mutate({ type: "remove", groupId: group.id });
        },
        { destructive: true, separatorBefore: true },
      ),
    );
  }
  const clicked = await settlePromise(() => api.contextMenu.show(items, input.position));
  if (clicked._tag === "Success" && clicked.value !== null) await actions.get(clicked.value)?.();
}
