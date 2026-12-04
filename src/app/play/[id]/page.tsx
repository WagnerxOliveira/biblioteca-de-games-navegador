import React from "react";
import { notFound } from "next/navigation";
import { findGameByIdOrSlug } from "@/lib/catalog/load-catalog";
import { TheatrePlayer } from "@/components/player/TheatrePlayer";

export default async function PlayGamePage(props: {
  params: Promise<{ id: string }>;
}): Promise<React.ReactElement> {
  const { id } = await props.params;
  const entry = findGameByIdOrSlug(id);

  if (!entry || !entry.playable) {
    notFound();
  }

  return <TheatrePlayer entry={entry} />;
}
