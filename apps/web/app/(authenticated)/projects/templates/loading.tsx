export default function ProjectTemplatesLoading() {
  return (
    <div
      aria-busy="true"
      aria-label="Loading templates"
      className="h-40 animate-pulse rounded-[24px] bg-surface-strong"
      role="status"
    />
  );
}
