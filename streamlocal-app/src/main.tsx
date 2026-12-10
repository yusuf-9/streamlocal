import React from "react";
import { createRoot } from "react-dom/client";
import "./style.css";

function App() {
  return (
    <main className="shell">
      <div className="mark" aria-hidden="true">
        S
      </div>
      <p className="eyebrow">A little closer, wherever you are</p>
      <h1>Watch together.</h1>
      <p className="intro">
        Share a room, bring your own video, and enjoy the moment together.
      </p>
      <p className="status">
        <span /> Streamlocal is ready for its next chapter.
      </p>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
