export const RENDER_STYLES: string[];
/** null when a PC render job's look and cues have the shape agent_runtime.local_render reads, else the failing field. */
export function renderLookProblem(job: unknown): string | null;
