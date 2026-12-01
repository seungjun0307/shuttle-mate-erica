import { Header } from "@/components/layout/Header";
import { Footer } from "@/components/layout/Footer";
import { RoomDetailClient } from "@/components/rooms/RoomDetailClient";

interface RoomPageProps {
  params: {
    id: string;
  };
}

export default function RoomDetailPage({ params }: RoomPageProps) {
  return (
    <div className="mx-auto flex min-h-screen max-w-5xl flex-col justify-between px-4 py-6 sm:px-6 lg:px-8">
      <Header />
      <RoomDetailClient roomId={params.id} />
      <Footer />
    </div>
  );
}
