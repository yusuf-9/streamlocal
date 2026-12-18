import { Link, Outlet } from "react-router";
import Brand from "@/common/components/Brand";
import ThemeButton from "@/modules/theme/ThemeButton";

const REPOSITORY_URL = "https://github.com/yusuf-9/streamlocal";
const AUTHOR_URL = "https://github.com/yusuf-9";

function GitHubMark() {
  return (
    <svg
      aria-hidden="true"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="currentColor"
    >
      <path d="M12 2C6.48 2 2 6.58 2 12.26c0 4.52 2.87 8.35 6.84 9.71.5.1.68-.22.68-.49 0-.24-.01-.87-.01-1.71-2.78.62-3.37-1.37-3.37-1.37-.45-1.18-1.11-1.5-1.11-1.5-.91-.64.07-.63.07-.63 1 .07 1.53 1.06 1.53 1.06.89 1.56 2.34 1.11 2.91.85.09-.66.35-1.11.63-1.37-2.22-.26-4.56-1.14-4.56-5.07 0-1.12.39-2.03 1.03-2.75-.1-.26-.45-1.3.1-2.71 0 0 .84-.27 2.75 1.05A9.3 9.3 0 0 1 12 6.84c.85 0 1.71.12 2.51.35 1.91-1.32 2.75-1.05 2.75-1.05.55 1.41.2 2.45.1 2.71.64.72 1.03 1.63 1.03 2.75 0 3.94-2.34 4.81-4.57 5.06.36.32.68.94.68 1.9 0 1.37-.01 2.47-.01 2.81 0 .27.18.6.69.49A10.05 10.05 0 0 0 22 12.26C22 6.58 17.52 2 12 2Z" />
    </svg>
  );
}

export default function PublicLayout() {
  return (
    <div className="public-layout">
      <header className="public-header">
        <Brand />
        <nav aria-label="Main navigation">
          <a
            className="public-github"
            href={REPOSITORY_URL}
            aria-label="Streamlocal on GitHub"
          >
            <GitHubMark />
          </a>
          <ThemeButton />
        </nav>
      </header>
      <main className="public-content">
        <Outlet />
      </main>
      <footer className="public-footer">
        <span>
          Author <a href={AUTHOR_URL}>@Yusuf</a>.
        </span>
        <div>
          <Link to="/about">About</Link>
          <Link to="/privacy">Privacy</Link>
          <Link to="/terms">Terms</Link>
          <a href={REPOSITORY_URL}>GitHub</a>
        </div>
      </footer>
    </div>
  );
}
