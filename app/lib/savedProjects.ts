export type SavedProject = {
  id: string;
  taskId: string;
  taskIds?: string[];
  name: string;
  kind: string;
  stage: string;
  manualStage?: string;
  progress: number;
  savedAt: string;
  route: string;
  project: Record<string, unknown>;
};

const storageKey = "design-lab-saved-projects";
declare const __LOCAL_PROJECT_RECOVERY__: SavedProject | null;

export function restoreLocalProject() {
  if (typeof __LOCAL_PROJECT_RECOVERY__ === "undefined" || !__LOCAL_PROJECT_RECOVERY__) return;
  if (!["localhost", "127.0.0.1"].includes(window.location.hostname)) return;

  const project = __LOCAL_PROJECT_RECOVERY__;
  const recoveryKey = `design-lab-project-restored:${project.id}`;
  if (window.localStorage.getItem(recoveryKey)) return;

  const projects = readSavedProjects();
  if (!projects.some((saved) => saved.id === project.id || saved.name === project.name)) {
    window.localStorage.setItem(storageKey, JSON.stringify([...projects, project]));
  }
  window.localStorage.setItem(recoveryKey, "1");
}

export function readSavedProjects(): SavedProject[] {
  try {
    const value = JSON.parse(window.localStorage.getItem(storageKey) || "[]");
    return Array.isArray(value) ? value as SavedProject[] : [];
  } catch {
    return [];
  }
}

export function saveCurrentProject(project: SavedProject) {
  const existing = readSavedProjects();
  const previous = existing.find((item) => item.id === project.id)
    || existing.find((item) => item.taskId === project.taskId || item.taskIds?.includes(project.taskId));
  const manualStage = previous?.manualStage;
  const taskIds = [...new Set([...(previous?.taskIds || []), previous?.taskId, ...(project.taskIds || []), project.taskId].filter((id): id is string => Boolean(id)))];
  const saved = { ...previous, ...project, taskIds, ...(manualStage ? { stage: manualStage, manualStage } : {}) };
  const projects = existing.flatMap((item) => {
    if (item === previous) return [saved];
    if (item.id === project.id || item.taskId === project.taskId || item.taskIds?.includes(project.taskId)) return [];
    return [item];
  });
  if (!previous) projects.push(saved);
  window.localStorage.setItem(storageKey, JSON.stringify(projects));
}

export function updateProjectStage(id: string, stage: string) {
  const projects = readSavedProjects();
  window.localStorage.setItem(storageKey, JSON.stringify(projects.map((project) => project.id === id ? { ...project, stage, manualStage: stage } : project)));
}

export function renameSavedProject(id: string, name: string) {
  const projects = readSavedProjects();
  const updated = projects.map((project) => project.id === id
    ? { ...project, name, project: { ...project.project, projectName: name } }
    : project);
  window.localStorage.setItem(storageKey, JSON.stringify(updated));
  const currentId = window.localStorage.getItem("design-lab-current-project-id");
  if (currentId === id) {
    const current = updated.find((project) => project.id === id);
    if (current) window.localStorage.setItem("design-lab-project-draft", JSON.stringify(current.project));
  }
  window.dispatchEvent(new Event("design-lab-projects-updated"));
}

export function deleteSavedProject(id: string) {
  window.dispatchEvent(new CustomEvent("design-lab-project-deleted", { detail: { projectId: id } }));
  const projects = readSavedProjects();
  window.localStorage.setItem(storageKey, JSON.stringify(projects.filter((project) => project.id !== id)));
  if (window.localStorage.getItem("design-lab-current-project-id") === id) {
    window.localStorage.removeItem("design-lab-current-project-id");
    window.localStorage.removeItem("design-lab-active-research-task");
    window.localStorage.removeItem("design-lab-project-draft");
  }
  window.dispatchEvent(new Event("design-lab-projects-updated"));
}

export function openSavedProject(project: SavedProject) {
  window.localStorage.setItem("design-lab-active-research-task", project.taskId);
  window.localStorage.setItem("design-lab-current-project-id", project.id);
  window.localStorage.setItem("design-lab-project-draft", JSON.stringify(project.project));
  window.location.href = `/projects/overview?projectId=${encodeURIComponent(project.id)}`;
}
