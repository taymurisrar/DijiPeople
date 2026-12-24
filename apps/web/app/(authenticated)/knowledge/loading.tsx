export default function KnowledgeLoading() {
  return (
    <div aria-busy="true" aria-label="Loading the knowledge base" className="grid gap-6" role="status">
      <div className="h-24 animate-pulse rounded-[24px] bg-surface-strong" />
      <div className="h-80 animate-pulse rounded-[24px] bg-surface-strong" />
    </div>
  );
}
