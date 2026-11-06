import { coordinationPrompt } from "@t3tools/client-runtime/t3custom/projectGroups";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import type {
  ProjectGroup,
  ProjectGroupsSnapshot,
} from "@t3tools/contracts/t3custom/projectGroups";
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
  useComposerDraftStore
    .getState()
    .setPrompt(
      scopeThreadRef(environmentId, threadId),
      coordinationPrompt(environmentId, group, snapshot, [...projects.values()]),
    );
}
