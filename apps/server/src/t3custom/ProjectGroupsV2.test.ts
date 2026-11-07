import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  CommandId,
  EnvironmentId,
  EventId,
  type Project,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as DateTime from "effect/DateTime";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as GroupWorkspaces from "./GroupWorkspaces.ts";
import * as LegacyGroups from "./ProjectGroups.ts";
import * as ProjectGroups from "./ProjectGroupsV2.ts";

const owner = EnvironmentId.make("organizer");
const external = Layer.mergeAll(
  Layer.mock(ServerEnvironment.ServerEnvironmentIdentity)({
    getEnvironmentId: Effect.succeed(owner),
  }),
  Layer.mock(ProjectStore.ProjectStoreV2)({ get: () => Effect.succeedNone }),
  Layer.mock(ProjectionStore.ProjectionStoreV2)({ getThreadShell: () => Effect.succeed(null) }),
  Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
    namedProjectsRoot: "/test",
    isScratchProject: () => Effect.succeed(false),
  }),
  Layer.unwrap(
    Effect.sync(() => {
      const projects = new Map<string, Project>();
      return Layer.mock(ProjectService.ProjectService)({
        update: (input) =>
          Effect.sync(() => {
            const current = [...projects.values()].find(
              (project) => project.id === input.projectId,
            )!;
            const project = { ...current, title: input.title ?? current.title };
            projects.set(project.workspaceRoot, project);
            return project;
          }),
        bootstrap: (input) =>
          Effect.sync(() => {
            const existing = projects.get(input.workspaceRoot);
            if (existing) return { project: existing, created: false };
            const project: Project = {
              id: input.projectId,
              title: input.title,
              workspaceRoot: input.workspaceRoot,
              defaultModelSelection: null,
              scripts: [],
              createdAt: "2026-01-01T00:00:00Z",
              updatedAt: "2026-01-01T00:00:00Z",
              deletedAt: null,
            };
            projects.set(input.workspaceRoot, project);
            return { project, created: true };
          }),
      });
    }),
  ),
  Layer.unwrap(
    Effect.sync(() => {
      let interrupted = true;
      return Layer.mock(ThreadLaunchService.ThreadLaunchService)({
        launch: (input) =>
          Effect.gen(function* () {
            if (interrupted) {
              interrupted = false;
              return yield* new ThreadLaunchService.ThreadLaunchError({
                operation: "create-thread",
                commandId: input.commandId,
                projectId: input.projectId,
                cause: "interrupted",
              });
            }
            assert.deepEqual(input.workspaceStrategy, { type: "root" });
            const threadId = input.threadId!;
            const now = DateTime.makeUnsafe("2026-01-01T00:00:00Z");
            return {
              threadId,
              resumed: false,
              projection: ProjectionStore.emptyProjection({
                type: "thread.created",
                id: EventId.make(`created-${threadId}`),
                threadId,
                occurredAt: now,
                payload: {
                  id: threadId,
                  projectId: input.projectId,
                  title: input.title!,
                  providerInstanceId: input.modelSelection.instanceId,
                  modelSelection: input.modelSelection,
                  runtimeMode: input.runtimeMode,
                  interactionMode: input.interactionMode,
                  createdBy: "user",
                  creationSource: "web",
                  branch: null,
                  worktreePath: null,
                  activeProviderThreadId: null,
                  lineage: {
                    parentThreadId: null,
                    relationshipToParent: null,
                    rootThreadId: threadId,
                  },
                  forkedFrom: null,
                  createdAt: now,
                  updatedAt: now,
                  archivedAt: null,
                  settledOverride: null,
                  settledAt: null,
                  lastVisitedAt: null,
                  deletedAt: null,
                },
              }),
            };
          }),
      });
    }),
  ),
);
const services = ProjectGroups.layer.pipe(
  Layer.provideMerge(LegacyGroups.layer),
  Layer.provideMerge(GroupWorkspaces.layer),
  Layer.provide(external),
);
const setup = () =>
  Layer.fresh(ServerConfig.layerTest(process.cwd(), { prefix: "t3custom-groups-v2-" }));
const create = (id: string, revision: number) => ({
  expectedRevision: revision,
  mutationId: `create-${id}`,
  command: { type: "create" as const, group: { id, name: id, parentId: null } },
});

