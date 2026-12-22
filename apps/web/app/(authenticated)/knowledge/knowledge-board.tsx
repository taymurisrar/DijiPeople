"use client";

import { useCallback, useEffect, useState } from "react";
import { DataTable } from "@/app/components/data-table/data-table";
import type { DataTableColumn } from "@/app/components/data-table/types";
import { useFormattingContext } from "@/app/components/filters/use-formatting-context";
import { Button } from "@/app/components/ui/button";
import { Dialog } from "@/app/components/ui/dialog";
import { EmptyState } from "@/app/components/ui/empty-state";
import { CheckboxField, MultiSelectField, SelectField, TextAreaField, TextField } from "@/app/components/ui/form-control";
import { SectionCard } from "@/app/components/ui/section-card";
import { StatusPill } from "@/app/components/ui/status-pill";
import { formatDateTime } from "@/lib/formatting-context";
import { workRequest } from "../work/_lib/work-client";
import {
  ARTICLE_STATUS_LABELS,
  EMPTY_FORM,
  VERSION_STATE_LABELS,
  buildArticlePayload,
  formFromArticle,
  type Article,
  type ArticleForm,
  type ArticleStatus,
  type AudienceOptions,
  type ManagedArticle,
  type SearchHit,
  type SearchResult,
} from "./knowledge-lib";

type Tone = "good" | "warning" | "danger" | "muted";
const TONE: Record<ArticleStatus, Tone> = { DRAFT: "muted", PUBLISHED: "good", ARCHIVED: "muted" };
const NO_OPTIONS: AudienceOptions = { departments: [], teams: [], roles: [], catalogItems: [], requestTypes: [] };

/**
 * Search and read the articles addressed to you; for authors, the place to write, version, target,
 * publish, archive and link them. The API decides who an article reaches and which version is shown.
 * Article text is plain text and is rendered as text only.
 */
