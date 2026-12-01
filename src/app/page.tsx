import { Footer } from "@/components/layout/Footer";
import { BentoDashboardSkeleton } from "@/components/dashboard/BentoDashboardSkeleton";

export default function HomePage() {
  return (
    <div className="mx-auto flex min-h-screen max-w-5xl flex-col justify-between px-4 py-6 sm:px-6 lg:px-8">
      <BentoDashboardSkeleton />
      <Footer />
    </div>
  );
}
