import PactView from "@/components/PactView";

export const metadata = {
  title: "Chaski · Estado del pacto",
};

export default async function PactPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <PactView id={decodeURIComponent(id)} />;
}
