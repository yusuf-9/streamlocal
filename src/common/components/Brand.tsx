import { Play } from "lucide-react";
import { Link } from "react-router";

/**
 * Links public and room views back to the Streamlocal landing page.
 */
export default function Brand({ homeLink = true }: { homeLink?: boolean }) {
  const mark = (
    <>
      <span className="brand-mark" aria-hidden="true">
        <Play size={16} fill="currentColor" />
      </span>
      <span aria-hidden="true">
        streamlocal<span className="brand-period">.</span>
      </span>
    </>
  );
  return homeLink ? (
    <Link aria-label="Streamlocal" className="brand" to="/">
      {mark}
    </Link>
  ) : (
    <span className="brand" role="img" aria-label="Streamlocal">
      {mark}
    </span>
  );
}
