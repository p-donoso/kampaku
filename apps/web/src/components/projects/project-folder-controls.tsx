"use client";

import { useEffect, useState, type FormEvent } from "react";
import {
  bindProjectFolder, getProjectFolderStatus, importProjectFolder, retryProjectFolder, unbindProjectFolder, type ProjectFolderStatus,
} from "@/lib/api/projects";

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Project folder operation failed.";
}

export function ImportProjectFolderForm({ onImported }: { onImported: () => void }) {
  const [folder, setFolder] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await importProjectFolder(folder.trim());
      setFolder("");
      onImported();
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-2 rounded-xl border border-border p-4">
      <label className="block text-sm font-medium" htmlFor="import-project-folder">Import project folder</label>
      <p className="text-xs text-muted">Select a permitted folder containing .kampaku/manifest.json.</p>
      <div className="flex flex-wrap gap-2">
        <input id="import-project-folder" required value={folder} onChange={(e) => setFolder(e.target.value)}
          placeholder="/path/to/project" className="min-w-0 flex-1 rounded border border-border bg-surface px-3 py-2 text-sm" />
        <button disabled={busy || !folder.trim()} className="rounded bg-brand px-3 py-2 text-sm text-background disabled:opacity-50">
          {busy ? "Importing…" : "Import"}
        </button>
      </div>
      {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
    </form>
  );
}

export function ProjectFolderPersistence({ project }: { project: string }) {
  const [status, setStatus] = useState<ProjectFolderStatus | null>(null);
  const [folder, setFolder] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmUnbind, setConfirmUnbind] = useState(false);

  useEffect(() => {
    let active = true;
    setStatus(null);
    setError(null);
    getProjectFolderStatus(project).then((result) => {
      if (active) setStatus(result);
    }).catch((error: unknown) => {
      if (active) setError(errorMessage(error));
    });
    return () => { active = false; };
  }, [project]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      setStatus(await bindProjectFolder(project, folder.trim()));
    } catch (error) {
      setError(errorMessage(error));
      void getProjectFolderStatus(project).then(setStatus).catch(() => {});
    } finally {
      setBusy(false);
    }
  }

  async function retry() {
    setBusy(true);
    setError(null);
    try {
      setStatus(await retryProjectFolder(project));
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function unbind() {
    setBusy(true);
    setError(null);
    try {
      setStatus(await unbindProjectFolder(project));
      setConfirmUnbind(false);
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-2 rounded-xl border border-zinc-800 p-4">
      <h3 className="text-sm font-medium">Project folder persistence</h3>
      {status?.folder && <p className="break-all text-xs text-muted">{status.folder}</p>}
      {status?.folder && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {confirmUnbind ? (
            <>
              <span>Stop saving to this folder? Unsaved changes remain in the installation.</span>
              <button type="button" disabled={busy} onClick={() => void unbind()} className="text-red-400">Confirm</button>
              <button type="button" onClick={() => setConfirmUnbind(false)}>Cancel</button>
            </>
          ) : <button type="button" onClick={() => setConfirmUnbind(true)} className="text-muted underline">Unbind folder</button>}
        </div>
      )}
      {status?.dirty && (
        <div className="flex items-center gap-2">
          <p className="text-xs text-amber-400">Changes are waiting to be saved.</p>
          <button type="button" disabled={busy} onClick={() => void retry()} className="text-xs underline">Retry</button>
        </div>
      )}
      {status && !status.folder && (
        <form onSubmit={submit} className="space-y-2">
          <p className="text-xs text-muted">Bind a linked local repository to store project state in .kampaku/.</p>
          <div className="flex flex-wrap gap-2">
            <input aria-label="Linked repository folder" required value={folder} onChange={(e) => setFolder(e.target.value)}
              placeholder="/path/to/repository" className="min-w-0 flex-1 rounded border border-border bg-surface px-3 py-2 text-sm" />
            <button disabled={busy || !folder.trim()} className="rounded bg-brand px-3 py-2 text-sm text-background disabled:opacity-50">
              {busy ? "Binding…" : "Bind folder"}
            </button>
          </div>
        </form>
      )}
      {(error || status?.error) && <p role="alert" className="text-sm text-red-400">{error || status?.error}</p>}
    </section>
  );
}
