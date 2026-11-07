export const GROUP_COORDINATION_INSTRUCTIONS = `# Group coordination

This persistent directory belongs to the group. Keep shared plans and coordination notes here.
Read each repository's own instructions before working in it. Projects on another environment
must be handled by a thread on that environment; their paths are not local paths.
`;

export function groupCoordinationPrompt(input: {
  name: string;
  environmentId: string;
  revision: number;
  members: readonly {
    environmentId: string;
    projectId: string;
    title: string;
    workspaceRoot: string | null;
  }[];
}) {
  const members = input.members.map(
    (member) =>
      `- ${member.title}: ${member.workspaceRoot ?? "unavailable"} (environment ${member.environmentId}; project ${member.projectId})`,
  );
  return `Coordinate development across the ${input.name} group.
Environment: ${input.environmentId}; group membership revision: ${input.revision}.
Projects:
${members.join("\n")}

Start with a plan and identify dependencies between repositories. Read AGENTS.md in this group workspace. Keep shared plans here. Before changing a member repository, read its own instructions. For projects on another environment, delegate to a thread on that environment; do not treat its path as local.`;
}