export function KnowledgeBoard({ canManage }: { canManage: boolean }) {
  const context = useFormattingContext();
  const [term, setTerm] = useState("");
  const [results, setResults] = useState<SearchResult | null>(null);
  const [managed, setManaged] = useState<ManagedArticle[] | null>(null);
  const [options, setOptions] = useState<AudienceOptions>(NO_OPTIONS);
  const [error, setError] = useState<string | null>(null);
  const [reading, setReading] = useState<Article | null>(null);
  const [editing, setEditing] = useState<ManagedArticle | "new" | null>(null);
  const [versionsFor, setVersionsFor] = useState<string | null>(null);
  const [linksFor, setLinksFor] = useState<string | null>(null);

  const fail = (e: unknown) => setError(e instanceof Error ? e.message : "The request failed.");

  const search = useCallback(async (q: string) => {
    setError(null);
    try {
      const query = q.trim() ? `?q=${encodeURIComponent(q.trim())}` : "";
      setResults(await workRequest<SearchResult>("knowledge", query));
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
    }
  }, []);

  const loadManage = useCallback(async () => {
    if (!canManage) return;
    try {
      setManaged((await workRequest<{ items: ManagedArticle[] }>("knowledge", "/manage")).items);
      setOptions(await workRequest<AudienceOptions>("knowledge", "/audience-options"));
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
    }
  }, [canManage]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch-on-mount; the state is set after the await
    void search("");
    void loadManage();
  }, [search, loadManage]);

  const open = async (hit: SearchHit) => {
    try {
      setReading(await workRequest<Article>("knowledge", `/${hit.id}`));
    } catch (e) {
      fail(e);
    }
  };

  const act = async (path: string) => {
    setError(null);
    try {
      await workRequest("knowledge", path, { method: "POST", body: {} });
      await loadManage();
      await search(term);
    } catch (e) {
      fail(e);
    }
  };

  const when = (value: string | null) => (value ? formatDateTime(value, context) : "");

  const resultColumns: DataTableColumn<SearchHit>[] = [
    { key: "title", header: "Article", sortable: true, sortAccessor: (h) => h.title, render: (h) => <span className="font-semibold">{h.title}</span> },
    { key: "excerpt", header: "Summary", render: (h) => h.summary ?? h.excerpt },
    { key: "category", header: "Category", render: (h) => h.category ?? "" },
    { key: "published", header: "Published", render: (h) => when(h.publishedAt) },
    {
      key: "actions",
      header: "Actions",
      render: (h) => (
        <Button onClick={() => void open(h)} variant="secondary">
          Open
        </Button>
      ),
    },
  ];

  const manageColumns: DataTableColumn<ManagedArticle>[] = [
    { key: "title", header: "Article", sortable: true, sortAccessor: (a) => a.title, searchAccessor: (a) => a.title, render: (a) => a.title },
    { key: "audience", header: "Audience", render: (a) => a.audiences.map((r) => r.label).join(", ") },
    { key: "version", header: "Live version", render: (a) => (a.publishedVersion ? `v${a.publishedVersion}` : "None") },
    { key: "draft", header: "Draft", render: (a) => (a.hasDraft ? "Open draft" : "") },
    { key: "updated", header: "Updated", render: (a) => when(a.updatedAt) },
    { key: "status", header: "Status", render: (a) => <StatusPill tone={TONE[a.status]}>{ARTICLE_STATUS_LABELS[a.status]}</StatusPill> },
    {
      key: "actions",
      header: "Actions",
      render: (a) => (
        <div className="flex flex-wrap gap-2">
          {a.status !== "ARCHIVED" ? (
            <Button onClick={() => void openEditor(a.id)} variant="secondary">
              Edit
            </Button>
          ) : null}
          {a.hasDraft && a.status !== "ARCHIVED" ? <Button onClick={() => void act(`/${a.id}/publish`)}>Publish</Button> : null}
          <Button onClick={() => setVersionsFor(a.id)} variant="secondary">
            Versions
          </Button>
          <Button onClick={() => setLinksFor(a.id)} variant="secondary">
            Links
          </Button>
          {a.status !== "ARCHIVED" ? (
            <Button onClick={() => void act(`/${a.id}/archive`)} variant="secondary">
              Archive
            </Button>
          ) : null}
        </div>
      ),
    },
  ];

  const openEditor = async (id: string) => {
    try {
      setEditing(await workRequest<ManagedArticle>("knowledge", `/manage/${id}`));
    } catch (e) {
      fail(e);
    }
  };

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6">
      {error ? (
        <div className="grid gap-3" role="alert">
          <p className="text-sm text-danger">{error}</p>
          <div>
            <Button onClick={() => void search(term)} variant="secondary">
              Retry
            </Button>
          </div>
        </div>
      ) : null}

      <SectionCard title="Find an article">
        <div className="grid min-w-0 gap-4">
          <form
            className="flex flex-wrap items-end gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              void search(term);
            }}
          >
            <div className="min-w-0 flex-1">
              <TextField label="Search articles" onChange={setTerm} value={term} />
            </div>
            <Button type="submit">Search</Button>
          </form>
          {results ? (
            <DataTable
              columns={resultColumns}
              emptyState={<EmptyState description="" title={results.tooShort ? "Type at least two characters." : "No articles found."} />}
              entityLogicalName="knowledge-articles"
              getRowKey={(h) => h.id}
              rows={results.items}
            />
          ) : !error ? (
            <div aria-busy="true" aria-label="Loading articles" className="h-16 animate-pulse rounded-2xl bg-surface-strong" role="status" />
          ) : null}
        </div>
      </SectionCard>

      {canManage ? (
        <SectionCard title="Manage articles">
          <div className="grid min-w-0 gap-4">
            <div>
              <Button onClick={() => setEditing("new")}>New article</Button>
            </div>
            {managed ? (
              <DataTable
                columns={manageColumns}
                emptyState={<EmptyState description="" title="No articles yet." />}
                entityLogicalName="knowledge-manage"
                getRowKey={(a) => a.id}
                rows={managed}
              />
            ) : null}
          </div>
        </SectionCard>
      ) : null}

      {reading ? (
        <Dialog
          footer={
            <Button onClick={() => setReading(null)} variant="secondary">
              Close
            </Button>
          }
          onClose={() => setReading(null)}
          open
          title={reading.title}
        >
          <div className="grid gap-3">
            <p className="text-xs text-muted">{`Version ${reading.version}${reading.publishedAt ? `, published ${when(reading.publishedAt)}` : ""}`}</p>
            <p className="whitespace-pre-wrap text-sm text-foreground">{reading.body}</p>
          </div>
        </Dialog>
      ) : null}

      {editing ? (
        <ArticleDialog
          existing={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onDone={async () => {
            setEditing(null);
            await loadManage();
            await search(term);
          }}
          options={options}
        />
      ) : null}

      {versionsFor ? <VersionsDialog articleId={versionsFor} context={context} onClose={() => setVersionsFor(null)} /> : null}
      {linksFor ? <LinksDialog articleId={linksFor} onClose={() => setLinksFor(null)} options={options} /> : null}
    </div>
  );
}

