"use client";

import { Suspense } from "react";

import { ConnectionsShell } from "@/components/connections/connections-shell";

/**
 * Conexão: official number (Meta Cloud API, Coexistence) with its message
 * templates, plus the optional unofficial session. `useSearchParams` needs
 * the Suspense boundary or the production build bails out.
 */
export default function ConnectionPage() {
  return (
    <Suspense fallback={null}>
      <ConnectionsShell />
    </Suspense>
  );
}
