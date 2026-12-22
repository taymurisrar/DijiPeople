import { requireSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { PERMISSION_KEYS } from "@/lib/security-keys";
import { AccessDeniedState } from "../_components/access-denied-state";
import { KnowledgeBoard } from "./knowledge-board";

export default async function KnowledgePage() {
  const user = await requireSessionUser("/knowledge");
  if (!hasPermission(user.permissionKeys, PERMISSION_KEYS.KNOWLEDGE_READ)) {
    return <AccessDeniedState />;
  }
  const canManage = hasPermission(user.permissionKeys, PERMISSION_KEYS.KNOWLEDGE_MANAGE);

  return (
    <div className="space-y-6">
      <section>
        <p className="text-sm font-semibold uppercase tracking-[0.2em] text-accent">Workspace</p>
        <h2 className="mt-2 text-3xl font-semibold tracking-tight text-foreground">Knowledge base</h2>
      </section>
      <KnowledgeBoard canManage={canManage} />
    </div>
  );
}
