"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Showpiece, type ShowpieceName } from "./Showpiece";

/** How long the grab runs before the game opens. Matches the animations in showpiece.module.css. */
const GRAB_MS = 850;

/** A way into a game: pointing at it wakes the machine, and choosing it grabs the bear first. */
export function MachineDoor({
  name,
  className,
  cabinetClassName,
  children,
}: {
  name: ShowpieceName;
  className: string;
  cabinetClassName: string;
  children: ReactNode;
}) {
  const href = `/play/${name}`;
  const router = useRouter();
  const [grabbing, setGrabbing] = useState(false);
  const opening = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(opening.current), []);

  return (
    <Link
      href={href}
      className={className}
      // Only called for a plain click: opening in a new tab still works as usual.
      onNavigate={(event) => {
        if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
        event.preventDefault();
        if (grabbing) return;
        setGrabbing(true);
        opening.current = window.setTimeout(() => router.push(href), GRAB_MS);
      }}
    >
      <span className={cabinetClassName}>
        <Showpiece name={name} grabbing={grabbing} />
      </span>
      {children}
    </Link>
  );
}
