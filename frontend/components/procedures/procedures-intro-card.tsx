"use client";

import { ChevronDown, Lightbulb } from "lucide-react";
import { useTranslations } from "use-intl";

import {
  steps,
  usefulDocuments,
} from "@/components/procedures/procedure-model";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export function ProceduresIntroCard({
  howOpen,
  setHowOpen,
}: {
  howOpen: boolean;
  setHowOpen: (update: (open: boolean) => boolean) => void;
}) {
  const t = useTranslations();
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Lightbulb className="size-4 text-primary" />
          <span>{t("procedures.intro.title")}</span>
        </CardTitle>
        <CardDescription>{t("procedures.intro.description")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="text-sm">
          <p className="font-medium">{t("procedures.intro.examplesTitle")}</p>
          <ul className="mt-1 list-disc pl-5 text-muted-foreground">
            {usefulDocuments.map((item) => (
              <li key={item}>{t(`procedures.intro.examples.${item}`)}</li>
            ))}
          </ul>
        </div>
        <div>
          <Button
            variant="outline"
            size="sm"
            aria-expanded={howOpen}
            aria-controls="how-it-works"
            onClick={() => setHowOpen((open) => !open)}
          >
            {t("procedures.intro.how")}
            <ChevronDown
              data-icon="inline-end"
              className={howOpen ? "rotate-180" : undefined}
            />
          </Button>
        </div>
        {howOpen && (
          <ol id="how-it-works" className="flex flex-col gap-3 text-sm">
            {steps.map((step, index) => (
              <li key={step} className="flex gap-3">
                <Badge variant="secondary" className="mt-0.5 h-fit">
                  {index + 1}
                </Badge>
                <div>
                  <p className="font-medium">
                    {t(`procedures.intro.steps.${step}.title`)}
                  </p>
                  <p className="text-muted-foreground">
                    {t(`procedures.intro.steps.${step}.text`)}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        )}
      </CardContent>
    </Card>
  );
}
