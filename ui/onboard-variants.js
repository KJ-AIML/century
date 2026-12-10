import { home } from "./home.js";
import { introPage, welcomePage } from "./first-run.js";

// The seven app templates are retired (rework R2). R8: with a project open the Desk is Home (the
// Overview and the old workspace hub merged, ui/home.js). R11: without one it is the Welcome
// (ui/first-run.js), and the reopened Table intro takes its place while it is open.
export function renderOnboardingDesk(s) {
  if (s.introOpen) return introPage(s);
  const currentWs = s.data?.workspaces?.find((w) => w.id === s.workspaceId && !w.sample);
  if (currentWs) return home(s);
  return welcomePage(s);
}
