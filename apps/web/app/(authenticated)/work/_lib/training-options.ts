import { apiRequestJson } from "@/lib/server-api";
import type { Choice, TrainingOptions } from "../_components/training-dialogs";

type Raw = unknown;

const listOf = (raw: Raw): unknown[] =>
  Array.isArray(raw)
    ? raw
    : raw && typeof raw === "object" && Array.isArray((raw as { items?: unknown }).items)
      ? (raw as { items: unknown[] }).items
      : [];

function choices(raw: Raw, idKey: string, nameKey: string): Choice[] {
  return listOf(raw)
    .map((item) => item as Record<string, unknown>)
    .filter((item) => typeof item[idKey] === "string" && typeof item[nameKey] === "string")
    .map((item) => ({ id: item[idKey] as string, name: item[nameKey] as string }));
}

const load = (path: string, idKey: string, nameKey: string) =>
  apiRequestJson<Raw>(path)
    .then((raw) => choices(raw, idKey, nameKey))
    .catch((): Choice[] => []);

/**
 * What the draft editor offers to pick from. Only a manager of training authors drafts, so
 * everyone else gets empty pickers and nothing is fetched. Each lookup is a nicety: a failed
 * one is an empty list, never an error on the screen.
 */
export async function loadTrainingOptions(canManage: boolean): Promise<TrainingOptions> {
  if (!canManage) {
    return { roles: [], levels: [], teams: [], locations: [], skills: [], documents: [], scale: [] };
  }
  const [roles, levels, teams, locations, skills, documents, scale] = await Promise.all([
    load("/roles", "key", "name"),
    load("/employee-levels?isActive=true", "id", "name"),
    load("/teams?teamType=ORGANIZATIONAL", "id", "name"),
    load("/locations", "id", "name"),
    apiRequestJson<{ skills?: unknown }>("/skills")
      .then((raw) => choices(raw.skills, "id", "name"))
      .catch((): Choice[] => []),
    apiRequestJson<Raw>("/documents?pageSize=100")
      .then((raw) =>
        listOf(raw)
          .map((item) => item as Record<string, unknown>)
          .filter((item) => typeof item.id === "string")
          .map((item) => ({
            id: item.id as string,
            name: String(item.title ?? item.originalFileName ?? item.id),
          })),
      )
      .catch((): Choice[] => []),
    apiRequestJson<{ levels?: { rank: number; label: string }[] }>("/skills/scale")
      .then((raw) => raw.levels ?? [])
      .catch(() => [] as { rank: number; label: string }[]),
  ]);
  return { roles, levels, teams, locations, skills, documents, scale };
}
