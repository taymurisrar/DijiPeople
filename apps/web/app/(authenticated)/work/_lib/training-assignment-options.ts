import { apiRequestJson } from "@/lib/server-api";
import type { AssignmentOptions } from "../_components/training-assignments-manager";
import { loadEmployeeOptions } from "./employee-options";

type Choice = { id: string; name: string };
const listOf = (raw: unknown): Record<string, unknown>[] =>
  Array.isArray(raw)
    ? (raw as Record<string, unknown>[])
    : raw && typeof raw === "object" && Array.isArray((raw as { items?: unknown }).items)
      ? ((raw as { items: Record<string, unknown>[] }).items)
      : [];
const choices = (raw: unknown, idKey: string, nameKey: string): Choice[] =>
  listOf(raw)
    .filter((i) => typeof i[idKey] === "string" && typeof i[nameKey] === "string")
    .map((i) => ({ id: i[idKey] as string, name: i[nameKey] as string }));

/**
 * What the assign and rule dialogs pick from. Only someone who assigns training sees those
 * dialogs, so everyone else gets empty lists and nothing is fetched. Each lookup is a nicety:
 * a failed one is an empty list, never an error on the screen.
 */
export async function loadAssignmentOptions(canAssign: boolean): Promise<AssignmentOptions> {
  if (!canAssign) return { people: [], roles: [], levels: [] };
  const [people, roles, levels] = await Promise.all([
    loadEmployeeOptions().then((list) =>
      list.map((p) => ({ id: p.id, name: p.code ? `${p.name} (${p.code})` : p.name })),
    ),
    apiRequestJson<unknown>("/roles")
      .then((raw) => choices(raw, "key", "name"))
      .catch((): Choice[] => []),
    apiRequestJson<unknown>("/employee-levels?isActive=true")
      .then((raw) => choices(raw, "id", "name"))
      .catch((): Choice[] => []),
  ]);
  return { people, roles, levels };
}
