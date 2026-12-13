import Link from "next/link";
import type { ReactNode } from "react";

export function Heading({ children }: { children?: ReactNode }) {
  return <header className="masthead">
    <div>
      <Link href="/" className="eyebrow">SENA · Social Epistemic Network Analysis</Link>
      <h1>Layered Fusion Plot</h1>
      <p className="lede">The upper layer shows who talks with whom. The lower layer shows how ideas connect. Bridges link each person to the codes they use. Explore the whole network or examine one relation at a time.</p>
    </div>
    <div className="masthead-side">{children}</div>
  </header>;
}
