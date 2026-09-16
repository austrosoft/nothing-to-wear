import { PageSkeleton } from "@/components/Skeleton";

/**
 * Tapping a garment is the most common navigation in the app, and it lands on a
 * force-dynamic page. Without this there is no Suspense boundary, so the screen
 * holds the closet — motionless — until the whole detail render arrives.
 */
export default function Loading() {
  return <PageSkeleton title="Piece" variant="form" />;
}
