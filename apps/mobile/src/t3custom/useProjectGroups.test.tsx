import { RegistryContext } from "@effect/atom-react";
import { EnvironmentId } from "@t3tools/contracts";
import type { ProjectGroupsSnapshot } from "@t3tools/contracts/t3custom/projectGroups";
import * as Stream from "effect/Stream";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { act, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({ state: vi.fn(), connection: vi.fn(), permission: vi.fn() }));
vi.mock("@t3tools/client-runtime/t3custom/projectGroups", () => ({
  createProjectGroupsAtoms: () => ({
    state: mocks.state,
    mutate: { permissionAtom: mocks.permission },
    coordinate: { permissionAtom: mocks.permission },
  }),
}));
vi.mock("../connection/runtime", () => ({ connectionAtomRuntime: {} }));
vi.mock("../connection/catalog", () => ({ environmentCatalog: { stateAtom: mocks.connection } }));
vi.mock("../state/server", () => ({ serverEnvironment: {} }));
vi.mock("../state/atom-registry", () => ({ appAtomRegistry: {} }));
vi.mock("../lib/modelOptions", () => ({
  buildModelOptions: vi.fn(),
  resolveDefaultableModelSelection: vi.fn(),
  resolveNewTaskModelSelection: vi.fn(),
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => "mutation-id" }));

import { useProjectGroups } from "./useProjectGroups";

it("allows edits after a live subscription emits and still blocks offline or read-only connections", async () => {
  const snapshot: ProjectGroupsSnapshot = {
    version: 1,
    revision: 3,
    groups: [],
    projects: [],
    threads: [],
  };
  const state = Atom.make(Stream.concat(Stream.succeed(snapshot), Stream.never));
  const connection = Atom.make(AsyncResult.success({ phase: "connected" }));
  const permission = Atom.make(true);
  mocks.state.mockReturnValue(state);
  mocks.connection.mockReturnValue(connection);
  mocks.permission.mockReturnValue(permission);
  const registry = AtomRegistry.make();
  let controls: ReturnType<typeof useProjectGroups> | undefined;
  function Probe() {
    const value = useProjectGroups(EnvironmentId.make("local"));
    useLayoutEffect(() => {
      controls = value;
    });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  try {
    await act(async () =>
      root.render(
        <RegistryContext value={registry}>
          <Probe />
        </RegistryContext>,
      ),
    );
    expect(registry.get(state)).toMatchObject({ _tag: "Success", waiting: true });
    expect(controls?.snapshot?.revision).toBe(3);
    expect(controls?.writable).toBe(true);
    expect(controls?.canCoordinate).toBe(true);
    act(() => registry.set(connection, AsyncResult.success({ phase: "reconnecting" })));
    expect(controls?.writable).toBe(false);
    expect(controls?.canCoordinate).toBe(false);
    act(() => {
      registry.set(connection, AsyncResult.success({ phase: "connected" }));
      registry.set(permission, false);
    });
    expect(controls?.writable).toBe(false);
    act(() => registry.set(permission, true));
    expect(controls?.writable).toBe(true);
  } finally {
    act(() => root.unmount());
    registry.dispose();
  }
});
