import ReportBug from "@/common/components/ReportBug";
import { Link, Outlet } from "react-router";
import Brand from "@/common/components/Brand";
import ThemeButton from "@/modules/theme/ThemeButton";
import GitHubMark from "./GitHubMark";
import { AUTHOR_URL, REPOSITORY_URL } from "./public-document";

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
          <ReportBug />
          <a href={REPOSITORY_URL}>GitHub</a>
        </div>
      </footer>
    </div>
  );
}
