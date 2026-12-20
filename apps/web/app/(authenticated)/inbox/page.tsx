import { AccessDeniedState } from "../_components/access-denied-state";
import Link from "next/link";
import { InboxTable } from "@/app/components/inbox/inbox-table";
import type { InboxResponse, InboxWorkResponse } from "@/app/components/inbox/inbox-types";
import { firstValue, pickQuery } from "@/app/components/inbox/inbox-query";
import { InboxWorkTable } from "@/app/components/inbox/inbox-work-table";
import { requireSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { apiRequestJson } from "@/lib/server-api";
import { PERMISSION_KEYS } from "@/lib/security-keys";

type InboxPageProps = {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
};

export default async function InboxPage({ searchParams }: InboxPageProps) {
  const user = await requireSessionUser("/");
  if (!hasPermission(user.permissionKeys, PERMISSION_KEYS.INBOX_READ)) {
    return <AccessDeniedState />;
  }

  const resolvedSearchParams = searchParams ? await searchParams : {};
  const activeView = firstValue(resolvedSearchParams.view) ?? "all";

  if (activeView === "work") {
    // Only the parameters the work endpoint declares: it rejects unknown ones.
    const workQuery = pickQuery(resolvedSearchParams, ["page", "pageSize", "kind", "unread"]);
    const work = await apiRequestJson<InboxWorkResponse>(
      `/inbox/work${workQuery ? `?${workQuery}` : ""}`,
    );
    return (
      <InboxShell activeView={activeView}>
        <InboxWorkTable response={work} />
      </InboxShell>
    );
  }

  const query = buildQuery(resolvedSearchParams);
  const response = await apiRequestJson<InboxResponse>(
    `/inbox${query ? `?${query}` : ""}`,
  );
  const bulk = {
    read: hasPermission(user.permissionKeys, PERMISSION_KEYS.INBOX_MARK_READ),
    dismiss: hasPermission(user.permissionKeys, PERMISSION_KEYS.INBOX_DISMISS),
    archive: hasPermission(user.permissionKeys, PERMISSION_KEYS.INBOX_ARCHIVE),
  };

  return (
    <InboxShell activeView={activeView}>
      <InboxTable response={response} bulk={bulk} />
    </InboxShell>
  );
}

function InboxShell({
  activeView,
  children,
}: {
  activeView: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-6">
      <section>
        <p className="text-sm font-semibold uppercase tracking-[0.2em] text-accent">
          Work queue
        </p>
        <h2 className="mt-2 text-3xl font-semibold tracking-tight text-foreground">
          Inbox
        </h2>
        <p className="mt-2 max-w-3xl text-sm leading-6 text-muted">
          Notifications, action-required alerts, and retained work history.
        </p>
      </section>
      <InboxViewTabs activeView={activeView} />
      {children}
    </div>
  );
}

function InboxViewTabs({ activeView }: { activeView: string }) {
  const views = [
    ["all", "All"],
    ["work", "My work"],
    ["unread", "Unread"],
    ["action-required", "Action Required"],
    ["approvals", "Approvals"],
    ["employee", "Employee"],
    ["attendance", "Attendance"],
    ["leave", "Leave"],
    ["archived", "Archived"],
  ];

  return (
    <nav aria-label="Inbox views" className="flex flex-wrap gap-2">
      {views.map(([view, label]) => (
        <Link
          aria-current={view === activeView ? "page" : undefined}
          className={`rounded-xl border px-3 py-2 text-sm font-medium transition hover:border-accent/30 hover:text-accent ${
            view === activeView
              ? "border-accent/40 bg-accent-soft text-accent-strong"
              : "border-border bg-white text-foreground"
          }`}
          href={view === "all" ? "/inbox" : `/inbox?view=${view}`}
          key={view}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}

function buildQuery(params: Record<string, string | string[] | undefined>) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (Array.isArray(value)) {
      value.forEach((item) => search.append(key, item));
    } else if (value !== undefined) {
      search.set(key, value);
    }
  }
  return search.toString();
}
