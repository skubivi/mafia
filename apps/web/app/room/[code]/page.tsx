import { PlayerRoom } from "../../../components/player-room";

export default async function PlayerPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  return <PlayerRoom roomCode={code.toUpperCase()} />;
}
