import { PageHeader, Screen } from "@/components/PageHeader";

/**
 * What a route shows while its server render is in flight.
 *
 * Every page here is `force-dynamic`, so without a `loading.tsx` Next has no
 * Suspense boundary to fall back to and paints nothing at all until the whole
 * response arrives. From Europe to a server in San Francisco that is most
 * of a second of blank screen after a tap, which reads as a dead button.
 *
 * The header is rendered for real — its title is known before the data is —
 * so the only part that shimmers is the part that genuinely has to wait.
 */
export function PageSkeleton({
  title,
  subtitle,
  variant = "grid",
}: {
  title: string;
  subtitle?: string;
  variant?: "grid" | "list" | "form";
}) {
  return (
    <>
      <PageHeader title={title} subtitle={subtitle} />
      <Screen>
        <div aria-hidden className="mt-3 animate-pulse">
          {variant === "grid" && (
            <div className="grid grid-cols-3 gap-2">
              {Array.from({ length: 9 }).map((_, i) => (
                <div key={i} className="aspect-[3/4] rounded-xl bg-edge/60" />
              ))}
            </div>
          )}
          {variant === "list" && (
            <div className="flex flex-col gap-2">
              {Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="h-20 rounded-xl bg-edge/60" />
              ))}
            </div>
          )}
          {variant === "form" && (
            <div className="flex flex-col gap-3">
              <div className="h-11 rounded-xl bg-edge/60" />
              <div className="h-32 rounded-xl bg-edge/60" />
              <div className="h-11 w-1/2 rounded-xl bg-edge/60" />
            </div>
          )}
        </div>
        <span className="sr-only" role="status">
          Loading {title}
        </span>
      </Screen>
    </>
  );
}
