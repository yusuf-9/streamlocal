import { compiledAppVersion } from "@/shared/config/build-settings";

/**
 * Shows the package version compiled into this build in a fixed corner so the
 * label stays out of the document flow and never moves surrounding layout.
 */
export default function AppVersion() {
  const version = compiledAppVersion();
  return (
    <small
      className="app-version"
      aria-label={`Streamlocal version ${version}`}
    >
      v{version}
    </small>
  );
}
