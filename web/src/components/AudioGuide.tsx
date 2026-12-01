"use client";

import { useEffect, useRef } from "react";

/**
 * The item's audio guide player.
 * Next.js keeps a page the visitor has left hidden instead of removing it (cacheComponents),
 * and a hidden or removed <audio> keeps playing. React runs this effect's cleanup when the page
 * is hidden or unmounted, so the recording stops as soon as the visitor leaves the page.
 */
export default function AudioGuide({ src }: { src: string }) {
  const ref = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    const audio = ref.current;
    return () => audio?.pause();
  }, []);
  return <audio ref={ref} controls preload="none" src={src} style={{ width: "100%" }} />;
}
