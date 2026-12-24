import { Prisma } from '@prisma/client';

/**
 * WP-31.S3. Carry how a version is measured onto the next draft, inside the caller's
 * transaction. It lives apart from the sources service so the definitions service can use it
 * without the two importing each other.
 */
export async function copySourceBinding(
  tx: Prisma.TransactionClient,
  tenantId: string,
  fromVersionId: string,
  toVersionId: string,
  actorId: string,
) {
  const from = await tx.kpiSourceBinding.findFirst({
    where: { definitionVersionId: fromVersionId, tenantId },
  });
  if (!from) return;
  await tx.kpiSourceBinding.create({
    data: {
      tenantId,
      definitionVersionId: toVersionId,
      sourceKey: from.sourceKey,
      evidenceRequirement: from.evidenceRequirement,
      minSampleSize: from.minSampleSize,
      complexityMode: from.complexityMode,
      complexityWeights: from.complexityWeights ?? Prisma.DbNull,
      contextNormalization: from.contextNormalization,
      createdById: actorId,
      updatedById: actorId,
    },
  });
}
