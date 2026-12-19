import type { TestRoom } from "./worker";

declare global {
  namespace Cloudflare {
    interface Env {
      ROOMS: DurableObjectNamespace<TestRoom>;
      CLIENT_ERRORS: D1Database;
      MEDIA: R2Bucket;
    }

    interface GlobalProps {
      mainModule: typeof import("./worker");
      durableNamespaces: "TestRoom";
    }
  }
}
