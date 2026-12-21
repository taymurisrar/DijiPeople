"use client";

import { useCallback, useEffect, useState } from "react";
import { DataTable } from "@/app/components/data-table/data-table";
import type { DataTableColumn } from "@/app/components/data-table/types";
import { Button } from "@/app/components/ui/button";
import { EmptyState } from "@/app/components/ui/empty-state";
import { SelectField, TextAreaField, TextField } from "@/app/components/ui/form-control";
import { StatusPill } from "@/app/components/ui/status-pill";
import {
  ACCESS_KINDS,
  ACCESS_KIND_LABELS,
  buildResourceEdit,
  buildResourcePayload,
  providerLabel,
  type AccessKind,
  type AccessResource,
  type AccessResourcePage,
  type ProvisioningProvider,
} from "../_lib/access";
import type { PersonOption } from "../_lib/people";
import { personSelectOptions } from "../_lib/people";
import { workRequest } from "../_lib/work-client";
import { ActionDialog, send } from "./blocker-dialogs";

const KIND_OPTIONS = ACCESS_KINDS.map((value) => ({ value, label: ACCESS_KIND_LABELS[value] }));

type Pending = { kind: "create" } | { kind: "edit"; resource: AccessResource };

/** The access catalogue: what can be requested, who decides, who provisions. Archived, never deleted. */
export function AccessCatalogue({
  initialPage,
  people,
}: {
  initialPage: AccessResourcePage;
  people: PersonOption[];
}) {
  const [rows, setRows] = useState<AccessResource[]>(initialPage.items ?? []);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [providers, setProviders] = useState<ProvisioningProvider[]>([]);

  useEffect(() => {
    let live = true;
    workRequest<{ items: ProvisioningProvider[] }>("access-provisioning", "/providers")
      .then((page) => live && setProviders(page.items))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const page = await workRequest<AccessResourcePage>("access-resources", "?take=100");
      setRows(page.items);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
    } finally {
      setLoading(false);
    }
  }, []);

  const archive = async (resource: AccessResource) => {
    setLoading(true);
    setError(null);
    try {
      await workRequest("access-resources", `/${resource.id}/archive`, { method: "POST", body: {} });
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
      setLoading(false);
    }
  };

  const columns: DataTableColumn<AccessResource>[] = [
    {
      key: "resource",
      header: "Resource",
      sortable: true,
      sortAccessor: (row) => row.name,
      searchAccessor: (row) => `${row.name} ${row.key}`,
      render: (row) => (
        <div className="grid gap-1">
          <span className="font-medium text-foreground">{row.name}</span>
          <span className="text-xs text-muted">{row.key}</span>
        </div>
      ),
    },
    { key: "kind", header: "Kind", render: (row) => ACCESS_KIND_LABELS[row.kind] },
    {
      key: "owner",
      header: "Decides",
      render: (row) => row.ownerName ?? <span className="text-muted">HR</span>,
    },
    {
      key: "provisioner",
      header: "Provisions",
      render: (row) => row.provisionerName ?? <span className="text-muted">Any administrator</span>,
    },
    {
      key: "provider",
      header: "Provider",
      render: (row) => providerLabel(providers, row.providerKey),
    },
    {
      key: "actions",
      header: "Actions",
      render: (row) => (
        <div className="flex flex-wrap gap-1.5">
          <StatusPill tone="good">Active</StatusPill>
          <Button
            aria-label={`Edit: ${row.name}`}
            disabled={loading}
            onClick={() => setPending({ kind: "edit", resource: row })}
            size="xs"
            variant="outline"
          >
            Edit
          </Button>
          <Button
            aria-label={`Archive: ${row.name}`}
            disabled={loading}
            onClick={() => void archive(row)}
            size="xs"
            variant="danger-soft"
          >
            Archive
          </Button>
        </div>
      ),
    },
  ];

  const done = async () => {
    setPending(null);
    await reload();
  };

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <div>
        <Button onClick={() => setPending({ kind: "create" })} variant="primary">
          Add resource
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
              description="Add the systems and folders people can ask for."
              title="The catalogue is empty"
            />
          }
          entityLogicalName="access-resources"
          getRowKey={(row) => row.id}
          pagination={{ page: 1, pageSize: 10, total: rows.length }}
          rows={rows}
          searchPlaceholder="Search the catalogue"
        />
      </div>
      {pending ? (
        <ResourceDialog
          key={pending.kind === "edit" ? pending.resource.id : "new"}
          onClose={() => setPending(null)}
          onDone={done}
          people={people}
          providers={providers}
          resource={pending.kind === "edit" ? pending.resource : null}
        />
      ) : null}
    </div>
  );
}

function ResourceDialog({
  onClose,
  onDone,
  people,
  providers,
  resource,
}: {
  onClose: () => void;
  onDone: () => Promise<void>;
  people: PersonOption[];
  providers: ProvisioningProvider[];
  resource: AccessResource | null;
}) {
  const [key, setKey] = useState(resource?.key ?? "");
  const [name, setName] = useState(resource?.name ?? "");
  const [kind, setKind] = useState<AccessKind>(resource?.kind ?? "APPLICATION");
  const [description, setDescription] = useState(resource?.description ?? "");
  const [owner, setOwner] = useState(resource?.ownerEmployeeId ?? "");
  const [provisioner, setProvisioner] = useState(resource?.provisionerEmployeeId ?? "");
  const [providerKey, setProviderKey] = useState(resource?.providerKey ?? "manual");
  const [script, setScript] = useState((resource?.providerConfig?.script ?? ["CONFIRMED"]).join(", "));
  const providerOptions = (providers.length ? providers : [{ key: "manual", label: "Manual" }]).map((provider) => ({
    value: provider.key,
    label: provider.label,
  }));
  const options = [{ value: "", label: "Nobody named" }, ...personSelectOptions(people)];
  return (
    <ActionDialog
      confirmLabel={resource ? "Save" : "Add resource"}
      onClose={onClose}
      onSubmit={async () => {
        const input = {
          name,
          kind,
          description,
          ownerEmployeeId: owner,
          provisionerEmployeeId: provisioner,
          providerKey,
          script,
        };
        const problem = resource
          ? await send(buildResourceEdit(resource, input), (body) =>
              workRequest("access-resources", `/${resource.id}`, { method: "PATCH", body }),
            )
          : await send(buildResourcePayload({ key, ...input }), (body) =>
              workRequest("access-resources", "", { method: "POST", body }),
            );
        if (!problem) await onDone();
        return problem;
      }}
      title={resource ? `Edit: ${resource.name}` : "Add resource"}
    >
      {resource ? null : <TextField label="Code" onChange={setKey} required value={key} />}
      <TextField label="Name" onChange={setName} required value={name} />
      <SelectField label="Kind" onChange={(v) => setKind(v as AccessKind)} options={KIND_OPTIONS} value={kind} />
      <TextAreaField label="Description" onChange={setDescription} rows={3} value={description} />
      <SelectField label="Decides requests" onChange={setOwner} options={options} value={owner} />
      <SelectField label="Provisions access" onChange={setProvisioner} options={options} value={provisioner} />
      <SelectField label="Provider" onChange={setProviderKey} options={providerOptions} value={providerKey} />
      {providerKey === "mock" ? <TextField label="Answers" onChange={setScript} value={script} /> : null}
    </ActionDialog>
  );
}
