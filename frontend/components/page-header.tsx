import { ReactNode } from "react";

export function PageHeader({
  title,
  description,
  actions,
}: {
  /** Kept for existing callers; the breadcrumb now carries the section name. */
  eyebrow?: string;
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    // Several actions next to a long title used to squeeze it into a narrow column:
    // the title keeps a readable width and the actions drop below it when room lacks.
    <header className="mb-6 flex flex-wrap items-start justify-between gap-4 max-sm:flex-col">
      <div className="min-w-0 flex-1 sm:basis-80">
        <h1 className="font-heading text-2xl font-semibold tracking-tight text-foreground">
          {title}
        </h1>
        {description && (
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            {description}
          </p>
        )}
      </div>
      {actions && (
        <div className="flex max-w-full flex-wrap items-center gap-2">
          {actions}
        </div>
      )}
    </header>
  );
}
