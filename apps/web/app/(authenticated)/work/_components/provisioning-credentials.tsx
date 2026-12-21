"use client";

import { useCallback, useEffect, useState } from "react";
import { DataTable } from "@/app/components/data-table/data-table";
import type { DataTableColumn } from "@/app/components/data-table/types";
import { Button } from "@/app/components/ui/button";
import { EmptyState } from "@/app/components/ui/empty-state";
import { SelectField, TextField } from "@/app/components/ui/form-control";
import { StatusPill } from "@/app/components/ui/status-pill";
import { useFormattingContext } from "@/app/components/filters/use-formatting-context";
import { formatDate } from "@/lib/formatting-context";
import {
  buildCredentialPayload,
  providerLabel,
  type CreatedCredential,
  type ProvisioningCredential,
  type ProvisioningCredentialPage,
  type ProvisioningProvider,
} from "../_lib/access";
import { workRequest } from "../_lib/work-client";
import { ActionDialog, send } from "./blocker-dialogs";

type Pending =
  | { kind: "create" }
  | { kind: "rotate" | "revoke"; credential: ProvisioningCredential }
  | { kind: "secret"; created: CreatedCredential };

/**
 * The keys providers sign their confirmations with. The secret is shown once, when a
 * credential is created or rotated, and cannot be read again; a credential is revoked,
 * never deleted.
 */
export function ProvisioningCredentials({ initialPage }: { initialPage: ProvisioningCredentialPage }) {
  const formattingContext = useFormattingContext();
  const [rows, setRows] = useState<ProvisioningCredential[]>(initialPage.items ?? []);
  const [providers, setProviders] = useState<ProvisioningProvider[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const page = await workRequest<ProvisioningCredentialPage>("access-provisioning", "/credentials");
      setRows(page.items);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let live = true;
    workRequest<{ items: ProvisioningProvider[] }>("access-provisioning", "/providers")
      .then((page) => live && setProviders(page.items.filter((p) => p.key !== "manual")))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  const columns: DataTableColumn<ProvisioningCredential>[] = [
    {
      key: "label",
      header: "Credential",
      sortable: true,
      sortAccessor: (row) => row.label,
      searchAccessor: (row) => row.label,
      render: (row) => <span className="font-medium text-foreground">{row.label}</span>,
    },
    { key: "provider", header: "Provider", render: (row) => providerLabel(providers, row.providerKey) },
    { key: "created", header: "Created", render: (row) => formatDate(row.createdAt, formattingContext) },
    {
      key: "status",
      header: "Status",
      render: (row) =>
        row.revokedAt ? (
          <StatusPill tone="muted">Revoked</StatusPill>
        ) : (
          <StatusPill tone="good">Active</StatusPill>
        ),
    },
    {
      key: "actions",
      header: "Actions",
      render: (row) =>
        row.revokedAt ? null : (
          <div className="flex flex-wrap gap-1.5">
            <Button
              aria-label={`Rotate: ${row.label}`}
              disabled={loading}
              onClick={() => setPending({ kind: "rotate", credential: row })}
              size="xs"
              variant="outline"
            >
              Rotate
            </Button>
            <Button
              aria-label={`Revoke: ${row.label}`}
              disabled={loading}
              onClick={() => setPending({ kind: "revoke", credential: row })}
              size="xs"
              variant="danger-soft"
            >
              Revoke
            </Button>
          </div>
        ),
    },
  ];

  const created = async (made: CreatedCredential) => {
    await reload();
    setPending({ kind: "secret", created: made });
  };

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <div>
        <Button onClick={() => setPending({ kind: "create" })} variant="primary">
          Add credential
        </Button>
      </div>
      {error ? (
        <div className="grid gap-3" role="alert">
          <p className="text-sm text-danger">{error}</p>
          <div>
            <Button onClick={() => void reload()} variant="secondary">
              Retry
            </Button>
          </div>
        </div>
      ) : null}
      <div aria-busy={loading}>
        <DataTable
          columns={columns}
          emptyState={
            <EmptyState
              description="Add a credential for each provider that confirms access by callback."
              title="No credentials yet"
            />
          }
          entityLogicalName="access-provisioning-credentials"
          getRowKey={(row) => row.id}
          pagination={{ page: 1, pageSize: 10, total: rows.length }}
          rows={rows}
          searchPlaceholder="Search credentials"
        />
      </div>
      {pending?.kind === "create" ? (
        <CreateDialog onClose={() => setPending(null)} onCreated={created} providers={providers} />
      ) : null}
      {pending?.kind === "rotate" ? (
        <ActionDialog
          confirmLabel="Rotate"
          onClose={() => setPending(null)}
          onSubmit={async () => {
            const { credential } = pending;
            const made = await workRequest<CreatedCredential>("access-provisioning", "/credentials", {
              method: "POST",
              body: { providerKey: credential.providerKey, label: credential.label },
            });
            await workRequest("access-provisioning", `/credentials/${credential.id}/revoke`, {
              method: "POST",
              body: {},
            });
            await created(made);
            return null;
          }}
          title={`Rotate: ${pending.credential.label}`}
        >
          <p className="text-sm text-foreground">
            A new secret is created and this one stops working at once.
          </p>
        </ActionDialog>
      ) : null}
      {pending?.kind === "revoke" ? (
        <ActionDialog
          confirmLabel="Revoke"
          onClose={() => setPending(null)}
          onSubmit={async () => {
            await workRequest("access-provisioning", `/credentials/${pending.credential.id}/revoke`, {
              method: "POST",
              body: {},
            });
            setPending(null);
            await reload();
            return null;
          }}
          title={`Revoke: ${pending.credential.label}`}
        >
          <p className="text-sm text-foreground">Callbacks signed with it are refused from now on.</p>
        </ActionDialog>
      ) : null}
      {pending?.kind === "secret" ? (
        <ActionDialog
          confirmLabel="Done"
          onClose={() => setPending(null)}
          onSubmit={async () => {
            setPending(null);
            return null;
          }}
          title={`Secret: ${pending.created.label}`}
        >
          <p className="text-sm text-foreground">This is the only time the secret is shown.</p>
          <code
            aria-label="Secret"
            className="block break-all rounded-lg border border-border bg-surface-strong p-3 text-sm"
          >
            {pending.created.secret}
          </code>
          <p className="break-all text-xs text-muted">{`Credential ${pending.created.id}`}</p>
        </ActionDialog>
      ) : null}
    </div>
  );
}

function CreateDialog({
  onClose,
  onCreated,
  providers,
}: {
  onClose: () => void;
  onCreated: (made: CreatedCredential) => Promise<void>;
  providers: ProvisioningProvider[];
}) {
  const [providerKey, setProviderKey] = useState(providers[0]?.key ?? "");
  const [label, setLabel] = useState("");
  return (
    <ActionDialog
      confirmLabel="Add credential"
      onClose={onClose}
      onSubmit={async () => {
        let made: CreatedCredential | null = null;
        const problem = await send(buildCredentialPayload({ providerKey, label }), async (body) => {
          made = await workRequest<CreatedCredential>("access-provisioning", "/credentials", {
            method: "POST",
            body,
          });
        });
        if (!problem && made) await onCreated(made);
        return problem;
      }}
      title="Add credential"
    >
      <SelectField
        label="Provider"
        onChange={setProviderKey}
        options={providers.map((p) => ({ value: p.key, label: p.label }))}
        value={providerKey}
      />
      <TextField label="Label" onChange={setLabel} required value={label} />
    </ActionDialog>
  );
}
