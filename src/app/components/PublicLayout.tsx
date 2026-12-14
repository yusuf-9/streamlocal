import { Film } from "lucide-react";
import { Link, Outlet } from "react-router";
import ThemeSelect from "@/modules/theme/ThemeSelect";

export default function PublicLayout() {
  return (
    <div className="public-layout">
      <header className="public-header">
        <Link className="brand" to="/">
          <Film size={20} aria-hidden="true" /> Streamlocal
        </Link>
        <nav aria-label="Main navigation">
          <Link to="/about">About</Link>
        </nav>
        <ThemeSelect />
      </header>
      <main className="public-content">
        <Outlet />
      </main>
      <footer className="public-footer">
        <Link to="/privacy">Privacy</Link>
        <Link to="/terms">Terms</Link>
        <a href="https://github.com/yusuf-9/streamlocal">GitHub</a>
      </footer>
    </div>
  );
}
