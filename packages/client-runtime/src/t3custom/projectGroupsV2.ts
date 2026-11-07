import { WS_METHODS } from "@t3tools/contracts";
import type { Atom } from "effect/reactivity";
import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "../state/runtime.ts";

export function createProjectGroupsV2Atoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    coordinate: createEnvironmentRpcCommand(runtime, {
      label: "t3custom:groups:v2:coordinate",
      tag: WS_METHODS.t3customProjectGroupsV2Coordinate,
    }),
    state: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "t3custom:groups:v2",
      tag: WS_METHODS.t3customProjectGroupsV2Subscribe,
    }),
    mutate: createEnvironmentRpcCommand(runtime, {
      label: "t3custom:groups:v2:mutate",
      tag: WS_METHODS.t3customProjectGroupsV2Mutate,
    }),
  };
}
