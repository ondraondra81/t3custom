import { GROUP_COORDINATION_INSTRUCTIONS } from "@t3tools/shared/t3custom/groupCoordination";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { CommandId, ProjectId } from "@t3tools/contracts";
import { ProjectGroupsError, type ProjectGroup } from "@t3tools/contracts/t3custom/projectGroups";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as ServerConfig from "../config.ts";
import * as ProjectService from "../project/ProjectService.ts";

export class GroupWorkspaces extends Context.Service<
  GroupWorkspaces,
  {
    readonly ensure: (group: ProjectGroup) => Effect.Effect<
      {
        projectId: ProjectId;
        workspaceRoot: string;
      },
      ProjectGroupsError
    >;
  }
>()("t3/t3custom/GroupWorkspaces") {}

const make = Effect.gen(function* () {
  const digest = yield* Digest.Digest;
  const random = yield* SecureRandom.SecureRandom;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const config = yield* ServerConfig.ServerConfig;
  const projects = yield* ProjectService.ProjectService;
  const ensure = Effect.fn("GroupWorkspaces.ensure")(
    function* (group: ProjectGroup) {
      const key = yield* digest.digestHex(Digest.sha256, new TextEncoder().encode(group.id));
      const workspaceRoot = path.join(config.baseDir, "groups", key);
      yield* fs.makeDirectory(workspaceRoot, { recursive: true });
      yield* fs
        .writeFileString(path.join(workspaceRoot, "AGENTS.md"), GROUP_COORDINATION_INSTRUCTIONS, {
          flag: "wx",
        })
        .pipe(
          Effect.catchIf(
            (error) => error.reason._tag === "AlreadyExists",
            () => Effect.void,
          ),
        );
      // Bootstrap reuses active roots; new IDs avoid replaying a deleted project's creation receipt.
      const id = yield* random.uuidV4();
      const { project } = yield* projects.bootstrap({
        commandId: CommandId.make(`t3custom-group-${id}`),
        projectId: ProjectId.make(`t3custom-group-${id}`),
        title: `${group.name} coordination`,
        workspaceRoot,
      });
      return { projectId: project.id, workspaceRoot };
    },
    Effect.mapError(() => new ProjectGroupsError({ reason: "thread-setup" })),
  );
  return GroupWorkspaces.of({ ensure });
});

export const layer = Layer.effect(GroupWorkspaces, make);
