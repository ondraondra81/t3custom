import { groupCoordinationPrompt } from "@t3tools/shared/t3custom/groupCoordination";
import type { ProjectGroup } from "@t3tools/contracts/t3custom/projectGroups";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import type { ProjectGroupsSnapshot } from "@t3tools/contracts/t3custom/projectGroupsV2";
import type { Project } from "../types";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  useComposerDraftStore,
  resolveComposerDraftKey,
  composerDraftHasUserContent,
} from "../composerDraftStore";

export function seedCoordinationPrompt(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  group: ProjectGroup,
  snapshot: ProjectGroupsSnapshot | undefined,
  projects: ReadonlyMap<string, Project>,
) {
  if (!snapshot) return;
  const ref = scopeThreadRef(environmentId, threadId);
  const store = useComposerDraftStore.getState();
  const draftKey = resolveComposerDraftKey(store, ref);
  if (draftKey && composerDraftHasUserContent(store.draftsByThreadKey[draftKey])) return;
  const descendants = new Set([group.id]);
  const pending = [group.id];
  while (pending.length > 0) {
    const parent = pending.pop();
    for (const child of snapshot.groups) {
      if (child.parentId === parent && !descendants.has(child.id)) {
        descendants.add(child.id);
        pending.push(child.id);
      }
    }
  }
  const members = snapshot.projects
    .filter((entry) => descendants.has(entry.groupId))
    .map((entry) => {
      const project = projects.get(`${entry.environmentId}:${entry.projectId}`);
      return {
        environmentId: entry.environmentId,
        projectId: entry.projectId,
        title: project?.title ?? "Unavailable project",
        workspaceRoot: project?.workspaceRoot ?? null,
      };
    });
  useComposerDraftStore.getState().setPrompt(
    scopeThreadRef(environmentId, threadId),
    groupCoordinationPrompt({
      name: group.name,
      environmentId,
      revision: snapshot.revision,
      members,
    }),
  );
}
