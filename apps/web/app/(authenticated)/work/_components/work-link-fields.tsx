"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { LookupField, type LookupOption } from "@/app/components/ui/form-control";
import { blockerName, type BlockerPage } from "../_lib/blockers";
import { workRequest } from "../_lib/work-client";
import type { WorkItem } from "../_lib/work-items";

type ItemPage = { items: WorkItem[]; total: number };

/**
 * A work item picker that searches the items the caller may see (the API list is
 * already scoped), 20 at a time. An item the caller cannot see is never offered,
 * and the API checks the link again when the record is saved.
 */
export function WorkItemLookupField({
  label,
  onChange,
  value,
}: {
  label: string;
  onChange: (workItemId: string) => void;
  value: string;
}) {
  const [options, setOptions] = useState<LookupOption[]>([]);
  const latest = useRef(0);
  const chosen = useRef<LookupOption | null>(null);

  const search = useCallback(async (query: string) => {
    const ticket = (latest.current += 1);
    try {
      const params = new URLSearchParams({ take: "20" });
      if (query.trim()) params.set("search", query.trim());
      const page = await workRequest<ItemPage>(
        "work-items",
        `?${params.toString()}`,
      );
      if (ticket !== latest.current) return;
      const found = page.items.map((item) => ({
        id: item.id,
        name: item.title,
        code: null,
      }));
      setOptions([
        ...(chosen.current && !found.some((f) => f.id === chosen.current?.id)
          ? [chosen.current]
          : []),
        ...found,
      ]);
    } catch {
      // A failed search leaves the previous options in place.
    }
  }, []);

  useEffect(() => {
    // The first page loads on open; every setState in `search` follows an await.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void search("");
  }, [search]);

  return (
    <LookupField
      label={label}
      onChange={(next) => {
        chosen.current = options.find((o) => o.id === next) ?? null;
        onChange(next);
      }}
      onSearch={(query) => void search(query)}
      options={options}
      value={value}
    />
  );
}

/** An open-blocker picker over the blockers the caller may see. */
export function BlockerLookupField({
  label,
  onChange,
  value,
}: {
  label: string;
  onChange: (blockerId: string) => void;
  value: string;
}) {
  const [options, setOptions] = useState<LookupOption[]>([]);

  useEffect(() => {
    let live = true;
    void workRequest<BlockerPage>("work-blockers", "?status=OPEN&take=100")
      .then((page) => {
        if (!live) return;
        setOptions(
          page.items.map((b) => ({
            id: b.id,
            name: blockerName(b),
            code: b.workItemTitle ?? null,
          })),
        );
      })
      .catch(() => {
        // No blockers are offered when the list cannot be read.
      });
    return () => {
      live = false;
    };
  }, []);

  return (
    <LookupField
      label={label}
      onChange={onChange}
      options={options}
      value={value}
    />
  );
}
