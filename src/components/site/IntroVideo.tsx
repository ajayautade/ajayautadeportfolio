"use client";

import { useState } from "react";
import { Play } from "lucide-react";
import { site } from "@/lib/site";

/**
 * A short self-hosted intro video. Nothing but the poster loads until someone presses play,
 * so it costs the page nothing. Renders nothing while site.introVideo.src is empty.
 */
export default function IntroVideo({ className = "" }: { className?: string }) {
  const [playing, setPlaying] = useState(false);
  const { src, poster, captions } = site.introVideo;
  if (!src) return null;

  return (
    <figure className={className}>
      <div className="relative aspect-video overflow-hidden rounded-sm bg-surface-elevated">
        {playing ? (
          <video className="h-full w-full" src={src} poster={poster || undefined} controls autoPlay playsInline>
            {captions && <track kind="captions" src={captions} srcLang="en" label="English" default />}
          </video>
        ) : (
          <button
            type="button"
            onClick={() => setPlaying(true)}
            className="group absolute inset-0 flex h-full w-full items-center justify-center"
            aria-label="Play the intro video: how I work, in about a minute"
          >
            {poster && (
              // A plain img keeps the poster on our own origin and out of the image optimiser.
              // eslint-disable-next-line @next/next/no-img-element
              <img src={poster} alt="" className="absolute inset-0 h-full w-full object-cover" loading="lazy" />
            )}
            <span className="relative inline-flex h-14 w-14 items-center justify-center rounded-full bg-text-primary text-bg transition-opacity group-hover:opacity-85">
              <Play className="ml-0.5 h-6 w-6" aria-hidden="true" />
            </span>
          </button>
        )}
      </div>
      <figcaption className="mt-3 text-sm text-text-tertiary">How I work, in about a minute.</figcaption>
    </figure>
  );
}
