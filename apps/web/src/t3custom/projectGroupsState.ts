import { isGroupWorkspaceProject } from "@t3tools/contracts/t3custom/projectGroupsV2";
import { createProjectGroupsV2Atoms } from "@t3tools/client-runtime/t3custom/projectGroupsV2";
import type { Project } from "../types";
import type { ScopedProjectRef } from "@t3tools/contracts";
import { primaryEnvironmentIdAtom } from "../state/primaryEnvironment";
import { CommandId, ThreadId } from "@t3tools/contracts";
import { type ProjectGroupsCoordinateInput } from "@t3tools/contracts/t3custom/projectGroups";
import { serverEnvironment } from "../state/server";
import { resolveProjectDefaultProviderModelSelection } from "../providerInstances";
import { randomUUID } from "../lib/utils";
import type { EnvironmentServerConfig } from "@t3tools/client-runtime/connection";
import { useAtomValue } from "@effect/atom-react";
import { createProjectGroupsAtoms } from "@t3tools/client-runtime/t3custom/projectGroups";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { EnvironmentId } from "@t3tools/contracts";
import { type ProjectGroupsCommand } from "@t3tools/contracts/t3custom/projectGroupsV2";
import { Atom, AsyncResult } from "effect/reactivity";
import * as Schema from "effect/Schema";
import { useState } from "react";
import { environmentCatalog } from "../connection/catalog";
import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { formatEnvironmentQueryError } from "../state/query";
import { useLocalStorage } from "../hooks/useLocalStorage";
import { useEnvironmentIdentities } from "../state/environments";

const collapsedGroupsSchema = Schema.Array(Schema.String);
const emptyCollapsedGroups: string[] = [];

const legacyEnvironment = createProjectGroupsAtoms(connectionAtomRuntime);
const projectGroupsEnvironment = createProjectGroupsV2Atoms(connectionAtomRuntime);
const ownerSchema = Schema.NullOr(EnvironmentId);
export function useProjectGroupsOwner() {
  return useLocalStorage("t3custom:project-groups:owner", null, ownerSchema);
}
const legacyStatesAtom = Atom.family((key: string) =>
  Atom.make((get) =>
    key === ""
      ? []
      : key.split("\n").map((id) => {
          const environmentId = EnvironmentId.make(id);
          const result = get(legacyEnvironment.state({ environmentId, input: {} }));
          return { environmentId, snapshot: AsyncResult.getOrElse(result, () => null) };
        }),
  ),
);
export function useProjectGroupsEnabled() {
  return useLocalStorage("t3custom:project-groups:enabled", false, Schema.Boolean);
}
const statesAtom = Atom.family((key: string) =>
  Atom.make((get) =>
    key === ""
      ? []
      : key.split("\n").map((id) => {
          const environmentId = EnvironmentId.make(id);
          const result = get(projectGroupsEnvironment.state({ environmentId, input: {} }));
          const connected =
            AsyncResult.getOrElse(get(environmentCatalog.stateAtom(environmentId)), () => null)
              ?.phase === "connected";
          return {
            environmentId,
            snapshot: AsyncResult.getOrElse(result, () => null),
            writable:
              result._tag === "Success" &&
              connected &&
              get(projectGroupsEnvironment.mutate.permissionAtom(environmentId)),
            error: !connected
              ? "Organizer unavailable. Reconnect it to load or edit groups."
              : result._tag === "Failure"
                ? formatEnvironmentQueryError(result.cause)
                : null,
          };
        }),
  ),
);

