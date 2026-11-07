import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { applyProjectGroupsCommand, emptyProjectGroups } from "./projectGroupsV2.ts";

it("imports legacy members without replacing existing scoped placements", () => {
  const local = EnvironmentId.make("local");
  const remote = EnvironmentId.make("remote");
  const projectId = ProjectId.make("shared-id");
  const threadId = ThreadId.make("shared-id");
  const state = {
    ...emptyProjectGroups,
    groups: [{ id: "current", name: "Current", parentId: null }],
    projects: [local, remote].map((environmentId) => ({
      environmentId,
      projectId,
      groupId: "current",
    })),
    threads: [local, remote].map((environmentId) => ({
      environmentId,
      threadId,
      groupId: "current",
    })),
  };
  const command = {
    type: "import" as const,
    environmentId: remote,
    rootId: "imported",
    name: "Imported",
    snapshot: {
      version: 1 as const,
      revision: 2,
      groups: [{ id: "old", name: "Old", parentId: null }],
      projects: [projectId, ProjectId.make("unassigned")].map((id) => ({
        projectId: id,
        groupId: "old",
      })),
      threads: [threadId, ThreadId.make("unassigned")].map((id) => ({
        threadId: id,
        groupId: "old",
      })),
    },
  };
  const result = applyProjectGroupsCommand(state, command);
  expect(result.groups.map((group) => group.id)).toEqual(["current", "imported", "imported:0"]);
  expect(result.projects).toEqual([
    ...state.projects,
    { environmentId: remote, projectId: ProjectId.make("unassigned"), groupId: "imported:0" },
  ]);
  expect(result.threads).toEqual([
    ...state.threads,
    { environmentId: remote, threadId: ThreadId.make("unassigned"), groupId: "imported:0" },
  ]);
  expect(applyProjectGroupsCommand(result, { ...command, rootId: "repeat" })).toEqual(result);
});
