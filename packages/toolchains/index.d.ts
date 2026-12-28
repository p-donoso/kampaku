export type CatalogCheckName = "test" | "build" | "lint" | "typecheck" | "e2e" | "install";
export interface CatalogToolchain {
  id: string;
  language: string;
  manifests: string[];
  checks: Array<{ name: CatalogCheckName; command: string; args: string[] }>;
}
export const staticToolchains: CatalogToolchain[];
export function catalogChecksIn(text: string): CatalogCheckName[];
