import { redirect } from "next/navigation";

// The screen was split into /google-ads and /meta-ads. Old links keep
// working, query string included.
export default async function TrafficPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) {
    if (typeof value === "string") query.set(key, value);
  }
  const suffix = query.size ? `?${query}` : "";
  redirect(`/google-ads${suffix}`);
}
