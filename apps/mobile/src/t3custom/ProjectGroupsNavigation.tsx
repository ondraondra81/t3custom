import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import {
  projectGroupPaths,
  coordinationPrompt,
  groupDescendants,
} from "@t3tools/client-runtime/t3custom/projectGroups";
import type { ProjectGroup } from "@t3tools/contracts/t3custom/projectGroups";
import { randomUUID } from "expo-crypto";
import { useState, type ReactNode } from "react";
import { FlatList, Pressable, View, type FlatListProps } from "react-native";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { NativeScrollView } from "../native/NativeScrollViewMarker";
import { AppText } from "../components/ui/AppText";
import { Button } from "../components/ui/Button";
import { IconButton } from "../components/ui/IconButton";
import { Menu } from "../components/ui/Menu";
import * as Dialog from "../components/ui/Dialog";
import { useNavigationThreadShells, useProjects, useServerConfigs } from "../state/entities";
import { useWorkspaceEnvironments } from "../state/workspace";
import {
  getComposerDraftSnapshot,
  setComposerDraftText,
  waitForComposerDraftsLoaded,
} from "../state/use-composer-drafts";
import { scopedThreadKey } from "../lib/scopedEntities";
import { useSelectWorkspaceDetail } from "../features/layout/workspace/useSelectWorkspaceDetail";
import { mobileGroupRows, type GroupTreeRow } from "./projectGroupsTree";
import { useProjectGroups } from "./useProjectGroups";

export function useProjectGroupEnvironments(selectedEnvironmentId: EnvironmentId | null) {
  const configs = useServerConfigs();
  return useWorkspaceEnvironments().filter(
    (environment) =>
      (selectedEnvironmentId === null || environment.environmentId === selectedEnvironmentId) &&
      configs.get(environment.environmentId)?.environment.capabilities.t3customProjectGroups ===
        true,
  );
}

type NavigationScrollProps = Pick<
  FlatListProps<GroupTreeRow>,
  "renderScrollComponent" | "contentContainerStyle"
>;

export function ProjectGroupsNavigation(props: {
  environments: ReturnType<typeof useProjectGroupEnvironments>;
  onShowRecent: () => void;
  onSelectThread: (thread: EnvironmentThreadShell) => void;
  pendingCount: number;
  selectedThreadKey: string | null;
  scrollProps?: NavigationScrollProps | undefined;
}) {
  const [selected, setSelected] = useState<EnvironmentId | null>(null);
  const environment =
    props.environments.find((entry) => entry.environmentId === selected) ?? props.environments[0];
  const threads = useNavigationThreadShells();
  const selectDetail = useSelectWorkspaceDetail();
  if (!environment) return null;
  const openThread = (environmentId: EnvironmentId, threadId: ThreadId) => {
    const thread = threads.find(
      (entry) => entry.environmentId === environmentId && entry.id === threadId,
    );
    if (thread) props.onSelectThread(thread);
    else selectDetail({ name: "Thread", params: { environmentId, threadId } });
  };
  return (
    <ProjectGroupsTree
      key={environment.environmentId}
      environmentId={environment.environmentId}
      onOpenThread={openThread}
      scrollProps={props.scrollProps}
      selectedThreadKey={props.selectedThreadKey}
      header={
        <View className="flex-row flex-wrap items-center justify-between px-4 py-2">
          {props.environments.length > 1 ? (
            <Menu
              actions={props.environments.map((entry) => ({
                id: entry.environmentId,
                title: entry.environmentLabel,
                state: entry.environmentId === environment.environmentId ? "on" : "off",
              }))}
              onPressAction={({ nativeEvent }) => {
                const entry = props.environments.find(
                  (item) => item.environmentId === nativeEvent.event,
                );
                if (entry) setSelected(entry.environmentId);
              }}
            >
              <Button
                label={environment.environmentLabel}
                tone="secondary"
                size="compact"
                onPress={() => {}}
              />
            </Menu>
          ) : (
            <AppText className="font-t3-medium text-foreground">
              {environment.environmentLabel}
            </AppText>
          )}
          <Button
            label={
              props.pendingCount > 0
                ? `Recent chats (${props.pendingCount} pending)`
                : "Recent chats"
            }
            tone="text"
            size="compact"
            onPress={props.onShowRecent}
          />
        </View>
      }
    />
  );
}

