import { cn } from "@/lib/utils";

type MailPilotMarkProps = {
  className?: string;
  title?: string;
};

export function MailPilotMark({
  className,
  title = "MailPilot",
}: MailPilotMarkProps) {
  return (
    <svg
      viewBox="0 0 40 40"
      role="img"
      aria-label={title}
      className={cn("block shrink-0", className)}
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <path
        d="M7.5 11.75h21.25a3.75 3.75 0 0 1 3.75 3.75v10.25a3.75 3.75 0 0 1-3.75 3.75H11.25a3.75 3.75 0 0 1-3.75-3.75v-14Z"
        fill="currentColor"
        fillOpacity=".14"
        stroke="currentColor"
        strokeWidth="2.25"
        strokeLinejoin="round"
      />
      <path
        d="m8.75 13 10.5 8.1L29.8 13"
        stroke="currentColor"
        strokeWidth="2.25"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M19.25 21.1 23 24l3.55-2.75"
        stroke="currentColor"
        strokeWidth="2.25"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M28.25 8.25h3.25c2.35 0 4.25 1.9 4.25 4.25v4"
        stroke="currentColor"
        strokeWidth="2.25"
        strokeLinecap="round"
      />
      <circle cx="35.75" cy="20" r="2.25" fill="currentColor" />
    </svg>
  );
}
