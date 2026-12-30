import Link from "next/link";

import { APP_CONFIG } from "@/config/app-config";
import { donateUrl } from "@/lib/donate";

const LINK = "hover:text-foreground inline-block py-2 whitespace-nowrap";

/** The footer of the public pages. `width` is the page's text width, so the footer lines up with it. */
export function PublicFooter({ width }: { width: string }) {
  return (
    <footer
      className={`border-foreground/10 text-muted-foreground mx-auto flex ${width} flex-col gap-3 border-t px-6 py-8 text-sm sm:flex-row sm:flex-wrap sm:items-center sm:justify-between print:hidden`}
    >
      <span>{APP_CONFIG.copyright} · Proudly created with AI</span>
      <span className="flex flex-wrap items-center gap-x-5 gap-y-1">
        {donateUrl() && (
          <a href={donateUrl() ?? "#"} target="_blank" rel="noopener noreferrer" className={LINK}>
            Support UseHourly
          </a>
        )}
        <a
          href="https://github.com/zontak-ai/usehourly/issues/new"
          target="_blank"
          rel="noopener noreferrer"
          className={LINK}
        >
          Report a bug
        </a>
        <Link href="/tools" className={LINK}>
          Free tools
        </Link>
        <Link href="/help" className={LINK}>
          Help
        </Link>
        <Link href="/privacy" className={LINK}>
          Privacy
        </Link>
        <Link href="/terms" className={LINK}>
          Terms
        </Link>
        <Link href="/auth/v2/login" className={LINK}>
          Log in
        </Link>
      </span>
    </footer>
  );
}
