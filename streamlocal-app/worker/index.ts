import { Room } from "./rooms/Room";
import { readConfig } from "./config";
import { HttpError, errorResponse } from "./errors";
import type { Env } from "./types";

function json(body: unknown, status = 200): Response {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

async function route(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const config = readConfig(env);
  if (url.pathname === "/api/health" && request.method === "GET") {
    return json({
      version: 1,
      ok: true,
      service: "streamlocal",
      environment: config.APP_ENV,
    });
  }
  const devRoomMatch = url.pathname.match(
    /^\/api\/_dev\/rooms\/([a-f0-9-]{36})$/i,
  );
  if (
    devRoomMatch &&
    request.method === "POST" &&
    config.APP_ENV === "development" &&
    ["localhost", "127.0.0.1"].includes(url.hostname)
  ) {
    await env.ROOMS.getByName(devRoomMatch[1]).initialize(devRoomMatch[1]);
    return json({ version: 1, ok: true, roomId: devRoomMatch[1] }, 201);
  }
  if (url.pathname.startsWith("/api/")) {
    const socketMatch = url.pathname.match(
      /^\/api\/rooms\/([a-f0-9-]{36})\/socket$/i,
    );
    if (socketMatch && request.method === "GET") {
      return env.ROOMS.getByName(socketMatch[1]).fetch(request);
    }
    throw new HttpError(404, "NOT_FOUND", "API route not found.");
  }
  return env.ASSETS.fetch(request);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      return await route(request, env);
    } catch (error) {
      return errorResponse(error);
    }
  },
};

export { Room };