function ArticleDialog({
  existing,
  options,
  onClose,
  onDone,
}: {
  existing: ManagedArticle | null;
  options: AudienceOptions;
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  const [form, setForm] = useState<ArticleForm>(existing ? formFromArticle(existing) : EMPTY_FORM);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (change: Partial<ArticleForm>) => setForm((f) => ({ ...f, ...change }));
  const choices = (rows: Array<{ id: string; name: string }>) => rows.map((r) => ({ value: r.id, label: r.name }));

  const submit = async () => {
    const built = buildArticlePayload(form);
    if (!built.ok) {
      setError(built.message);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (existing) await workRequest("knowledge", `/${existing.id}`, { method: "PATCH", body: built.payload });
      else await workRequest("knowledge", "", { method: "POST", body: built.payload });
      await onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      busy={busy}
      footer={
        <>
          <Button onClick={onClose} variant="secondary">
            Cancel
          </Button>
          <Button loading={busy} onClick={() => void submit()}>
            Save draft
          </Button>
        </>
      }
      onClose={onClose}
      open
      title={existing ? "Edit article" : "New article"}
    >
      <div className="grid gap-4">
        {error ? (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        ) : null}
        <TextField label="Title" onChange={(v) => set({ title: v })} required value={form.title} />
        <TextField label="Summary" onChange={(v) => set({ summary: v })} value={form.summary} />
        <TextAreaField label="Article" onChange={(v) => set({ body: v })} required value={form.body} />
        <TextField label="Category" onChange={(v) => set({ category: v })} value={form.category} />
        <CheckboxField checked={form.everyone} label="Everyone" onChange={(v) => set({ everyone: v })} />
        {form.everyone ? null : (
          <>
            <MultiSelectField label="Departments" onChange={(v) => set({ departmentIds: v })} options={choices(options.departments)} value={form.departmentIds} />
            <MultiSelectField label="Teams" onChange={(v) => set({ teamIds: v })} options={choices(options.teams)} value={form.teamIds} />
            <MultiSelectField label="Roles" onChange={(v) => set({ roleIds: v })} options={choices(options.roles)} value={form.roleIds} />
          </>
        )}
      </div>
    </Dialog>
  );
}

function VersionsDialog({
  articleId,
  context,
  onClose,
}: {
  articleId: string;
  context: ReturnType<typeof useFormattingContext>;
  onClose: () => void;
}) {
  const [article, setArticle] = useState<ManagedArticle | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    workRequest<ManagedArticle>("knowledge", `/manage/${articleId}`)
      .then((r) => live && setArticle(r))
      .catch((e) => live && setError(e instanceof Error ? e.message : "The request failed."));
    return () => {
      live = false;
    };
  }, [articleId]);

  return (
    <Dialog
      footer={
        <Button onClick={onClose} variant="secondary">
          Close
        </Button>
      }
      onClose={onClose}
      open
      title={article ? `Versions: ${article.title}` : "Versions"}
    >
      {error ? (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      ) : article ? (
        <ul className="grid gap-2">
          {(article.versions ?? []).map((v) => (
            <li className="flex flex-wrap justify-between gap-3 rounded-2xl border border-border p-3 text-sm" key={v.id}>
              <span>{`Version ${v.versionNo}: ${v.title}`}</span>
              <span>
                {VERSION_STATE_LABELS[v.state]}
                {v.publishedAt ? `, ${formatDateTime(v.publishedAt, context)}` : ""}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <div aria-busy="true" aria-label="Loading versions" className="h-16 animate-pulse rounded-2xl bg-surface-strong" role="status" />
      )}
    </Dialog>
  );
}

function LinksDialog({ articleId, options, onClose }: { articleId: string; options: AudienceOptions; onClose: () => void }) {
  const [article, setArticle] = useState<ManagedArticle | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [target, setTarget] = useState("");

  useEffect(() => {
    let live = true;
    workRequest<ManagedArticle>("knowledge", `/manage/${articleId}`)
      .then((r) => live && setArticle(r))
      .catch((e) => live && setError(e instanceof Error ? e.message : "The request failed."));
    return () => {
      live = false;
    };
  }, [articleId]);

  const targets = [
    ...options.catalogItems.map((i) => ({ value: `CATALOG_ITEM:${i.id}`, label: `Catalogue item: ${i.name}` })),
    ...options.requestTypes.map((i) => ({ value: `REQUEST_TYPE:${i.id}`, label: `Request type: ${i.name}` })),
  ];

  const change = async (run: () => Promise<ManagedArticle>) => {
    setError(null);
    try {
      setArticle(await run());
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
    }
  };

  const add = () => {
    const [targetType, targetId] = target.split(":");
    if (!targetId) return;
    void change(() => workRequest<ManagedArticle>("knowledge", `/${articleId}/links`, { method: "POST", body: { targetType, targetId } }));
  };

  return (
    <Dialog
      footer={
        <Button onClick={onClose} variant="secondary">
          Close
        </Button>
      }
      onClose={onClose}
      open
      title={article ? `Links: ${article.title}` : "Links"}
    >
      <div className="grid gap-4">
        {error ? (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        ) : null}
        {article ? (
          <>
            <ul className="grid gap-2">
              {(article.links ?? []).map((l) => (
                <li className="flex items-center justify-between gap-3 rounded-2xl border border-border p-3 text-sm" key={l.id}>
                  <span>{l.label}</span>
                  <Button
                    onClick={() => void change(() => workRequest<ManagedArticle>("knowledge", `/${articleId}/links/${l.id}`, { method: "DELETE" }))}
                    variant="secondary"
                  >
                    Remove
                  </Button>
                </li>
              ))}
            </ul>
            <SelectField label="Link to" onChange={setTarget} options={targets} value={target} />
            <div>
              <Button disabled={!target} onClick={add}>
                Add link
              </Button>
            </div>
          </>
        ) : (
          <div aria-busy="true" aria-label="Loading links" className="h-16 animate-pulse rounded-2xl bg-surface-strong" role="status" />
        )}
      </div>
    </Dialog>
  );
}
