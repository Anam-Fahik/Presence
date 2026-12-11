import { createFileRoute } from "@tanstack/react-router";

import { clearedCookie, endSession } from "@/lib/auth.server";

/** Always 204, even without a cookie, so a stale tab cannot error. */
export const Route = createFileRoute("/api/auth/logout")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        await endSession(request);
        return new Response(null, {
          status: 204,
          headers: {
            "set-cookie": clearedCookie(request),
            "cache-control": "no-store",
          },
        });
      },
    },
  },
});
