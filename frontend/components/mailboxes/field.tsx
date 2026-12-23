import { Label } from "@/components/ui/label";

export function Field({
  label,
  error,
  children,
}: {
  label: string;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-2">
      {/* The control sits inside its label, so assistive tools announce it by name. */}
      <Label className="flex flex-col items-stretch gap-2">
        <span>{label}</span>
        {children}
      </Label>
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
