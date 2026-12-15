import { Link, Outlet } from "react-router";
import Brand from "@/common/components/Brand";
import ThemeSelect from "@/modules/theme/ThemeSelect";

export default function PublicLayout() {
  return (
    <div className="public-layout">
      <header className="public-header">
        <Brand />
        <nav aria-label="Main navigation">
          <Link to="/about">About</Link>
          <ThemeSelect />
        </nav>
      </header>
      <main className="public-content">
        <Outlet />
      </main>
      <footer className="public-footer">
        <span>Streamlocal is open source.</span>
        <div>
          <Link to="/about">About</Link>
          <Link to="/privacy">Privacy</Link>
          <Link to="/terms">Terms</Link>
          <a href="https://github.com/yusuf-9/streamlocal">GitHub</a>
        </div>
      </footer>
    </div>
  );
}
