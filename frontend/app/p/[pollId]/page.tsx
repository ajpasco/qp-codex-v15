import { PublicPoll } from "./public-poll";

export default async function Page({ params }: PageProps<"/p/[pollId]">) {
  const { pollId } = await params;
  return <PublicPoll key={pollId} pollId={pollId} />;
}
