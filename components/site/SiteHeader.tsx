import Image from "next/image";
import Link from "next/link";
import clawfiLockup from "../../public/brand/logo-lockup.svg";

const LINKS = [
  { href: "/machines", label: "Machines" },
  { href: "/dashboard", label: "My bears" },
  { href: "/docs", label: "Docs" },
  { href: "/faucet", label: "Faucet" },
] as const;

export function SiteHeader({ current }: { current?: (typeof LINKS)[number]["href"] }) {
  return (
    <header className="topbar">
      <Link href="/" aria-label="ClawFi home" className="topbar__logo">
        <Image src={clawfiLockup} alt="ClawFi" loading="eager" />
      </Link>
      <nav className="topbar__nav">
        {LINKS.map((link) => (
          <Link key={link.href} href={link.href} aria-current={current === link.href ? "page" : undefined}>
            {link.label}
          </Link>
        ))}
      </nav>
    </header>
  );
}
