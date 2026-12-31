import { connection } from "next/server";

import { Screen } from "@/Screen";

export default async function Page() {
  await connection();
  await new Promise((resolve) => setTimeout(resolve, 1200));
  return <Screen name="loads" />;
}
