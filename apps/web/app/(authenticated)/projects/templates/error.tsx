"use client";

import { Button } from "@/app/components/ui/button";

export default function ProjectTemplatesError({
  error,
  reset,
}: {
  error: Error;
  reset: () => void;
}) {
  return (
    <div className="grid gap-3" role="alert">
      <p className="text-sm text-danger">
        {error.message || "The templates could not be loaded."}
      </p>
      <div>
        <Button onClick={reset} variant="secondary">
          Retry
        </Button>
      </div>
    </div>
  );
}
