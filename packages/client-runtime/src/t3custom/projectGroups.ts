import type { EnvironmentProject } from "../state/models.ts";
import { type EnvironmentId, WS_METHODS } from "@t3tools/contracts";
import { type ProjectGroupsSnapshot } from "@t3tools/contracts/t3custom/projectGroups";
import type { Atom } from "effect/reactivity";
import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "../state/runtime.ts";

export function createProjectGroupsAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    coordinate: createEnvironmentRpcCommand(runtime, {
      label: "t3custom:groups:coordinate",
      tag: WS_METHODS.t3customProjectGroupsCoordinate,
    }),
    state: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "t3custom:groups",
      tag: WS_METHODS.t3customProjectGroupsSubscribe,
    }),
    mutate: createEnvironmentRpcCommand(runtime, {
      label: "t3custom:groups:mutate",
      tag: WS_METHODS.t3customProjectGroupsMutate,
    }),
  };
}

export function projectGroupPaths(snapshot: ProjectGroupsSnapshot): ReadonlyMap<string, string> {
  const names = new Map<string, string>();
  const byId = new Map(snapshot.groups.map((group) => [group.id, group]));
  for (const group of snapshot.groups) {
    const parts = [group.name];
    const visited = new Set([group.id]);
    let parent = group.parentId;
    while (parent !== null && !visited.has(parent)) {
      visited.add(parent);
      const entry = byId.get(parent);
      if (!entry) break;
      parts.unshift(entry.name);
      parent = entry.parentId;
    }
    names.set(group.id, parts.join(" / "));
  }
  return names;
}

export function groupDescendants(snapshot: ProjectGroupsSnapshot, groupId: string) {
  const ids = new Set([groupId]);
  const pending = [groupId];
  while (pending.length > 0) {
    const parentId = pending.pop();
    for (const group of snapshot.groups) {
      if (group.parentId === parentId && !ids.has(group.id)) {
        ids.add(group.id);
        pending.push(group.id);
      }
    }
  }
  return ids;
}

export function coordinationPrompt(
  environmentId: EnvironmentId,
  group: ProjectGroupsSnapshot["groups"][number],
  snapshot: ProjectGroupsSnapshot,
  projects: readonly EnvironmentProject[],
) {
  const ids = groupDescendants(snapshot, group.id);
  const byId = new Map(
    projects.filter((p) => p.environmentId === environmentId).map((p) => [p.id, p]),
  );
  const members = snapshot.projects
    .filter((p) => ids.has(p.groupId))
    .map((entry) => {
      const project = byId.get(entry.projectId);
      return project
        ? `- ${project.title}: ${project.workspaceRoot} (project ${entry.projectId})`
        : `- Unavailable project ${entry.projectId}`;
    });
  return `Coordinate development across the ${group.name} group.\nEnvironment: ${environmentId}; group membership revision: ${snapshot.revision}.\nProjects:\n${members.join("\n")}\n\nStart with a plan and identify dependencies between repositories. This conversation has its own workspace; group membership does not change its working directory.`;
}
