import { DEFAULT_CLIENT_SETTINGS, EnvironmentId, ProjectId } from "@t3tools/contracts";
import type { ProjectGroupsSnapshot } from "@t3tools/contracts/t3custom/projectGroupsV2";
import {
  emptyProjectGroups,
  applyProjectGroupsCommand,
} from "@t3tools/shared/t3custom/projectGroupsV2";
import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { act, render } from "../../test/render";
import Sidebar from "../components/Sidebar";
import { SidebarProvider, Sidebar as SidebarFrame } from "../components/ui/sidebar";
import { useHandleNewThread } from "../hooks/useHandleNewThread";
import { __setClientSettingsForTests, getClientSettings } from "../hooks/useSettings";
import { useProjects } from "../state/entities";
import type { Project } from "../types";
import { useProjectGroups, type ProjectGroupsController } from "./projectGroupsState";
import { groupRowId } from "./projectGroupsTree";
import { ProjectGroupHeader, ProjectGroupsSetting } from "./ProjectGroupsControls";
import { useProjectGroupsDrag } from "./projectGroupsDrag";
import "../index.css";

vi.mock("../state/entities", { spy: true });
vi.mock("../hooks/useHandleNewThread", { spy: true });
vi.mock("./projectGroupsState", { spy: true });
vi.mock("../components/sidebar/SidebarChrome", () => ({
  SidebarChromeHeader: () => null,
  SidebarChromeFooter: () => null,
}));

it("moves a remote project into the organizer without moving the same ID on another host", async () => {
  await page.viewport(1100, 760);
  using stack = new DisposableStack();
  const settings = getClientSettings();
  stack.defer(() => __setClientSettingsForTests(settings));
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    legacySidebarEnabled: false,
    boringSidebarEnabled: true,
  });
  const owner = EnvironmentId.make("organizer");
  const remote = EnvironmentId.make("remote");
  const projects: Project[] = [owner, remote].map((environmentId) => ({
    id: ProjectId.make("same-id"),
    environmentId,
    title: `${environmentId} repository`,
    workspaceRoot: `/projects/${environmentId}`,
    repositoryIdentity: null,
    defaultModelSelection: null,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    scripts: [],
  }));
  vi.mocked(useProjects).mockReturnValue(projects);
  vi.mocked(useHandleNewThread).mockReturnValue({
    activeDraftThread: null,
    activeThread: null,
    defaultProjectRef: null,
    handleNewThread: vi.fn().mockResolvedValue(null),
    routeDraftId: null,
    routeThreadRef: null,
  });
  vi.mocked(useProjectGroups).mockImplementation(
    function useFixtureGroups(): ProjectGroupsController {
      const [snapshot, setSnapshot] = useState<ProjectGroupsSnapshot>({
        ...emptyProjectGroups,
        groups: [{ id: "delivery", name: "Delivery", parentId: null }],
      });
      const [collapsed, setCollapsed] = useState(new Set<string>());
      return {
        ownerId: owner,
        ownerSupported: true,
        enabled: true,
        pending: false,
        error: null,
        states: [{ environmentId: owner, snapshot, writable: true, error: null }],
        snapshots: new Map([[owner, snapshot]]),
        legacyStates: [],
        collapsed,
        environmentLabel: (id) => id,
        memberLabel: (ref) => ref.projectId,
        memberStatus: () => "available",
        isWorkspace: () => false,
        clearError: () => {},
        coordinate: async () => null,
        mutate: async (_environmentId, command) => {
          setSnapshot((state) => applyProjectGroupsCommand(state, command));
          return true;
        },
        expand: (id) =>
          setCollapsed((state) => new Set([...state].filter((entry) => entry !== id))),
        toggle: (id) =>
          setCollapsed((state) =>
            state.has(id)
              ? new Set([...state].filter((entry) => entry !== id))
              : new Set([...state, id]),
          ),
      };
    },
  );
  stack.defer(() => {
    vi.mocked(useProjectGroups).mockRestore();
    vi.mocked(useProjects).mockRestore();
    vi.mocked(useHandleNewThread).mockRestore();
  });
  await using screen = await render(
    <SidebarProvider>
      <SidebarFrame>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarFrame>
    </SidebarProvider>,
  );
  const remoteRow = screen.getByRole("button", { name: "remote repository", exact: true });
  const localRow = screen.getByRole("button", { name: "organizer repository", exact: true });
  const destination = screen.getByRole("button", { name: "Delivery", exact: true });
  await expect.element(remoteRow).toBeVisible();
  await expect.element(localRow).toBeVisible();
  const dataTransfer = new DataTransfer();
  await act(() => {
    remoteRow.element().dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer }));
  });
  await act(() => {
    destination
      .element()
      .dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer }));
  });
  await act(() => {
    destination
      .element()
      .dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer }));
  });
  await expect
    .element(remoteRow)
    .toHaveAttribute("data-sidebar-parent", groupRowId(owner, "delivery"));
  await expect.element(localRow).toHaveAttribute("data-sidebar-parent", groupRowId(owner, null));
  await userEvent.click(destination);
  await expect.element(remoteRow).not.toBeInTheDocument();
  await expect.element(localRow).toBeVisible();
});

it("keeps an unavailable organizer visible before its server config loads", async () => {
  using stack = new DisposableStack();
  for (const [key, value] of [
    ["t3custom:project-groups:enabled", "true"],
    ["t3custom:project-groups:owner", JSON.stringify("offline-host")],
  ] as const) {
    const previous = localStorage.getItem(key);
    stack.defer(() =>
      previous === null ? localStorage.removeItem(key) : localStorage.setItem(key, previous),
    );
    localStorage.setItem(key, value);
  }
  function Organizer() {
    const controller = useProjectGroups(new Map(), new Map());
    const drag = useProjectGroupsDrag(controller);
    return (
      <>
        <ProjectGroupsSetting />
        <ul>
          {controller.states.map((state) => (
            <ProjectGroupHeader
              key={state.environmentId}
              row={{
                kind: "environment",
                id: "organizer",
                environmentId: state.environmentId,
                depth: 0,
              }}
              controller={controller}
              drag={drag}
              onMenu={() => {}}
            />
          ))}
        </ul>
      </>
    );
  }
  await using screen = await render(<Organizer />);
  await expect
    .element(screen.getByRole("button", { name: "Groups · offline-host", exact: true }))
    .toBeVisible();
  await expect
    .element(screen.getByText("Organizer unavailable. Reconnect it to load or edit groups."))
    .toBeVisible();
  await expect
    .element(screen.getByRole("combobox", { name: "Group organizer" }))
    .toHaveTextContent("offline-host");
});
