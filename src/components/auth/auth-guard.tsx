"use client";

import { useEffect } from "react";

import { Skeleton } from "@/components/ui/skeleton";
import { apiFetch } from "@/lib/client-api";
import { useAuth } from "./auth-provider";

export function AuthGuard({ children }: { children: React.ReactNode }) {
  const { loading, user } = useAuth();
  useEffect(() => {
    if (loading || user) return;
    void apiFetch("/api/auth/logout", { method: "POST" })
      .catch(() => undefined)
      .finally(() => window.location.replace("/login"));
  }, [loading, user]);

  if (loading || !user) {
    return (
      <div className="space-y-5 p-5 md:p-8">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }
  return children;
}
