import { useEffect, useState } from "react";

type StoredFile = { key: string; name: string; size: number; uploadedAt: string };

export default function App() {
  const [files, setFiles] = useState<StoredFile[]>([]);
  const [status, setStatus] = useState("Checking your Worker…");
  const [busy, setBusy] = useState(false);

  async function refresh() {
    try {
      const response = await fetch("/api/files");
      if (!response.ok) throw new Error("Could not connect to the API");
      const data = (await response.json()) as { files: StoredFile[] };
      setFiles(data.files);
      setStatus("Worker API is connected");
    } catch {
      setStatus("Worker API is unavailable. Start the app with npm run dev.");
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  async function upload(file?: File) {
    if (!file) return;
    setBusy(true);
    setStatus(`Uploading ${file.name}…`);
    try {
      const response = await fetch("/api/files", {
        method: "POST",
        headers: { "x-file-name": encodeURIComponent(file.name), "content-type": file.type || "application/octet-stream" },
        body: file,
      });
      if (!response.ok) {
        const error = (await response.json()) as { error?: string };
        throw new Error(error.error ?? "Upload failed");
      }
      setStatus(`${file.name} uploaded to R2`);
      await refresh();
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Upload failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="shell">
      <header className="topbar"><a className="wordmark" href="/">EDGE<span> / </span>STARTER</a><span className="badge"><i /> CLOUDFLARE WORKERS</span></header>
      <section className="intro">
        <div className="eyebrow">YOUR FULL-STACK STARTING POINT</div>
        <h1>Build at the<br /><em>edge.</em></h1>
        <p>A React and Vite frontend, a TypeScript Worker API, and R2 object storage—wired together in one deployable app.</p>
        <div className="status"><span className={status.includes("connected") ? "pulse good" : "pulse"} />{status}</div>
      </section>
      <section className="panel">
        <div className="panel-heading"><div><div className="eyebrow">OBJECT STORAGE</div><h2>Your R2 files</h2></div><label className={`upload ${busy ? "disabled" : ""}`}>＋ &nbsp;Upload a file<input type="file" disabled={busy} onChange={(event) => { void upload(event.target.files?.[0]); event.target.value = ""; }} /></label></div>
        {files.length === 0 ? <div className="empty"><div className="empty-icon">↑</div><strong>No files yet</strong><span>Upload a file to store it in your R2 bucket.</span></div> : <ul className="file-list">{files.map((file) => <li key={file.key}><span className="file-icon">↗</span><span className="file-name">{file.name}</span><span className="file-size">{formatSize(file.size)}</span><a className="download" href={`/api/files/${encodeURIComponent(file.key)}`}>Download ↗</a></li>)}</ul>}
        <div className="footnote">Files are stored privately in R2 and served through your Worker.</div>
      </section>
      <footer><span>React + Vite <b>·</b> TypeScript <b>·</b> Workers <b>·</b> R2</span><span>One project. Global network.</span></footer>
    </main>
  );
}

function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