it.layer(Layer.merge(NodeServices.layer, NodeCrypto.layer))("global project groups", (it) => {
  it.effect(
    "persists scoped memberships and receipts without conflating identical IDs on other hosts",
    () =>
      Effect.gen(function* () {
        const service = yield* ProjectGroups.ProjectGroupsV2;
        yield* service.mutate(create("a", 0));
        yield* service.mutate(create("b", 1));
        const mac = { environmentId: EnvironmentId.make("mac"), projectId: ProjectId.make("repo") };
        const mf1 = { environmentId: EnvironmentId.make("mf1"), projectId: ProjectId.make("repo") };
        const assignment = {
          expectedRevision: 2,
          mutationId: "assign",
          command: { type: "assignProjects" as const, projects: [mac, mf1], groupId: "a" },
        };
        yield* service.mutate(assignment);
        yield* service.mutate({
          expectedRevision: 3,
          mutationId: "move",
          command: { type: "assignProjects", projects: [mf1], groupId: "b" },
        });
        assert.deepEqual((yield* service.mutate(assignment)).projects, [
          { ...mac, groupId: "a" },
          { ...mf1, groupId: "b" },
        ]);
        assert.equal(
          (yield* service.mutate(create("stale", 1)).pipe(Effect.flip)).reason,
          "conflict",
        );
        const restored = yield* Effect.gen(function* () {
          return yield* (yield* ProjectGroups.ProjectGroupsV2).snapshot;
        }).pipe(Effect.provide(Layer.fresh(services)));
        assert.deepEqual(restored, yield* service.snapshot);
      }).pipe(Effect.provide(services.pipe(Layer.provideMerge(setup())))),
  );

  it.effect(
    "keeps one workspace through rename and launch retries without overwriting AGENTS.md",
    () =>
      Effect.gen(function* () {
        const service = yield* ProjectGroups.ProjectGroupsV2;
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        yield* service.mutate(create("../group", 0));
        const threadId = ThreadId.make("first");
        yield* service
          .coordinate({
            type: "start",
            groupId: "../group",
            expectedRevision: 1,
            threadId,
            commandId: CommandId.make("start"),
            modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "test" },
            runtimeMode: "full-access",
          })
          .pipe(Effect.flip);
        const first = (yield* service.snapshot).workspaces[0]!;
        const config = yield* ServerConfig.ServerConfig;
        assert.equal(path.dirname(first.workspaceRoot), path.join(config.baseDir, "groups"));
        yield* fs.writeFileString(
          path.join(first.workspaceRoot, "AGENTS.md"),
          "User instructions\n",
        );
        yield* service.mutate({
          expectedRevision: 2,
          mutationId: "rename",
          command: { type: "rename", groupId: "../group", name: "Renamed" },
        });
        const workspace = yield* (yield* GroupWorkspaces.GroupWorkspaces).ensure({
          id: "../group",
          name: "Renamed",
          parentId: null,
        });
        assert.equal(workspace.workspaceRoot, first.workspaceRoot);
        assert.equal(
          yield* fs.readFileString(path.join(first.workspaceRoot, "AGENTS.md")),
          "User instructions\n",
        );
        assert.deepEqual(yield* service.coordinate({ type: "resume", threadId }), { threadId });
        assert.equal((yield* service.snapshot).threads.length, 1);
        assert.equal((yield* service.snapshot).threads[0]!.pending, false);
        yield* service.coordinate({
          type: "start",
          groupId: "../group",
          expectedRevision: 4,
          threadId: ThreadId.make("second"),
          commandId: CommandId.make("second"),
          modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "test" },
          runtimeMode: "full-access",
        });
        assert.deepEqual((yield* service.snapshot).workspaces, [first]);
        assert.equal(
          (yield* service
            .mutate({
              expectedRevision: 6,
              mutationId: "recursive",
              command: {
                type: "assignProjects",
                projects: [{ environmentId: owner, projectId: first.projectId }],
                groupId: "../group",
              },
            })
            .pipe(Effect.flip)).reason,
          "missing-reference",
        );
        yield* service.mutate({
          expectedRevision: 6,
          mutationId: "remove",
          command: { type: "remove", groupId: "../group" },
        });
        assert.equal((yield* service.snapshot).workspaces.length, 1);
        assert.equal(
          yield* fs.readFileString(path.join(first.workspaceRoot, "AGENTS.md")),
          "User instructions\n",
        );
        const removed = yield* service.coordinate({ type: "resume", threadId }).pipe(Effect.flip);
        assert.isTrue(
          removed._tag === "ProjectGroupsError" && removed.reason === "missing-reference",
        );
      }).pipe(Effect.provide(services.pipe(Layer.provideMerge(setup())))),
  );

  it.effect(
    "imports legacy groups once, validates first, and freezes old writes without deleting the source",
    () =>
      Effect.gen(function* () {
        const legacy = yield* LegacyGroups.ProjectGroups;
        const service = yield* ProjectGroups.ProjectGroupsV2;
        yield* legacy.mutate(create("old", 0));
        yield* service.mutate(create("root", 0));
        const original = yield* legacy.snapshot;
        const input = {
          expectedRevision: 1,
          mutationId: "import",
          command: {
            type: "import" as const,
            environmentId: owner,
            rootId: "root",
            name: "Imported",
            snapshot: original,
          },
        };
        assert.equal((yield* service.mutate(input).pipe(Effect.flip)).reason, "invalid");
        yield* legacy.mutate(create("still-writable", 1));
        const imported = yield* service.mutate({
          ...input,
          command: { ...input.command, rootId: "copy", snapshot: yield* legacy.snapshot },
        });
        assert.equal(imported.groups.length, 4);
        assert.equal(
          (yield* legacy.mutate(create("new", 2)).pipe(Effect.flip)).reason,
          "unsupported-version",
        );
        assert.equal((yield* legacy.snapshot).groups.length, 2);
        const repeated = yield* service.mutate({
          expectedRevision: imported.revision,
          mutationId: "again",
          command: { ...input.command, rootId: "duplicate" },
        });
        assert.deepEqual(repeated, imported);
      }).pipe(Effect.provide(services.pipe(Layer.provideMerge(setup())))),
  );
});
