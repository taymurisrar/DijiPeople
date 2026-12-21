"use client";

import { useState } from "react";
import { useFormattingContext } from "@/app/components/filters/use-formatting-context";
import { tenantToday } from "@/app/components/filters/period";
import { DateField, SelectField, TextAreaField } from "@/app/components/ui/form-control";
import {
  REPORT_KIND_OPTIONS,
  REPORT_SEVERITY_OPTIONS,
  buildReportPayload,
  type ReportKind,
  type ReportSeverity,
} from "../_lib/asset-care";
import { workRequest } from "../_lib/work-client";
import { ActionDialog, send } from "./blocker-dialogs";

/**
 * Tell the keepers an asset was lost or damaged. A report records and routes; it never
 * charges anyone. The API decides whether the caller may report on this asset.
 */
export function AssetReportDialog({
  asset,
  onClose,
  onDone,
}: {
  asset: { id: string; name: string };
  onClose: () => void;
  onDone: () => Promise<void> | void;
}) {
  const today = tenantToday({ timezone: useFormattingContext()?.timezone });
  const [kind, setKind] = useState<ReportKind>("DAMAGE");
  const [severity, setSeverity] = useState<ReportSeverity>("MEDIUM");
  const [occurredOn, setOccurredOn] = useState(today);
  const [description, setDescription] = useState("");
  return (
    <ActionDialog
      confirmLabel="Send report"
      onClose={onClose}
      onSubmit={async () => {
        const problem = await send(
          buildReportPayload({
            assetId: asset.id,
            kind,
            severity,
            description,
            occurredOn,
            today,
          }),
          (body) => workRequest("work-asset-reports", "", { method: "POST", body }),
        );
        if (!problem) await onDone();
        return problem;
      }}
      title={`Report a problem: ${asset.name}`}
    >
      <SelectField
        label="What happened"
        onChange={(v) => setKind(v as ReportKind)}
        options={REPORT_KIND_OPTIONS}
        value={kind}
      />
      <SelectField
        label="How serious"
        onChange={(v) => setSeverity(v as ReportSeverity)}
        options={REPORT_SEVERITY_OPTIONS}
        value={severity}
      />
      <DateField label="Happened on" max={today} onChange={setOccurredOn} required value={occurredOn} />
      <TextAreaField label="Details" onChange={setDescription} required rows={4} value={description} />
    </ActionDialog>
  );
}
