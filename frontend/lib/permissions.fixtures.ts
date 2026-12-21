import { permissionKeys, type Permission } from "./permissions";

/** The four roles shipped by the server, for tests only: the session is the real source. */
const viewer: Permission[] = [
  "dashboard.view",
  "cases.view",
  "case_types.view",
  "templates.view",
  "procedures.view",
];
const staff: Permission[] = [
  ...viewer,
  "cases.download",
  "cases.export",
  "cases.edit",
  "cases.contact",
  "documents.generate",
  "work.view",
  "incidents.handle",
  "sandbox.view",
  "sandbox.run",
];

export const shippedRoles: Record<
  "admin" | "operator" | "reviewer" | "viewer",
  Permission[]
> = {
  admin: [...permissionKeys],
  reviewer: [...staff, "decisions.decide"],
  operator: [
    ...staff,
    "cases.reprocess",
    "emails.import",
    "decisions.assign",
    "decisions.see_all",
    "procedures.manage",
  ],
  viewer,
};