const presenceAtom = Atom.family((key: string) =>
  Atom.make(
    (get) =>
      new Map(
        key
          .split("\n")
          .filter(Boolean)
          .map((id) => {
            const environmentId = EnvironmentId.make(id);
            return [
              environmentId,
              AsyncResult.getOrElse(get(environmentCatalog.stateAtom(environmentId)), () => null)
                ?.phase === "connected",
            ] as const;
          }),
      ),
  ),
);
export function useProjectGroups(
  configs: ReadonlyMap<EnvironmentId, EnvironmentServerConfig>,
  projects: ReadonlyMap<string, Project>,
) {
  const [enabled] = useProjectGroupsEnabled();
  const environments = useEnvironmentIdentities();
  const presence = useAtomValue(presenceAtom([...configs.keys()].sort().join("\n")));
  const primaryId = useAtomValue(primaryEnvironmentIdAtom);
  const [configuredOwner] = useProjectGroupsOwner();
  const ownerId = configuredOwner ?? primaryId;
  const ownerSupported =
    ownerId !== null &&
    configs.get(ownerId)?.environment.capabilities?.t3customProjectGroupsV2 === true;
  const connectedStates = useAtomValue(statesAtom(enabled && ownerSupported ? ownerId : ""));
  const states =
    enabled && ownerId !== null && !ownerSupported
      ? [
          {
            environmentId: ownerId,
            snapshot: null,
            writable: false,
            error: configs.has(ownerId)
              ? "Update this organizer to a T3 Custom version that supports groups across environments."
              : "Organizer unavailable. Reconnect it to load or edit groups.",
          },
        ]
      : connectedStates;
  const legacyStates = useAtomValue(
    legacyStatesAtom(
      enabled
        ? [...configs]
            .filter(([, config]) => config.environment.capabilities?.t3customProjectGroups === true)
            .map(([id]) => id)
            .sort()
            .join("\n")
        : "",
    ),
  );
  const [collapsed, setCollapsed] = useLocalStorage(
    "t3custom:project-groups:collapsed",
    emptyCollapsedGroups,
    collapsedGroupsSchema,
  );
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const snapshots = new Map(
    states.flatMap((state) =>
      state.snapshot ? [[state.environmentId, state.snapshot] as const] : [],
    ),
  );
  const mutate = async (environmentId: EnvironmentId, command: ProjectGroupsCommand) => {
    const state = states.find((entry) => entry.environmentId === environmentId);
    if (!state?.snapshot || !state.writable || pending) return false;
    setPending(true);
    setError(null);
    const result = await runAtomCommand(
      appAtomRegistry,
      projectGroupsEnvironment.mutate,
      {
        environmentId,
        input: { expectedRevision: state.snapshot.revision, mutationId: randomUUID(), command },
      },
      { reportFailure: false },
    );
    setPending(false);
    if (result._tag === "Failure") {
      setError(formatEnvironmentQueryError(result.cause));
      appAtomRegistry.refresh(projectGroupsEnvironment.state({ environmentId, input: {} }));
      return false;
    }
    return true;
  };
  const coordinate = async (
    environmentId: EnvironmentId,
    groupId: string,
    resumeThreadId?: ThreadId,
  ) => {
    const state = states.find((entry) => entry.environmentId === environmentId);
    const config = appAtomRegistry.get(serverEnvironment.configValueAtom(environmentId));
    if (!state?.snapshot || !state.writable || !config || pending) return null;
    const modelSelection =
      config.settings.defaultModelSelection ??
      resolveProjectDefaultProviderModelSelection(config.providers, config.settings, null);
    if (!modelSelection) {
      setError("Configure a provider and model on this environment first.");
      return null;
    }
    const input: ProjectGroupsCoordinateInput = resumeThreadId
      ? { type: "resume", threadId: resumeThreadId }
      : {
          type: "start",
          groupId,
          expectedRevision: state.snapshot.revision,
          threadId: ThreadId.make(randomUUID()),
          commandId: CommandId.make(randomUUID()),
          modelSelection,
          runtimeMode: config.settings.defaultRuntimeMode,
        };
    setPending(true);
    setError(null);
    const result = await runAtomCommand(
      appAtomRegistry,
      projectGroupsEnvironment.coordinate,
      { environmentId, input },
      { reportFailure: false },
    );
    setPending(false);
    if (result._tag === "Failure") {
      setError(formatEnvironmentQueryError(result.cause));
      return null;
    }
    return result.value.threadId;
  };
  return {
    environmentLabel: (id: EnvironmentId) =>
      configs.get(id)?.environment.label ??
      environments.find((environment) => environment.environmentId === id)?.label ??
      id,
    memberLabel: (ref: ScopedProjectRef) =>
      projects.get(`${ref.environmentId}:${ref.projectId}`)?.title ?? ref.projectId,
    memberStatus: (ref: ScopedProjectRef) =>
      !presence.get(ref.environmentId)
        ? "offline"
        : projects.has(`${ref.environmentId}:${ref.projectId}`)
          ? "available"
          : "missing",
    isWorkspace: (refs: readonly ScopedProjectRef[]) =>
      refs.some(
        (ref) =>
          isGroupWorkspaceProject(ref.projectId) ||
          (ref.environmentId === ownerId &&
            snapshots.get(ownerId)?.workspaces.some((entry) => entry.projectId === ref.projectId)),
      ),
    ownerId,
    ownerSupported,
    legacyStates: legacyStates.filter(
      (state) =>
        state.snapshot?.groups.length &&
        !snapshots
          .get(ownerId!)
          ?.imports.some((entry) => entry.environmentId === state.environmentId),
    ),
    clearError: () => setError(null),
    coordinate,
    enabled,
    states,
    snapshots,
    collapsed: new Set(collapsed),
    pending,
    error,
    mutate,
    expand: (id: string) => setCollapsed((current) => current.filter((key) => key !== id)),
    toggle: (id: string) =>
      setCollapsed(
        collapsed.includes(id) ? collapsed.filter((key) => key !== id) : [...collapsed, id],
      ),
  };
}
export type ProjectGroupsController = ReturnType<typeof useProjectGroups>;
