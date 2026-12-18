import { requireSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { PERMISSION_KEYS } from "@/lib/security-keys";
import { apiRequestJson } from "@/lib/server-api";
import { AccessDeniedState } from "../../_components/access-denied-state";
import { QualityManager } from "../_components/quality-manager";
import {
  buildReviewsQuery,
  type DefectCategory,
  type QualityPlan,
  type ReviewsPage,
} from "../_lib/quality";

export default async function QualityPage() {
  const user = await requireSessionUser("/work/quality");
  if (!hasPermission(user.permissionKeys, PERMISSION_KEYS.WORK_QUALITY_READ)) {
    return <AccessDeniedState />;
  }
  const [reviews, plans, categories] = await Promise.all([
    apiRequestJson<ReviewsPage>(`/work-quality/reviews?${buildReviewsQuery({})}`),
    apiRequestJson<QualityPlan[]>("/work-quality/plans").catch((): QualityPlan[] => []),
    apiRequestJson<DefectCategory[]>("/work-quality/defect-categories").catch(
      (): DefectCategory[] => [],
    ),
  ]);

  return (
    <div className="space-y-6">
      <section>
        <p className="text-sm font-semibold uppercase tracking-[0.2em] text-accent">Work</p>
        <h2 className="mt-2 text-3xl font-semibold tracking-tight text-foreground">Quality</h2>
      </section>
      <QualityManager
        canManage={hasPermission(user.permissionKeys, PERMISSION_KEYS.WORK_QUALITY_MANAGE)}
        canReview={hasPermission(user.permissionKeys, PERMISSION_KEYS.WORK_QUALITY_REVIEW)}
        categories={categories}
        initialReviews={reviews}
        plans={plans}
      />
    </div>
  );
}
