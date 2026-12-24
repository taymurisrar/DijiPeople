import Link from "next/link";
import { requireSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { PERMISSION_KEYS } from "@/lib/security-keys";
import { AccessDeniedState } from "../../../_components/access-denied-state";
import { TrainingCourseDetailView } from "../../_components/training-course-detail";
import { loadTrainingOptions } from "../../_lib/training-options";

export default async function TrainingCoursePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const user = await requireSessionUser(`/work/training/${id}`);
  if (!hasPermission(user.permissionKeys, PERMISSION_KEYS.TRAINING_READ)) {
    return <AccessDeniedState />;
  }
  const canManage = hasPermission(user.permissionKeys, PERMISSION_KEYS.TRAINING_MANAGE);
  const options = await loadTrainingOptions(canManage);

  return (
    <div className="space-y-6">
      <section>
        <p className="text-sm font-semibold uppercase tracking-[0.2em] text-accent">
          Work
        </p>
        <h2 className="mt-2 text-3xl font-semibold tracking-tight text-foreground">
          Course
        </h2>
        <p className="mt-2 text-sm">
          <Link className="text-accent underline" href="/work/training">
            All courses
          </Link>
        </p>
      </section>
      <TrainingCourseDetailView courseId={id} options={options} />
    </div>
  );
}
