import { HostRoom } from "../../../components/host-room";

export default async function HostPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  return <HostRoom roomCode={code.toUpperCase()} />;
}
