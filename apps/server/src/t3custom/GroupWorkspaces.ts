import { GROUP_COORDINATION_INSTRUCTIONS } from "@t3tools/shared/t3custom/groupCoordination";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { CommandId, ProjectId } from "@t3tools/contracts";
import { type ProjectGroup } from "@t3tools/contracts/t3custom/projectGroups";
import { ProjectGroupWorkspaceError } from "@t3tools/contracts/t3custom/projectGroupsV2";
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
      ProjectGroupWorkspaceError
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
      const key = yield* digest
        .digestHex(Digest.sha256, new TextEncoder().encode(group.id))
        .pipe(
          Effect.mapError(
            (cause) => new ProjectGroupWorkspaceError({ operation: "resolve-directory", cause }),
          ),
        );
      const workspaceRoot = path.join(config.baseDir, "groups", key);
      yield* fs
        .makeDirectory(workspaceRoot, { recursive: true })
        .pipe(
          Effect.mapError(
            (cause) => new ProjectGroupWorkspaceError({ operation: "create-directory", cause }),
          ),
        );
      yield* fs
        .writeFileString(path.join(workspaceRoot, "AGENTS.md"), GROUP_COORDINATION_INSTRUCTIONS, {
          flag: "wx",
        })
        .pipe(
          Effect.catchIf(
            (error) => error.reason._tag === "AlreadyExists",
            () => Effect.void,
          ),
          Effect.mapError(
            (cause) => new ProjectGroupWorkspaceError({ operation: "write-instructions", cause }),
          ),
        );
      // Bootstrap reuses active roots; new IDs avoid replaying a deleted project's creation receipt.
      const id = yield* random
        .uuidV4()
        .pipe(
          Effect.mapError(
            (cause) => new ProjectGroupWorkspaceError({ operation: "create-project", cause }),
          ),
        );
      const title = `${group.name} coordination`;
      const { project } = yield* projects
        .bootstrap({
          commandId: CommandId.make(`t3custom-group-${id}`),
          projectId: ProjectId.make(`t3custom-group-${id}`),
          title,
          workspaceRoot,
        })
        .pipe(
          Effect.mapError(
            (cause) => new ProjectGroupWorkspaceError({ operation: "create-project", cause }),
          ),
        );
      if (project.title !== title) {
        yield* projects
          .update({
            commandId: CommandId.make(`t3custom-group-title-${id}`),
            projectId: project.id,
            title,
          })
          .pipe(
            Effect.mapError(
              (cause) => new ProjectGroupWorkspaceError({ operation: "rename-project", cause }),
            ),
          );
      }
      return { projectId: project.id, workspaceRoot };
    },
    Effect.tapError((error) => Effect.logError("Group coordination workspace setup failed", error)),
  );
  return GroupWorkspaces.of({ ensure });
});

export const layer = Layer.effect(GroupWorkspaces, make);
