import { BentoCard } from "@/components/ui/BentoCard";
import { RoomCardSkeleton, Skeleton } from "@/components/ui/Skeleton";

export default function Loading() {
  return (
    <div className="mx-auto flex min-h-screen max-w-5xl flex-col px-4 py-6 sm:px-6 lg:px-8">
      {/* Header Skeleton */}
      <div className="flex items-center justify-between pb-7">
        <div className="flex items-center gap-3">
          <Skeleton className="h-10 w-10 rounded-2xl" />
          <div>
            <Skeleton className="h-4 w-28" />
            <Skeleton className="mt-1.5 h-3 w-40" />
          </div>
        </div>
        <Skeleton className="h-8 w-24 rounded-full" />
      </div>

      {/* Bento Grid Skeleton */}
      <div className="grid grid-cols-1 gap-4 sm:gap-5 md:grid-cols-3 lg:grid-cols-4">
        <BentoCard padding="lg" className="md:col-span-2">
          <Skeleton className="h-8 w-56 rounded-xl" />
          <Skeleton className="mt-6 h-12 w-36 rounded-2xl" />
          <Skeleton className="mt-3 h-4 w-72" />
          <Skeleton className="mt-8 h-4 w-full" />
        </BentoCard>
        <BentoCard className="md:col-span-1">
          <Skeleton className="h-11 w-11 rounded-2xl" />
          <Skeleton className="mt-4 h-4 w-24" />
          <Skeleton className="mt-2 h-8 w-full" />
          <Skeleton className="mt-6 h-10 w-full rounded-2xl" />
        </BentoCard>
        <BentoCard className="md:col-span-1">
          <Skeleton className="h-4 w-24" />
          <Skeleton className="mt-3 h-9 w-28" />
          <Skeleton className="mt-4 h-14 w-full rounded-2xl" />
        </BentoCard>
        <BentoCard padding="lg" className="md:col-span-3 lg:col-span-4">
          <Skeleton className="mb-5 h-6 w-40" />
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
            <RoomCardSkeleton />
            <RoomCardSkeleton />
            <RoomCardSkeleton />
          </div>
        </BentoCard>
      </div>
    </div>
  );
}
