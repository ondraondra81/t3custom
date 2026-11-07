import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { CommandId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as ServerConfig from "../config.ts";
import * as RuntimeLayer from "../orchestration-v2/runtimeLayer.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProjectEnrichmentService from "../project/ProjectEnrichmentService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as WorkspacePaths from "../workspace/WorkspacePaths.ts";
import * as GroupWorkspaces from "./GroupWorkspaces.ts";

const metadata = Effect.succeed({
  repositoryIdentity: null,
  faviconPath: null,
  repositoryIdentityResolved: true,
});
const services = GroupWorkspaces.layer.pipe(
  Layer.provideMerge(RuntimeLayer.layerProjectService),
  Layer.provide(
    Layer.mock(ProjectEnrichmentService.ProjectEnrichmentService)({
      peek: () => metadata,
      getAvailable: () => metadata,
      invalidate: () => Effect.void,
    }),
  ),
  Layer.provide(
    Layer.mock(WorkspacePaths.WorkspacePaths)({
      normalizeWorkspaceRoot: (root) => Effect.succeed(root),
    }),
  ),
  Layer.provide(SqlitePersistence.layerMemory),
  Layer.provide(ServerSettings.layerTest()),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "t3custom-workspaces-" })),
);

it.layer(Layer.merge(NodeServices.layer, NodeCrypto.layer))("group workspaces", (it) => {
  it.effect("retains the operation and filesystem cause when preparing the folder fails", () =>
    Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      yield* fs.writeFileString(path.join(config.baseDir, "groups"), "not a directory");
      const workspaces = yield* GroupWorkspaces.GroupWorkspaces;
      const error = yield* workspaces
        .ensure({ id: "failed", name: "Failed", parentId: null })
        .pipe(Effect.flip);
      assert.equal(error.operation, "create-directory");
      assert.isDefined(error.cause);
    }).pipe(Effect.provide(services)),
  );
  it.effect("reattaches a preserved directory after its project record was deleted", () =>
    Effect.gen(function* () {
      const workspaces = yield* GroupWorkspaces.GroupWorkspaces;
      const projects = yield* ProjectService.ProjectService;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const group = { id: "delivery", name: "Delivery", parentId: null };
      const first = yield* workspaces.ensure(group);
      const instructions = path.join(first.workspaceRoot, "AGENTS.md");
      yield* fs.writeFileString(instructions, "User's persistent instructions\n");
      assert.deepEqual(yield* workspaces.ensure({ ...group, name: "Renamed" }), first);
      assert.equal(
        Option.getOrThrow(yield* projects.getById(first.projectId)).title,
        "Renamed coordination",
      );
      yield* projects.delete({
        commandId: CommandId.make("remove-project"),
        projectId: first.projectId,
      });
      const next = yield* workspaces.ensure(group);
      assert.equal(next.workspaceRoot, first.workspaceRoot);
      assert.isTrue(Option.isSome(yield* projects.getById(next.projectId)));
      assert.equal(yield* fs.readFileString(instructions), "User's persistent instructions\n");
    }).pipe(Effect.provide(services)),
  );
});
