import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ImportProjectFolderForm, ProjectFolderPersistence } from "@/components/projects/project-folder-controls";

const api = vi.hoisted(() => ({
  getProjectFolderStatus: vi.fn(),
  bindProjectFolder: vi.fn(),
  importProjectFolder: vi.fn(),
  unbindProjectFolder: vi.fn(),
  retryProjectFolder: vi.fn(),
}));
vi.mock("@/lib/api/projects", () => api);

const unbound = { folder: null, dirty: false, error: null, snapshotId: null };
const bound = { folder: "/projects/example", dirty: false, error: null, snapshotId: "snapshot" };

describe("project folder controls", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    api.getProjectFolderStatus.mockResolvedValue(unbound);
  });

  it("imports a folder and refreshes the project list", async () => {
    const user = userEvent.setup();
    const onImported = vi.fn();
    api.importProjectFolder.mockResolvedValue({ project: { id: "project" } });
    render(<ImportProjectFolderForm onImported={onImported} />);
    await user.type(screen.getByLabelText("Import project folder"), "/projects/example");
    await user.click(screen.getByRole("button", { name: "Import" }));
    await waitFor(() => expect(onImported).toHaveBeenCalledOnce());
    expect(api.importProjectFolder).toHaveBeenCalledWith("/projects/example");
  });

  it("shows errors and preserves the requested folder", async () => {
    const user = userEvent.setup();
    api.importProjectFolder.mockRejectedValue(new Error("Folder already bound."));
    render(<ImportProjectFolderForm onImported={vi.fn()} />);
    await user.type(screen.getByLabelText("Import project folder"), "/projects/example");
    await user.click(screen.getByRole("button", { name: "Import" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Folder already bound.");
    expect(screen.getByLabelText("Import project folder")).toHaveValue("/projects/example");
  });

  it("binds and requires confirmation before unbinding", async () => {
    const user = userEvent.setup();
    api.bindProjectFolder.mockResolvedValue(bound);
    api.unbindProjectFolder.mockResolvedValue(unbound);
    render(<ProjectFolderPersistence project="project" />);
    await user.type(await screen.findByLabelText("Linked repository folder"), "/projects/example");
    await user.click(screen.getByRole("button", { name: "Bind folder" }));
    await user.click(await screen.findByRole("button", { name: "Unbind folder" }));
    expect(api.unbindProjectFolder).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(api.unbindProjectFolder).toHaveBeenCalledWith("project"));
  });
});
