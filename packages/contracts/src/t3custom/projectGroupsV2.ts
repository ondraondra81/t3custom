import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import { EnvironmentId, NonNegativeInt, ProjectId, ThreadId } from "../baseSchemas.ts";
import { ScopedProjectRef, ScopedThreadRef } from "../environment.ts";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  EnvironmentAuthorizationError,
} from "../auth.ts";
import {
  ProjectGroup,
  ProjectGroupsCommand as LegacyCommand,
  ProjectGroupsCoordinateInput,
  ProjectGroupsError,
  ProjectGroupsSnapshot as LegacySnapshot,
} from "./projectGroups.ts";

export const ProjectGroupsSnapshot = Schema.Struct({
  version: Schema.Literal(2),
  revision: NonNegativeInt,
  groups: Schema.Array(ProjectGroup).check(Schema.isMaxLength(2000)),
  projects: Schema.Array(
    Schema.Struct({ ...ScopedProjectRef.fields, groupId: ProjectGroup.fields.id }),
  ),
  threads: Schema.Array(
    Schema.Struct({
      ...ScopedThreadRef.fields,
      groupId: ProjectGroup.fields.id,
      pending: Schema.optionalKey(Schema.Boolean),
    }),
  ),
  workspaces: Schema.Array(
    Schema.Struct({
      groupId: ProjectGroup.fields.id,
      projectId: ProjectId,
      workspaceRoot: Schema.String,
    }),
  ),
  imports: Schema.Array(
    Schema.Struct({ environmentId: EnvironmentId, rootId: ProjectGroup.fields.id }),
  ),
});
export type ProjectGroupsSnapshot = typeof ProjectGroupsSnapshot.Type;

export const ProjectGroupsCommand = Schema.Union([
  LegacyCommand.members[0],
  LegacyCommand.members[1],
  LegacyCommand.members[2],
  LegacyCommand.members[3],
  Schema.Struct({
    type: Schema.Literal("assignProjects"),
    projects: Schema.Array(ScopedProjectRef).check(Schema.isMaxLength(2000)),
    groupId: ProjectGroup.fields.parentId,
  }),
  Schema.Struct({
    type: Schema.Literal("assignThread"),
    ...ScopedThreadRef.fields,
    groupId: ProjectGroup.fields.parentId,
  }),
  Schema.Struct({
    type: Schema.Literal("import"),
    environmentId: EnvironmentId,
    rootId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(100)),
    name: ProjectGroup.fields.name,
    snapshot: LegacySnapshot,
  }),
]);
export type ProjectGroupsCommand = typeof ProjectGroupsCommand.Type;
export const ProjectGroupsMutation = Schema.Struct({
  expectedRevision: NonNegativeInt,
  mutationId: ProjectGroup.fields.id,
  command: ProjectGroupsCommand,
});
export type ProjectGroupsMutation = typeof ProjectGroupsMutation.Type;

export class ProjectGroupWorkspaceError extends Schema.TaggedError<ProjectGroupWorkspaceError>()(
  "ProjectGroupWorkspaceError",
  {
    operation: Schema.Literals([
      "resolve-directory",
      "create-directory",
      "write-instructions",
      "create-project",
      "rename-project",
    ]),
    cause: Schema.Defect(),
  },
) {
  override get message() {
    return "Could not prepare the group's coordination folder. Check the server log, then create the coordination thread again.";
  }
}

export const PROJECT_GROUPS_V2_METHODS = {
  t3customProjectGroupsV2Coordinate: "t3custom.groups.v2.coordinate",
  t3customProjectGroupsV2Snapshot: "t3custom.groups.v2.snapshot",
  t3customProjectGroupsV2Subscribe: "t3custom.groups.v2.subscribe",
  t3customProjectGroupsV2Mutate: "t3custom.groups.v2.mutate",
} as const;
const error = Schema.Union([
  ProjectGroupsError,
  ProjectGroupWorkspaceError,
  EnvironmentAuthorizationError,
]);
export const PROJECT_GROUPS_V2_RPCS = [
  Rpc.make(PROJECT_GROUPS_V2_METHODS.t3customProjectGroupsV2Coordinate, {
    payload: ProjectGroupsCoordinateInput,
    success: Schema.Struct({ threadId: ThreadId }),
    error,
  }),
  Rpc.make(PROJECT_GROUPS_V2_METHODS.t3customProjectGroupsV2Snapshot, {
    payload: Schema.Struct({}),
    success: ProjectGroupsSnapshot,
    error,
  }),
  Rpc.make(PROJECT_GROUPS_V2_METHODS.t3customProjectGroupsV2Subscribe, {
    payload: Schema.Struct({}),
    success: ProjectGroupsSnapshot,
    error,
    stream: true,
  }),
  Rpc.make(PROJECT_GROUPS_V2_METHODS.t3customProjectGroupsV2Mutate, {
    payload: ProjectGroupsMutation,
    success: ProjectGroupsSnapshot,
    error,
  }),
] as const;
export const PROJECT_GROUPS_V2_SCOPES = {
  [PROJECT_GROUPS_V2_METHODS.t3customProjectGroupsV2Coordinate]: AuthOrchestrationOperateScope,
  [PROJECT_GROUPS_V2_METHODS.t3customProjectGroupsV2Snapshot]: AuthOrchestrationReadScope,
  [PROJECT_GROUPS_V2_METHODS.t3customProjectGroupsV2Subscribe]: AuthOrchestrationReadScope,
  [PROJECT_GROUPS_V2_METHODS.t3customProjectGroupsV2Mutate]: AuthOrchestrationOperateScope,
} as const;

export const isGroupWorkspaceProject = (projectId: string) =>
  projectId.startsWith("t3custom-group-");

export const PROJECT_GROUPS_V2_AGGREGATES = {
  [PROJECT_GROUPS_V2_METHODS.t3customProjectGroupsV2Coordinate]: "t3custom.groups",
  [PROJECT_GROUPS_V2_METHODS.t3customProjectGroupsV2Snapshot]: "t3custom.groups",
  [PROJECT_GROUPS_V2_METHODS.t3customProjectGroupsV2Subscribe]: "t3custom.groups",
  [PROJECT_GROUPS_V2_METHODS.t3customProjectGroupsV2Mutate]: "t3custom.groups",
} as const;