function ProjectGroupsTree(props: {
  environmentId: EnvironmentId;
  onOpenThread: (environmentId: EnvironmentId, threadId: ThreadId) => void;
  header: ReactNode;
  selectedThreadKey: string | null;
  scrollProps?: NavigationScrollProps | undefined;
}) {
  const controller = useProjectGroups(props.environmentId);
  const projects = useProjects();
  const threads = useNavigationThreadShells();
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [expandedProjects, setExpandedProjects] = useState<ReadonlySet<string>>(new Set());
  const { snapshot, writable, pending } = controller;
  const disabled = !writable || pending;
  const toggle = (current: ReadonlySet<string>, id: string) => {
    const next = new Set(current);
    if (!next.delete(id)) next.add(id);
    return next;
  };
  const nameGroup = (parentId: string | null, group?: ProjectGroup) => {
    Dialog.prompt({
      title: group ? "Rename group" : "New group",
      initialValue: group?.name ?? "",
      confirmText: group ? "Rename" : "Create",
      onConfirm: (value) => {
        const name = value.trim();
        if (!name || name.length > 120) {
          Dialog.alert("Group name", "Enter between 1 and 120 characters.");
          return;
        }
        void controller.mutate(
          group
            ? { type: "rename", groupId: group.id, name }
            : { type: "create", group: { id: randomUUID(), name, parentId } },
        );
      },
    });
  };
  const coordinate = async (group: ProjectGroup, resumeThreadId?: ThreadId) => {
    const threadId = await controller.coordinate(group.id, resumeThreadId);
    if (!threadId || !snapshot) return;
    await waitForComposerDraftsLoaded();
    const key = scopedThreadKey(props.environmentId, threadId);
    const draft = getComposerDraftSnapshot(key);
    if (!draft.text && draft.attachments.length === 0 && !draft.context) {
      setComposerDraftText(key, coordinationPrompt(props.environmentId, group, snapshot, projects));
    }
    props.onOpenThread(props.environmentId, threadId);
  };
  const paths = snapshot ? projectGroupPaths(snapshot) : new Map<string, string>();
  const destinationActions = (exclude: ReadonlySet<string>) => [
    { id: "move:root", title: "Top level", attributes: { disabled } },
    ...[...paths]
      .filter(([id]) => !exclude.has(id))
      .map(([id, title]) => ({ id: `move:group:${id}`, title, attributes: { disabled } })),
  ];
  const rows = snapshot
    ? mobileGroupRows({
        environmentId: props.environmentId,
        snapshot,
        projects,
        threads,
        collapsed,
        expandedProjects,
      })
    : [];
  const renderRow = ({ item }: { item: GroupTreeRow }) => {
    const label =
      item.kind === "group"
        ? item.group.name
        : item.kind === "project"
          ? item.project.title
          : item.kind === "pending"
            ? "Retry coordination setup"
            : item.thread.title;
    const onPress = () => {
      switch (item.kind) {
        case "group":
          setCollapsed((value) => toggle(value, item.group.id));
          break;
        case "project":
          setExpandedProjects((value) => toggle(value, item.project.id));
          break;
        case "thread":
          props.onOpenThread(props.environmentId, item.thread.id);
          break;
        case "pending": {
          const group = snapshot?.groups.find((entry) => entry.id === item.entry.groupId);
          if (group) void coordinate(group, item.entry.threadId);
        }
      }
    };
    const siblings =
      item.kind === "group"
        ? (snapshot?.groups.filter((group) => group.parentId === item.group.parentId) ?? [])
        : [];
    const siblingIndex =
      item.kind === "group" ? siblings.findIndex((group) => group.id === item.group.id) : -1;
    const canAssignThread =
      item.kind === "thread" &&
      projects.some(
        (project) =>
          project.environmentId === props.environmentId &&
          project.id === item.thread.projectId &&
          project.isScratch,
      );
    const actions =
      item.kind === "group"
        ? [
            {
              id: "coordinate",
              title: "New coordination thread",
              attributes: { disabled: !controller.canCoordinate || pending },
            },
            { id: "create", title: "New subgroup", attributes: { disabled } },
            { id: "rename", title: "Rename", attributes: { disabled } },
            { id: "up", title: "Move up", attributes: { disabled: disabled || siblingIndex <= 0 } },
            {
              id: "down",
              title: "Move down",
              attributes: { disabled: disabled || siblingIndex >= siblings.length - 1 },
            },
            {
              id: "move",
              title: "Move to",
              subactions: destinationActions(
                snapshot ? groupDescendants(snapshot, item.group.id) : new Set(),
              ),
            },
            { id: "remove", title: "Remove group", attributes: { disabled, destructive: true } },
          ]
        : (item.kind === "project" && !item.project.isScratch) || canAssignThread
          ? [{ id: "move", title: "Move to", subactions: destinationActions(new Set()) }]
          : item.kind === "pending"
            ? [{ id: "cancel", title: "Cancel setup", attributes: { disabled, destructive: true } }]
            : [];
    const onAction = (id: string) => {
      if (item.kind === "pending" && id === "cancel") {
        Dialog.confirm({
          title: "Cancel coordination setup?",
          message:
            "Removes the pending setup from this group. Any created thread stays in Scratch.",
          confirmText: "Cancel setup",
          destructive: true,
          onConfirm: () => {
            void controller.mutate({
              type: "assignThread",
              threadId: item.entry.threadId,
              groupId: null,
            });
          },
        });
      }
      if (item.kind === "group") {
        if (
          (id === "up" && siblingIndex > 0) ||
          (id === "down" && siblingIndex < siblings.length - 1)
        ) {
          void controller.mutate({
            type: "move",
            groupId: item.group.id,
            parentId: item.group.parentId,
            beforeId:
              id === "up"
                ? siblings[siblingIndex - 1]!.id
                : (siblings[siblingIndex + 2]?.id ?? null),
          });
        }
        if (id === "create") nameGroup(item.group.id);
        if (id === "rename") nameGroup(item.group.parentId, item.group);
        if (id === "coordinate") void coordinate(item.group);
        if (id === "remove")
          Dialog.confirm({
            title: `Remove ${item.group.name}?`,
            message:
              "Projects, subgroups and coordination threads move up one level. No project or thread is deleted.",
            confirmText: "Remove group",
            destructive: true,
            onConfirm: () => {
              void controller.mutate({ type: "remove", groupId: item.group.id });
            },
          });
      }
      if (id === "move:root" || id.startsWith("move:group:")) {
        const parentId = id === "move:root" ? null : id.slice("move:group:".length);
        if (item.kind === "group")
          void controller.mutate({
            type: "move",
            groupId: item.group.id,
            parentId,
            beforeId: null,
          });
        if (item.kind === "thread" && canAssignThread)
          void controller.mutate({
            type: "assignThread",
            threadId: item.thread.id,
            groupId: parentId,
          });
        if (item.kind === "project")
          void controller.mutate({
            type: "assignProjects",
            projectIds: [item.project.id],
            groupId: parentId,
          });
      }
    };
    return (
      <View
        className="flex-row items-center pr-2"
        style={{ paddingLeft: 16 + Math.min(item.depth, 8) * 16 }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={label}
          accessibilityState={
            item.kind === "group" || item.kind === "project"
              ? { expanded: item.expanded }
              : {
                  disabled: item.kind === "pending" && (!controller.canCoordinate || pending),
                  selected:
                    item.kind === "thread" &&
                    scopedThreadKey(props.environmentId, item.thread.id) ===
                      props.selectedThreadKey,
                }
          }
          disabled={item.kind === "pending" && (!controller.canCoordinate || pending)}
          onPress={onPress}
          className="min-h-12 flex-1 flex-row items-center gap-2 py-2"
        >
          <AppText className="text-foreground-muted">
            {item.kind === "group" || item.kind === "project"
              ? item.expanded
                ? "▾"
                : "▸"
              : item.kind === "pending"
                ? "↻"
                : item.coordination
                  ? "◇"
                  : "·"}
          </AppText>
          <AppText className="flex-1 text-foreground" numberOfLines={2}>
            {label}
          </AppText>
        </Pressable>
        {actions.length > 0 ? (
          <Menu actions={actions} onPressAction={({ nativeEvent }) => onAction(nativeEvent.event)}>
            <IconButton icon="ellipsis" accessibilityLabel={`Actions for ${label}`} />
          </Menu>
        ) : null}
      </View>
    );
  };
  return (
    <FlatList
      {...props.scrollProps}
      renderScrollComponent={props.scrollProps?.renderScrollComponent ?? NativeScrollView}
      style={{ flex: 1 }}
      contentInsetAdjustmentBehavior="automatic"
      automaticallyAdjustsScrollIndicatorInsets
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
      ListHeaderComponent={
        <>
          {props.header}
          <View className="px-4 pb-2">
            <Button
              label="New group"
              size="compact"
              tone="text"
              disabled={disabled}
              onPress={() => nameGroup(null)}
            />
          </View>
          {controller.error ? (
            <View className="px-4 py-2">
              <AppText className="text-danger-foreground">{controller.error}</AppText>
              <Button label="Retry" tone="text" onPress={controller.refresh} />
            </View>
          ) : null}
          {snapshot && !writable ? (
            <AppText className="px-4 py-2 text-foreground-muted">
              Groups are read-only while disconnected or without editing permission.
            </AppText>
          ) : null}
        </>
      }
      data={rows}
      keyExtractor={(item) => item.key}
      renderItem={renderRow}
      ListEmptyComponent={
        <AppText className="px-4 py-4 text-foreground-muted">
          {snapshot
            ? "Create a group, then use a project's menu to move it into the group."
            : "Loading groups…"}
        </AppText>
      }
    />
  );
}
